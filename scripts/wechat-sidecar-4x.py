#!/usr/bin/env python3
"""微信 4.x sidecar：本地数据库收消息 + 界面自动化发消息。

依赖（独立 venv，不进 DSH）：
    D:\\daughter-wechat\\.venv
    wechatauto-replica websockets

启动：
    D:\\daughter-wechat\\.venv\\Scripts\\python.exe scripts/wechat-sidecar-4x.py

环境变量：
    WECHAT_WS_PORT    默认 3002
    WECHAT_TOKEN      和 daughter/wechat.json 的 token 一致
    WECHAT_SELF_ID    可选，默认从当前登录账号读
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import threading
import time
from typing import Any

from wechatauto import WeChatGUI
from wechatauto.db import Listener, WeChatDB
from websockets.asyncio.server import ServerConnection, serve

try:
    from wechat_bg_sender import send as bg_send
except Exception:  # 零焦点模块不可用时退回 UI 发送
    bg_send = None

PORT = int(os.environ.get("WECHAT_WS_PORT", "3002"))
TOKEN = os.environ.get("WECHAT_TOKEN", "")
SELF_OVERRIDE = os.environ.get("WECHAT_SELF_ID", "").strip()

clients: set[ServerConnection] = set()
loop: asyncio.AbstractEventLoop | None = None
db: WeChatDB | None = None
gui: WeChatGUI | None = None
gui_lock = threading.Lock()
seen: set[str] = set()
log_lock = threading.Lock()


def log(event: str, **extra: Any) -> None:
    with log_lock:
        print(
            json.dumps(
                {
                    "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "event": event,
                    **extra,
                },
                ensure_ascii=False,
            ),
            flush=True,
        )


def broadcast(frame: dict[str, Any]) -> None:
    if loop is None:
        return
    text = json.dumps(frame, ensure_ascii=False)
    for ws in list(clients):
        try:
            asyncio.run_coroutine_threadsafe(ws.send(text), loop)
        except Exception:
            clients.discard(ws)


def _db() -> WeChatDB:
    if db is None:
        raise RuntimeError("数据库还没准备好")
    return db


def _sender_name(sender: str) -> str:
    try:
        return _db().get_nickname(sender)
    except Exception:
        return sender


def on_message(msg: dict[str, Any], _listener: Listener) -> None:
    """Listener 回调：只处理私聊文字，映射成 port-wechat 协议。"""
    username = str(msg.get("username", "") or "")
    if username == "" or username.endswith("@chatroom"):
        return  # P1 只做私聊
    if str(msg.get("type", "")) != "文本":
        return
    content = str(msg.get("content", "") or "").strip()
    if content == "":
        return
    sender = str(msg.get("sender_username", "") or "") or username
    self_id = SELF_OVERRIDE or _db().wxid
    if sender == self_id:
        return
    key = f"{username}:{msg.get('local_id')}"
    if key in seen:
        return
    seen.add(key)
    if len(seen) > 5000:
        seen.clear()
    frame = {
        "type": "message",
        "data": {
            "id": str(msg.get("local_id", "")),
            "kind": "private",
            "sender": sender,
            "senderName": _sender_name(sender),
            "content": content,
            "mentionedSelf": False,
            "roomId": None,
            "replyToId": None,
            "ts": int(float(msg.get("create_time", 0) or 0) * 1000),
            "images": [],
        },
    }
    broadcast(frame)
    log("message", sender=sender, name=frame["data"]["senderName"], chars=len(content))


def _send_text(receiver: str, text: str) -> tuple[bool, str]:
    global gui
    with gui_lock:
        who = receiver
        username = receiver
        try:
            if receiver.startswith("wxid_") or receiver.endswith("@chatroom"):
                who = _db().get_nickname(receiver)
            elif receiver in ("filehelper", "文件传输助手"):
                who = "文件传输助手"
            else:
                resolved = _db().username_by_nickname(receiver)
                if resolved:
                    username = resolved
                who = _db().get_nickname(receiver) or receiver
        except Exception:
            who = receiver
        # 第一优先：零焦点 WM_CHAR + PostMessage
        if bg_send is not None and os.environ.get("WECHAT_BG_SEND", "1") != "0":
            try:
                ok, reason = bg_send(text, who)
                log("bg-send", receiver=receiver, ok=ok, reason=reason)
                if ok:
                    return True, "已发送（零焦点）"
                if os.environ.get("WECHAT_ZERO_FOCUS_ONLY", "0") == "1":
                    return False, reason
            except Exception as exc:
                log("bg-send-failed", receiver=receiver, error=str(exc)[:160])
                if os.environ.get("WECHAT_ZERO_FOCUS_ONLY", "0") == "1":
                    return False, "zero-focus:" + type(exc).__name__
        if gui is None:
            gui = WeChatGUI()
        resp = gui.send_msg(text, who, verify=False)
        if bool(resp.is_success):
            return True, str(resp.get("message", ""))
        # GUI 有时已经发出去但回读校验失败；用数据库再确认一次，避免重复发送
        try:
            time.sleep(1.5)
            for msg in _db().get_messages(username, limit=10):
                if msg.get("sender_id") == 2 and text in str(msg.get("content", "")):
                    return True, "已发送（数据库确认）"
        except Exception:
            pass
        return False, str(resp.get("message", ""))


async def handler(ws: ServerConnection) -> None:
    authed = TOKEN == ""
    if not authed:
        try:
            raw = await asyncio.wait_for(ws.recv(), timeout=10)
            frame = json.loads(raw)
            if frame.get("type") != "hello" or frame.get("token") != TOKEN:
                await ws.close()
                return
            authed = True
        except Exception:
            await ws.close()
            return
    clients.add(ws)
    info = _db().get_self_info()
    self_id = SELF_OVERRIDE or str(info.get("username", ""))
    await ws.send(
        json.dumps(
            {
                "type": "ready",
                "selfId": self_id,
                "nickname": info.get("nick_name", ""),
                "version": "wechatauto-replica-4x",
            },
            ensure_ascii=False,
        )
    )
    await ws.send(
        json.dumps(
            {"type": "login", "ok": True, "selfId": self_id, "name": info.get("nick_name", ""), "reason": ""},
            ensure_ascii=False,
        )
    )
    log("client-authed")
    try:
        async for raw in ws:
            try:
                frame = json.loads(raw)
            except Exception:
                continue
            kind = frame.get("type")
            if kind == "ping":
                await ws.send(json.dumps({"type": "pong"}))
                continue
            if kind != "send":
                continue
            request_id = str(frame.get("requestId", ""))
            receiver = str(frame.get("receiver", ""))
            text = str(frame.get("text", ""))
            try:
                ok, reason = await asyncio.to_thread(_send_text, receiver, text)
                await ws.send(
                    json.dumps(
                        {"type": "ack", "requestId": request_id, "ok": ok, **({"reason": reason} if reason else {})},
                        ensure_ascii=False,
                    )
                )
                log("send", receiver=receiver, ok=ok, reason=reason[:120])
            except Exception as exc:
                await ws.send(
                    json.dumps(
                        {"type": "ack", "requestId": request_id, "ok": False, "reason": str(exc)[:120]},
                        ensure_ascii=False,
                    )
                )
    except Exception:
        pass
    finally:
        clients.discard(ws)


async def main() -> None:
    global loop, db
    loop = asyncio.get_running_loop()
    log("wxauto-init")
    db = WeChatDB()
    info = db.get_self_info()
    log("login", selfId=info.get("username"), name=info.get("nick_name"))
    listener = Listener(db, interval=0.8)
    listener.add_all(on_message, discover=True)
    listener.start()
    log("listener-started")
    try:
        async with serve(handler, "127.0.0.1", PORT):
            log("ws-listening", port=PORT, auth=TOKEN != "")
            await asyncio.Future()
    finally:
        listener.stop()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
