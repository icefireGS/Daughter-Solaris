#!/usr/bin/env python3
"""微信 Android 侧车：手机跑微信，PC 通过 ADB + uiautomator2 收发。

前提：
  - 手机已开 USB 调试，adb devices 能看到设备
  - 微信 8.0.49/8.0.50（8.0.52+ 会隐藏无障碍节点）
  - ADBKeyboard 已装（uiautomator2 init 会装）
  - 手机不锁屏，微信保持前台

启动：
  WECHAT_TOKEN=... python scripts/wechat-android-sidecar.py
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import threading
import time
import xml.etree.ElementTree as ET
from typing import Any

import uiautomator2 as u2
from websockets.asyncio.server import ServerConnection, serve

PORT = int(os.environ.get("WECHAT_WS_PORT", "3002"))
TOKEN = os.environ.get("WECHAT_TOKEN", "")
SELF_ID = os.environ.get("WECHAT_SELF_ID", "wxid_demo_0")
TARGET_NAME = os.environ.get("WECHAT_TARGET_NAME", "爸")
TARGET_WXID = os.environ.get("WECHAT_TARGET_WXID", "wxid_demo_1")
ADB_KEYBOARD = "com.github.uiautomator/.AdbKeyboard"
POLL_SEC = float(os.environ.get("WECHAT_POLL_SEC", "1.2"))
DEVICE_SERIAL = os.environ.get("WECHAT_ANDROID_SERIAL", "").strip()
# 0 = 不抢手机：用户退出聊天/微信时不自动点回去；1 = 强制保持目标聊天页
FORCE_TARGET = os.environ.get("WECHAT_FORCE_TARGET", "0") == "1"
# 1 = 会话列表有未读时自动打开并投递（多人私聊）；0 = 只看当前聊天
MULTI_CHAT = os.environ.get("WECHAT_MULTI_CHAT", "1") == "1"
SKIP_CHAT_NAMES = {"订阅号消息", "腾讯新闻", "微信团队", "文件传输助手"}

clients: set[ServerConnection] = set()
loop: asyncio.AbstractEventLoop | None = None
device: u2.Device | None = None
send_lock = threading.Lock()
log_lock = threading.Lock()


def log(event: str, **extra: Any) -> None:
    with log_lock:
        print(
            json.dumps(
                {"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "event": event, **extra},
                ensure_ascii=False,
            ),
            flush=True,
        )


def d() -> u2.Device:
    if device is None:
        raise RuntimeError("device not ready")
    return device


def broadcast(frame: dict[str, Any]) -> None:
    if loop is None:
        return
    text = json.dumps(frame, ensure_ascii=False)
    for ws in list(clients):
        try:
            asyncio.run_coroutine_threadsafe(ws.send(text), loop)
        except Exception:
            clients.discard(ws)


def _bounds(node: ET.Element) -> tuple[int, int, int, int]:
    raw = node.get("bounds") or "[0,0][0,0]"
    try:
        a, b = raw.split("][")
        l, t = [int(x) for x in a.strip("[").split(",")]
        r, bt = [int(x) for x in b.strip("]").split(",")]
        return l, t, r, bt
    except Exception:
        return 0, 0, 0, 0


def _snapshot() -> dict[str, Any]:
    root = ET.fromstring(d().dump_hierarchy())
    title = ""
    incoming: list[str] = []
    outgoing: list[str] = []
    has_input = False
    input_text = ""
    width = int(d().info.get("displayWidth") or 1224)
    for n in root.iter("node"):
        rid = n.get("resource-id") or ""
        text = (n.get("text") or "").strip()
        if rid.endswith("obn") and text:
            title = text
        if rid.endswith("bkk"):
            has_input = True
            input_text = text
        if rid.endswith("bkl") and text:
            left, top, right, bottom = _bounds(n)
            # 先看右边界：自己的长消息也可能从屏幕左半边开始，不能只看左边
            if right > width * 0.80:
                outgoing.append(text)
            elif left < width * 0.35:
                incoming.append(text)
    return {
        "title": title,
        "incoming": incoming,
        "outgoing": outgoing,
        "hasInput": has_input,
        "inputText": input_text,
    }


def _foreground() -> bool:
    try:
        cur = d().app_current()
        if cur.get("package") == "com.tencent.mm":
            return True
    except Exception:
        pass
    try:
        d().screen_on()
        d().unlock()
    except Exception:
        pass
    try:
        d().app_start("com.tencent.mm", wait=True, stop=False)
    except Exception:
        pass
    time.sleep(1.0)
    return True


def _back_to_list() -> None:
    for _ in range(3):
        snap = _snapshot()
        if snap["title"] == "":
            return
        try:
            d().press("back")
        except Exception:
            pass
        time.sleep(0.5)


def _chat_rows() -> list[dict[str, Any]]:
    """读会话列表：名字 / 摘要 / 是否未读 / 行坐标。"""
    root = ET.fromstring(d().dump_hierarchy())
    rows: list[dict[str, Any]] = []
    for node in root.iter("node"):
        rid = node.get("resource-id") or ""
        if not rid.endswith("cj1") or node.get("clickable") != "true":
            continue
        name = ""
        summary = ""
        unread = False
        for child in node.iter():
            crid = child.get("resource-id") or ""
            text = (child.get("text") or "").strip()
            if crid.endswith("kbq") and text:
                name = text
            elif crid.endswith("ht5") and text:
                summary = text
            elif crid.endswith("a_h") or crid.endswith("osw"):
                unread = True
        if name == "":
            continue
        rows.append({"name": name, "summary": summary, "unread": unread,
                     "bounds": _bounds(node)})
    return rows


def _click_bounds(bounds: tuple[int, int, int, int]) -> None:
    left, top, right, bottom = bounds
    d().click((left + right) // 2, (top + bottom) // 2)


def _open_chat(name: str) -> bool:
    _foreground()
    if _snapshot()["title"] == name:
        return True
    _back_to_list()
    for _ in range(3):
        rows = _chat_rows()
        row = next((r for r in rows if r["name"] == name), None)
        if row is None:
            row = next((r for r in rows if name in r["name"] or r["name"] in name), None)
        if row is not None:
            _click_bounds(row["bounds"])
            time.sleep(0.8)
            if _snapshot()["title"] == name:
                return True
        time.sleep(0.5)
    return False


def ensure_target_chat() -> bool:
    return _open_chat(TARGET_NAME)


def send_text(receiver: str, text: str) -> tuple[bool, str]:
    with send_lock:
        target = TARGET_NAME if receiver in (TARGET_WXID, TARGET_NAME) else receiver
        if not _open_chat(target):
            return False, "chat_not_found"
        try:
            box = d()(resourceId="com.tencent.mm:id/bkk")
            if not box.exists:
                return False, "no_input_field"
            box.click()
            time.sleep(0.3)
            d().send_keys(text, clear=True)
            time.sleep(0.5)
            send = d()(text="发送")
            if not send.exists:
                return False, "no_send_button"
            # 点发送前确认文字确实进了输入框，避免空发
            typed = str(d()(resourceId="com.tencent.mm:id/bkk").info.get("text") or "")
            if typed.strip() == "":
                return False, "content_not_typed"
            send.click()
            # UI 渲染有延迟：输入框清空或出现自己气泡都算发送成功
            deadline = time.time() + 3.0
            while time.time() < deadline:
                snap = _snapshot()
                if any(text in item or item in text for item in snap["outgoing"][-4:]):
                    return True, "sent"
                if snap["hasInput"] and snap["inputText"].strip() == "":
                    return True, "sent"
                time.sleep(0.35)
            return False, "unverified"
        except Exception as exc:
            return False, "error:" + type(exc).__name__


def _sender_wxid(name: str) -> str:
    return TARGET_WXID if name == TARGET_NAME else name


def _emit(chat_name: str, text: str) -> None:
    frame = {
        "type": "message",
        "data": {
            "id": f"android-{int(time.time() * 1000)}",
            "kind": "private",
            "sender": TARGET_WXID if chat_name == TARGET_NAME else chat_name,
            "senderName": chat_name,
            "content": text,
            "mentionedSelf": False,
            "roomId": None,
            "replyToId": None,
            "ts": int(time.time() * 1000),
            "images": [],
        },
    }
    broadcast(frame)
    log("message", sender=chat_name, chars=len(text))


def monitor() -> None:
    baselines: dict[str, tuple[str, ...]] = {}

    def handle(chat_name: str, incoming: list[str], initial_unread: bool = False) -> None:
        current = tuple(incoming)
        previous = baselines.get(chat_name)
        baselines[chat_name] = current
        if previous is None:
            if not initial_unread or not current:
                log("baseline", chat=chat_name, count=len(current))
                return
            new = [current[-1]]
        elif current[: len(previous)] == previous:
            new = list(current[len(previous):])
        elif current and previous and current[-1] == previous[-1]:
            new = []
        else:
            # 列表被清空、滚动或切换会话：重启基线，不重放旧消息
            new = []
        for text in new:
            _emit(chat_name, text)

    while True:
        try:
            if FORCE_TARGET:
                _foreground()
                if not ensure_target_chat():
                    time.sleep(2.0)
                    continue
                snap = _snapshot()
                if snap["title"] != "":
                    handle(snap["title"], snap["incoming"])
                time.sleep(POLL_SEC)
                continue

            cur = d().app_current()
            if cur.get("package") != "com.tencent.mm":
                time.sleep(POLL_SEC)
                continue
            snap = _snapshot()
            if snap["title"] != "":
                handle(snap["title"], snap["incoming"])
            elif MULTI_CHAT:
                rows = _chat_rows()
                unread = [
                    r for r in rows
                    if r["unread"]
                    and r["name"] not in SKIP_CHAT_NAMES
                    and "(" not in r["name"] and "（" not in r["name"]
                ]
                if unread:
                    row = unread[0]
                    _click_bounds(row["bounds"])
                    time.sleep(0.8)
                    opened = _snapshot()
                    if opened["title"] == row["name"]:
                        handle(row["name"], opened["incoming"], initial_unread=True)
            time.sleep(POLL_SEC)
        except Exception as exc:
            log("monitor-error", error=str(exc)[:160])
            time.sleep(2.0)


async def handler(ws: ServerConnection) -> None:
    authed = TOKEN == ""
    if not authed:
        try:
            raw = await asyncio.wait_for(ws.recv(), timeout=10)
            frame = json.loads(raw)
            if frame.get("type") != "hello" or frame.get("token") != TOKEN:
                await ws.close()
                return
        except Exception:
            await ws.close()
            return
    clients.add(ws)
    await ws.send(
        json.dumps(
            {"type": "ready", "selfId": SELF_ID, "nickname": "Solaris", "version": "android-uiautomator2"},
            ensure_ascii=False,
        )
    )
    await ws.send(
        json.dumps(
            {"type": "login", "ok": True, "selfId": SELF_ID, "name": "Solaris", "reason": ""},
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
            if frame.get("type") == "ping":
                await ws.send(json.dumps({"type": "pong"}))
                continue
            if frame.get("type") != "send":
                continue
            rid = str(frame.get("requestId", ""))
            ok, reason = await asyncio.to_thread(
                send_text, str(frame.get("receiver", "")), str(frame.get("text", ""))
            )
            await ws.send(
                json.dumps(
                    {"type": "ack", "requestId": rid, "ok": ok, **({"reason": reason} if reason else {})},
                    ensure_ascii=False,
                )
            )
            log("send", receiver=frame.get("receiver"), ok=ok, reason=reason)
    except Exception:
        pass
    finally:
        clients.discard(ws)


async def main() -> None:
    global loop, device
    loop = asyncio.get_running_loop()
    log("android-init")
    device = u2.connect(DEVICE_SERIAL) if DEVICE_SERIAL else u2.connect()
    log("android-device", serial=device.serial, size=device.window_size())
    try:
        device.shell(f"ime enable {ADB_KEYBOARD}")
        device.shell(f"ime set {ADB_KEYBOARD}")
        device.shell("settings put global stay_on_while_plugged_in 3")
    except Exception as exc:
        log("android-prepare-warn", error=str(exc)[:160])
    threading.Thread(target=monitor, daemon=True, name="wx-monitor").start()
    async with serve(handler, "127.0.0.1", PORT):
        log("ws-listening", port=PORT, auth=TOKEN != "")
        await asyncio.Future()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
