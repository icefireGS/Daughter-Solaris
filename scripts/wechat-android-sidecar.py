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
import re
import sys
import threading
import time
import xml.etree.ElementTree as ET
from typing import Any

import uiautomator2 as u2
from websockets.asyncio.server import ServerConnection, serve

PORT = int(os.environ.get("WECHAT_WS_PORT", "3002"))
TOKEN = os.environ.get("WECHAT_TOKEN", "")
from pathlib import Path
_DATA_HOME = Path(os.environ.get("SOLARIS_HOME", Path.home() / "daughter"))
_profile = _DATA_HOME / "private-identity.json"
_identity = json.loads(_profile.read_text("utf8")) if _profile.exists() else {}
SELF_ID = os.environ.get("WECHAT_SELF_ID") or _identity.get("wechatSelf")
TARGET_NAME = os.environ.get("WECHAT_TARGET_NAME", "爸")
TARGET_WXID = os.environ.get("WECHAT_TARGET_WXID") or _identity.get("wechatTarget")
if not SELF_ID or not TARGET_WXID:
    raise RuntimeError("Missing WeChat account binding")
ADB_KEYBOARD = "com.github.uiautomator/.AdbKeyboard"
POLL_SEC = float(os.environ.get("WECHAT_POLL_SEC", "1.2"))
DEVICE_SERIAL = os.environ.get("WECHAT_ANDROID_SERIAL", "").strip()
# PC 微信数据库收消息；手机只负责发送和好友审批
DB_RECEIVE = os.environ.get("WECHAT_DB_RECEIVE", "1") == "1"
UI_MONITOR = os.environ.get("WECHAT_UI_MONITOR", "0") == "1"
# 0 = 不抢手机：用户退出聊天/微信时不自动点回去；1 = 强制保持目标聊天页
FORCE_TARGET = os.environ.get("WECHAT_FORCE_TARGET", "0") == "1"
# 1 = 处理完一个会话后自动回微信主界面，继续扫其他红点
AUTO_RETURN = os.environ.get("WECHAT_AUTO_RETURN", "1") == "1"
# 1 = 会话列表有未读时自动打开并投递（多人私聊）；0 = 只看当前聊天
MULTI_CHAT = os.environ.get("WECHAT_MULTI_CHAT", "1") == "1"
SKIP_CHAT_NAMES = {"订阅号消息", "腾讯新闻", "微信团队", "文件传输助手"}
# 好友请求轮询间隔；0 = 关闭。只在微信前台、屏幕亮着时轮询。
FRIEND_POLL_SEC = float(os.environ.get("WECHAT_FRIEND_POLL", "20"))
FRIEND_BUTTON_TEXTS = {"接受", "通过", "拒绝", "不通过"}
FRIEND_HEADER_TEXTS = {"近三天", "昨天", "今天", "朋友推荐", "新的朋友"}

clients: set[ServerConnection] = set()
loop: asyncio.AbstractEventLoop | None = None
device: u2.Device | None = None
db: Any = None
db_listener: Any = None
db_start_ts = 0.0
db_seen: set[str] = set()
db_downloader: Any = None
self_nick = ""
DB_MEDIA_DIR = os.environ.get("WECHAT_DB_MEDIA_DIR", r"D:\daughter-wechat\wechat-media")
HISTORY_FILE = os.environ.get("WECHAT_HISTORY_FILE", r"D:\daughter-wechat\wechat-history.json")
HISTORY_ZONE = os.environ.get("WECHAT_HISTORY_SECONDS", "86400")
send_lock = threading.Lock()
log_lock = threading.Lock()
pending_friend_rows: dict[str, dict[str, Any]] = {}
seen_friend_signatures: set[str] = set()
pending_friend_frames: list[dict[str, Any]] = []
pending_message_frames: list[dict[str, Any]] = []
pending_history_frames: list[dict[str, Any]] = []
recent_sends: dict[tuple[str, str], float] = {}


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


def _ensure_unlocked() -> None:
    """锁屏时 app_current 可能仍是微信；用 SystemUI 包名判断并重试上滑。"""
    try:
        for _ in range(4):
            device = d()
            if device.info.get("screenOn") is False:
                device.screen_on()
                time.sleep(0.4)
            if device.info.get("currentPackageName") != "com.android.systemui":
                return
            try:
                device.unlock()
            except Exception:
                pass
            time.sleep(0.7)
            # 部分锁屏不会响应 unlock()，显式从底部上滑一次
            try:
                width, height = device.window_size()
                device.swipe(width // 2, int(height * 0.88), width // 2, int(height * 0.12), 0.18)
            except Exception:
                pass
            time.sleep(0.7)
    except Exception:
        pass


def _foreground() -> bool:
    _ensure_unlocked()
    try:
        device = d()
        cur = device.app_current()
        info = device.info
        # currentPackageName 比 app_current 更可靠：锁屏时 app_current 可能是旧应用。
        if cur.get("package") == "com.tencent.mm" and info.get("currentPackageName") == "com.tencent.mm":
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


def _return_to_chat_list() -> None:
    """从聊天页/请求详情/联系人资料页退回到微信会话列表。"""
    for _ in range(5):
        activity = str(d().app_current().get("activity") or "")
        title = _snapshot()["title"]
        # 聊天页的 Activity 也是 LauncherUI，必须靠 title 判断；
        # 会话列表的 title 为空。
        if activity.endswith(".ui.LauncherUI") and title == "":
            break
        d().press("back")
        time.sleep(0.5)
    try:
        if not str(d().app_current().get("activity") or "").endswith(".ui.LauncherUI"):
            d().app_start("com.tencent.mm", wait=True, stop=False)
            time.sleep(0.6)
    except Exception:
        pass
    width, height = d().window_size()
    # 底部“微信”页签；如果已经在聊天列表，这一下是无害的
    d().click(int(width * 0.125), int(height - 45))
    time.sleep(0.6)


def _back_to_list() -> None:
    # 联系人资料页/新的朋友页的 title 可能为空，不能只看 title 判断是否已在会话列表。
    # 统一退回会话列表：按 back 到 LauncherUI，再点底部“微信”页签。
    _return_to_chat_list()


def _open_chat_from_contacts(name: str) -> bool:
    """新好友还没有会话行时，从通讯录打开资料页，再点“发消息”。"""
    try:
        width, height = d().window_size()
        # 底部第二个页签：通讯录
        d().click(int(width * 0.375), height - 45)
        time.sleep(0.7)
        root = ET.fromstring(d().dump_hierarchy())
        node = next(
            (n for n in root.iter("node") if (n.get("text") or "").strip() == name),
            None,
        )
        if node is None:
            # 群聊不在通讯录首层，先点“群聊”分组再找
            group_entry = next(
                (n for n in root.iter("node") if (n.get("text") or "").strip() == "群聊"),
                None,
            )
            if group_entry is not None:
                _click_bounds(_bounds(group_entry))
                time.sleep(0.8)
                root = ET.fromstring(d().dump_hierarchy())
                node = next(
                    (n for n in root.iter("node") if (n.get("text") or "").strip() == name),
                    None,
                )
        if node is None:
            return False
        bounds = _bounds(node)
        _click_bounds(bounds)
        time.sleep(0.9)
        activity = str(d().app_current().get("activity") or "")
        if "ContactInfoUI" in activity:
            root = ET.fromstring(d().dump_hierarchy())
            button = next(
                (n for n in root.iter("node") if (n.get("text") or "").strip() == "发消息"),
                None,
            )
            if button is None:
                return False
            _click_bounds(_bounds(button))
            time.sleep(0.9)
        if _title_matches(name):
            return True
        # 有的版本聊天页标题是备注/昵称，不强求完全相等；能发消息即可
        return "ChattingUI" in str(d().app_current().get("activity") or "")
    except Exception:
        return False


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
            elif crid.endswith("a_h") or crid.endswith("osw") or crid.endswith("o_u"):
                unread = True
        if name == "":
            continue
        rows.append({"name": name, "summary": summary, "unread": unread,
                     "bounds": _bounds(node)})
    return rows


def _click_bounds(bounds: tuple[int, int, int, int]) -> None:
    left, top, right, bottom = bounds
    d().click((left + right) // 2, (top + bottom) // 2)


def _title_matches(name: str) -> bool:
    title = str(_snapshot()["title"] or "")
    if title == name:
        return True
    # 群聊标题通常带人数：群聊示例(12)
    return title.startswith(name + "(") or title.startswith(name + "（")


def _open_chat(name: str) -> bool:
    _foreground()
    if _title_matches(name):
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
            if _title_matches(name):
                return True
        time.sleep(0.5)
    return _open_chat_from_contacts(name)


def ensure_target_chat() -> bool:
    return _open_chat(TARGET_NAME)


def send_text(receiver: str, text: str) -> tuple[bool, str]:
    with send_lock:
        now = time.time()
        for key, at in list(recent_sends.items()):
            if now - at > 120:
                recent_sends.pop(key, None)
        key = (receiver, text.strip())
        if key in recent_sends:
            log("send-duplicate-suppressed", receiver=receiver, chars=len(text))
            return True, "duplicate_suppressed"
        target = TARGET_NAME if receiver in (TARGET_WXID, TARGET_NAME) else _resolve_send_name(receiver)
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
                    recent_sends[key] = time.time()
                    _auto_return_to_list()
                    return True, "sent"
                if snap["hasInput"] and snap["inputText"].strip() == "":
                    recent_sends[key] = time.time()
                    _auto_return_to_list()
                    return True, "sent"
                time.sleep(0.35)
            recent_sends[key] = time.time()
            _auto_return_to_list()
            return False, "unverified"
        except Exception as exc:
            return False, "error:" + type(exc).__name__


def _sender_wxid(name: str) -> str:
    return TARGET_WXID if name == TARGET_NAME else name


def _auto_return_to_list() -> None:
    if AUTO_RETURN:
        _back_to_list()
        time.sleep(0.3)


def _page_has_title(title: str) -> bool:
    try:
        root = ET.fromstring(d().dump_hierarchy())
    except Exception:
        return False
    for node in root.iter("node"):
        if (node.get("text") or "").strip() == title and node.get("resource-id") == "android:id/text1":
            return True
    return False


def _click_node(node: ET.Element) -> None:
    _click_bounds(_bounds(node))


def _find_text_node(root: ET.Element, text: str) -> ET.Element | None:
    for node in root.iter("node"):
        if (node.get("text") or "").strip() == text:
            return node
    return None


def _open_new_friends_page() -> bool:
    """打开 通讯录 → 新的朋友。"""
    _foreground()
    if _page_has_title("新的朋友"):
        return True
    width, height = d().window_size()
    # 底部“通讯录”tab：用坐标，文本节点本身不可点
    d().click(int(width * 0.375), int(height - 45))
    time.sleep(0.8)
    root = ET.fromstring(d().dump_hierarchy())
    node = _find_text_node(root, "新的朋友")
    if node is not None:
        _click_node(node)
        time.sleep(0.8)
        return _page_has_title("新的朋友")
    # 新版微信通讯录可能不显示“新的朋友”入口，而是在“朋友推荐”卡片里
    # 直接点推荐/请求的名字，会打开 FMessageConversationUI。
    for candidate in root.iter("node"):
        rid = candidate.get("resource-id") or ""
        text = (candidate.get("text") or "").strip()
        if rid.endswith("g_d") and text:
            _click_node(candidate)
            time.sleep(0.8)
            return _page_has_title("新的朋友")
    return False


def _leave_new_friends_page() -> None:
    try:
        # 先一路退回，直到离开“新的朋友”/请求详情
        for _ in range(4):
            activity = str(d().app_current().get("activity") or "")
            if "FMessageConversationUI" not in activity and not _page_has_title("新的朋友"):
                break
            d().press("back")
            time.sleep(0.6)
        root = ET.fromstring(d().dump_hierarchy())
        tab = _find_text_node(root, "微信")
        if tab is not None:
            _click_node(tab)
        else:
            width, height = d().window_size()
            d().click(int(width * 0.125), int(height - 45))
        time.sleep(0.6)
    except Exception:
        pass


def _friend_request_rows() -> list[dict[str, Any]]:
    """从“新的朋友”页面提取待处理请求。

    WeChat 的节点 id 不稳定，这里以按钮文本为锚点：
    接受/通过/拒绝/不通过 的最近可点祖先 = 一条请求。
    """
    root = ET.fromstring(d().dump_hierarchy())
    parent: dict[ET.Element, ET.Element] = {}
    for p in root.iter("node"):
        for c in p:
            parent[c] = p
    rows: list[dict[str, Any]] = []
    for button in root.iter("node"):
        label = ((button.get("text") or "") or (button.get("content-desc") or "")).strip()
        if label not in FRIEND_BUTTON_TEXTS:
            continue
        row = button
        for _ in range(6):
            up = parent.get(row)
            if up is None:
                break
            row = up
            if row.get("clickable") == "true" and _bounds(row)[2] - _bounds(row)[0] > 300:
                break
        texts: list[str] = []
        for child in row.iter("node"):
            value = (child.get("text") or "").strip()
            if value and value not in FRIEND_BUTTON_TEXTS:
                texts.append(value)
        # 名字优先取不是时间/分组标题的首个短文本
        candidates = [
            value for value in texts
            if value not in FRIEND_HEADER_TEXTS
            and len(value) <= 40
            and "：" not in value
            and ":" not in value
        ]
        name = candidates[0] if candidates else "微信好友"
        comment = " ".join(candidates[1:])[:160]
        if comment == "":
            comment = " ".join(v for v in texts if v != name)[:160]
        signature = name + "|" + comment
        rows.append(
            {
                "signature": signature,
                "name": name,
                "comment": comment,
                "button": label,
                "buttonBounds": _bounds(button),
                "rowBounds": _bounds(row),
            }
        )
    # 去重：同一请求只保留“接受/通过”那一行
    unique: dict[str, dict[str, Any]] = {}
    for row in rows:
        key = row["signature"]
        if key not in unique or row["button"] in ("接受", "通过"):
            unique[key] = row
    return list(unique.values())


def scan_friend_requests() -> None:
    with send_lock:
        if not _open_new_friends_page():
            # 没有新的朋友入口/请求：别把手机留在通讯录页
            _leave_new_friends_page()
            return
        rows = _friend_request_rows()
        if not rows:
            # 页面清空后允许同一个人以后重新申请
            seen_friend_signatures.clear()
        if rows and not clients:
            # 插件还没连上：先别标记已读，等它连上后的下一轮再投
            log("friend-request-waiting", count=len(rows))
            _leave_new_friends_page()
            return
        for row in rows:
            signature = str(row["signature"])
            if signature in seen_friend_signatures:
                continue
            seen_friend_signatures.add(signature)
            flag = "wxf-" + str(int(time.time() * 1000)) + "-" + str(len(pending_friend_rows))
            pending_friend_rows[flag] = row
            frame = {
                "type": "friend_request",
                "data": {
                    "flag": flag,
                    "userId": str(row["name"]),
                    "nickname": str(row["name"]),
                    "comment": str(row["comment"]),
                },
            }
            pending_friend_frames.append(frame)
            broadcast(frame)
            log("friend-request", name=row["name"], comment=str(row["comment"])[:80], clients=len(clients))
        _leave_new_friends_page()


def _resolve_friend_wxid(name: str) -> str:
    if db is None or name == "":
        return ""
    try:
        hits = db.search_contact(name)
        if isinstance(hits, list):
            for hit in hits:
                username = str(hit.get("username", "") or "")
                if username:
                    return username
    except Exception:
        pass
    try:
        return str(db.username_by_nickname(name) or "")
    except Exception:
        return ""


def respond_friend(flag: str, approve: bool, remark: str = "") -> tuple[bool, str, str]:
    with send_lock:
        row = pending_friend_rows.get(flag)
        if row is None:
            return False, "unknown_request", ""
        if not _open_new_friends_page():
            return False, "new_friends_page_not_found", ""
        rows = _friend_request_rows()
        target = next((r for r in rows if r["signature"] == row["signature"]), None)
        if target is None:
            return False, "request_not_found", ""
        labels = ("接受", "通过") if approve else ("拒绝", "不通过")
        button_bounds = target["buttonBounds"]
        # 在同一行里找本次要点的那个按钮，避免把“接受”和“拒绝”点反
        root = ET.fromstring(d().dump_hierarchy())
        rb = target.get("rowBounds") or (0, 0, 0, 0)
        for node in root.iter("node"):
            label = ((node.get("text") or "") or (node.get("content-desc") or "")).strip()
            if label not in labels:
                continue
            nb = _bounds(node)
            if nb[0] >= rb[0] and nb[2] <= rb[2] and nb[1] >= rb[1] and nb[3] <= rb[3] + 20:
                button_bounds = nb
                break
        _click_bounds(button_bounds)
        time.sleep(0.8)
        # 某些版本点接受后进入验证页，有“完成/确定/发送”就点一下
        if approve:
            for text in ("完成", "确定", "发送"):
                if d()(text=text).exists:
                    d()(text=text).click()
                    time.sleep(0.5)
                    break
        _leave_new_friends_page()
        _back_to_list()
        pending_friend_rows.pop(flag, None)
        wxid = _resolve_friend_wxid(str(row.get("name", "") or "")) if approve else ""
        log("friend-respond", flag=flag, approve=approve, remark=remark[:40], wxid=wxid)
        return True, "ok", wxid


def emit_message(
    sender: str,
    sender_name: str,
    text: str,
    *,
    kind: str = "private",
    room_id: str | None = None,
    room_name: str | None = None,
    mentioned_self: bool = False,
    message_id: str | None = None,
    ts: int | None = None,
    images: list[str] | None = None,
) -> None:
    frame = {
        "type": "message",
        "data": {
            "id": message_id or f"wx-{int(time.time() * 1000)}",
            "kind": kind,
            "sender": sender,
            "senderName": sender_name,
            "content": text,
            "mentionedSelf": mentioned_self,
            "roomId": room_id,
            "roomName": room_name,
            "replyToId": None,
            "ts": ts or int(time.time() * 1000),
            "images": images or [],
        },
    }
    if clients:
        broadcast(frame)
    else:
        pending_message_frames.append(frame)
        log("message-queued", sender=sender, chars=len(text))
    log("message", sender=sender, senderName=sender_name, kind=kind, chars=len(text))


def _emit(chat_name: str, text: str) -> None:
    emit_message(
        TARGET_WXID if chat_name == TARGET_NAME else chat_name,
        chat_name,
        text,
    )


def _db_display_name(username: str) -> str:
    try:
        return str(db.get_nickname(username) or username)
    except Exception:
        return username


def _find_and_click_text(text: str) -> bool:
    try:
        root = ET.fromstring(d().dump_hierarchy())
    except Exception:
        return False
    for node in root.iter("node"):
        if (node.get("text") or "").strip() != text:
            continue
        _click_node(node)
        return True
    return False


def send_image(receiver: str, file_path: str) -> tuple[bool, str]:
    """把本机图片 push 到手机，再走 微信聊天 → + → 相册 → 发送。"""
    with send_lock:
        target = TARGET_NAME if receiver in (TARGET_WXID, TARGET_NAME) else _resolve_send_name(receiver)
        if not _open_chat(target):
            return False, "chat_not_found"
        if not os.path.exists(file_path):
            return False, "image_not_found"
        ext = os.path.splitext(file_path)[1].lower() or ".png"
        remote = f"/sdcard/DCIM/wx-out-{int(time.time() * 1000)}{ext}"
        try:
            d().push(file_path, remote)
            uri = "file://" + remote
            d().shell(
                f"am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d {uri}"
            )
        except Exception as exc:
            return False, "push_failed:" + type(exc).__name__
        time.sleep(0.8)
        # 聊天输入栏右侧的“+”
        plus = d()(resourceId="com.tencent.mm:id/bjz")
        if not plus.exists:
            return False, "plus_not_found"
        plus.click()
        time.sleep(0.6)
        if not _find_and_click_text("相册"):
            return False, "album_menu_not_found"
        time.sleep(1.2)
        width, height = d().window_size()
        # 相册按时间倒序，刚 push 的图在第一格
        d().click(int(width * 0.13), int(height * 0.18))
        time.sleep(1.0)
        activity = str(d().app_current().get("activity") or "")
        if "ImagePreviewUI" in activity:
            if not _find_and_click_text("发送"):
                return False, "preview_send_not_found"
        elif "AlbumPreviewUI" in activity:
            if not _find_and_click_text("发送"):
                return False, "album_send_not_found"
        else:
            # 有的版本点第一格直接进入发送预览页，再找一次
            _find_and_click_text("发送")
        time.sleep(1.0)
        _auto_return_to_list()
        recent_sends[("image", remote)] = time.time()
        return True, "sent"


def _on_db_message(message: dict[str, Any], _listener: Any) -> None:
    username = str(message.get("username", "") or "")
    if username == "":
        return
    is_group = username.endswith("@chatroom")
    sender = str(message.get("sender_username", "") or "") or username
    try:
        self_id = str(db.wxid)
    except Exception:
        self_id = SELF_ID
    if sender in (self_id, ""):
        return
    content = str(message.get("content", "") or "").strip()
    if content == "":
        return
    msg_type = str(message.get("type", "") or "")
    ts_raw = float(message.get("create_time", 0) or 0)
    # Listener 启动时会回放历史；只收启动之后的新消息
    if db_start_ts > 0 and ts_raw > 0 and ts_raw < db_start_ts - 5:
        return
    images: list[str] = []
    if msg_type in ("图片", "Image"):
        content = "[图片]"
        if db_downloader is not None:
            try:
                local_id = int(message.get("local_id", 0) or 0)
                path = db_downloader.download_image(
                    username,
                    local_id,
                    save_dir=DB_MEDIA_DIR,
                    shard=message.get("shard"),
                )
                if path:
                    images = [str(path)]
            except Exception as exc:
                log("db-image-failed", user=username, error=str(exc)[:160])
    elif msg_type in ("动画表情", "表情", "Emoji"):
        content = "[表情]"
        matched = re.search(r'(?:cdnurl|thumburl)\s*=\s*"([^"]+)"', str(message.get("content", "") or ""))
        if matched:
            images = [matched.group(1).replace("&amp;", "&")]
    elif msg_type in ("文本", "Text"):
        content = str(message.get("content", "") or "").strip()
    else:
        return
    if content == "":
        return
    key = f"{username}:{message.get('local_id', '')}"
    if key in db_seen:
        return
    db_seen.add(key)
    if len(db_seen) > 5000:
        db_seen.clear()
    room_name: str | None = None
    mentioned = False
    if is_group:
        try:
            room_name = str(db.group_id_to_name(username) or "")
        except Exception:
            room_name = ""
        if room_name == "":
            room_name = username
        mentioned = bool(
            self_nick and (("@" + self_nick) in content or "@所有人" in content)
        )
    emit_message(
        sender,
        _db_display_name(sender),
        content,
        kind="group" if is_group else "private",
        room_id=username if is_group else None,
        room_name=room_name,
        mentioned_self=mentioned,
        message_id=("db:group:" if is_group else "db:private:") + key,
        ts=int(ts_raw * 1000) if ts_raw > 0 else int(time.time() * 1000),
        images=images,
    )


def _history_since() -> float:
    # 优先用 DSH 记的最后一句入站时间；没有就用本地文件；再没有只回看 1 小时
    try:
        state = json.loads(open(_DATA_HOME / "state.json", encoding="utf-8").read())
        raw = state.get("runtime", {}).get("last_inbound_at")
        if isinstance(raw, str) and raw:
            from datetime import datetime

            return datetime.fromisoformat(raw).timestamp()
    except Exception:
        pass
    try:
        raw = json.loads(open(HISTORY_FILE, encoding="utf-8").read())
        value = float(raw.get("at", 0))
        if value > 0:
            return value
    except Exception:
        pass
    return time.time() - 3600


def scan_history() -> None:
    """开机时把停机期间的消息写成一帧历史，不投递、不逐条回。"""
    if db is None:
        return
    since = _history_since()
    now = time.time()
    messages: list[dict[str, Any]] = []
    try:
        sessions = db.get_sessions()
    except Exception as exc:
        log("history-sessions-failed", error=str(exc)[:160])
        return
    for session in sessions:
        username = str(session.get("username", "") or "")
        if username == "":
            continue
        try:
            rows = db.get_messages(username, limit=300)
        except Exception:
            continue
        for row in rows:
            created = float(row.get("create_time", 0) or 0)
            if created < since or created > now + 5:
                continue
            sender = str(row.get("sender_username", "") or "") or username
            try:
                self_id = str(db.wxid)
            except Exception:
                self_id = SELF_ID
            if sender == self_id:
                continue
            msg_type = str(row.get("type", "") or "")
            if msg_type in ("文本", "Text"):
                content = str(row.get("content", "") or "").strip()
            elif msg_type in ("图片", "Image"):
                content = "[图片]"
            else:
                continue
            if content == "":
                continue
            kind = "group" if username.endswith("@chatroom") else "private"
            room_name: str | None = None
            if kind == "group":
                try:
                    room_name = str(db.group_id_to_name(username) or username)
                except Exception:
                    room_name = username
            messages.append(
                {
                    "id": f"history:{username}:{row.get('local_id', '')}",
                    "kind": kind,
                    "sender": sender,
                    "senderName": _db_display_name(sender),
                    "content": content,
                    "roomId": username if kind == "group" else None,
                    "roomName": room_name,
                    "ts": int(created * 1000),
                }
            )
    messages.sort(key=lambda item: item["ts"])
    if messages:
        frame = {
            "type": "history",
            "data": {
                "since": int(since * 1000),
                "until": int(now * 1000),
                "messages": messages[:2000],
            },
        }
        if clients:
            broadcast(frame)
        else:
            pending_history_frames.append(frame)
        log("history-archived", count=len(messages))
    try:
        with open(HISTORY_FILE, "w", encoding="utf-8") as handle:
            json.dump({"at": now}, handle)
    except Exception:
        pass


def start_db_listener() -> None:
    global db, db_listener, db_start_ts, db_downloader, self_nick
    from wechatauto.db import Listener, WeChatDB
    from wechatauto.media import MediaDownloader

    db = WeChatDB()
    db_start_ts = time.time()
    try:
        os.makedirs(DB_MEDIA_DIR, exist_ok=True)
        db_downloader = MediaDownloader(db, save_dir=DB_MEDIA_DIR)
    except Exception as exc:
        log("db-media-init-failed", error=str(exc)[:160])
    info = db.get_self_info()
    self_nick = str(info.get("nick_name", "") or "")
    log("db-login", selfId=info.get("username"), name=info.get("nick_name"))
    db_listener = Listener(db, interval=0.8)
    db_listener.add_all(_on_db_message, discover=True)
    db_listener.start()
    log("db-listener-started")
    threading.Thread(target=scan_history, daemon=True, name="wx-history").start()


def _resolve_send_name(receiver: str) -> str:
    """插件传 wxid/群 id；手机 UI 需要显示名。"""
    if receiver in ("filehelper", "文件传输助手"):
        return "文件传输助手"
    try:
        if db is not None:
            if receiver.endswith("@chatroom"):
                return str(db.group_id_to_name(receiver) or receiver)
            return str(db.get_nickname(receiver) or receiver)
    except Exception:
        pass
    return receiver


def monitor() -> None:
    baselines: dict[str, tuple[str, ...]] = {}
    last_friend_check = 0.0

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

    log("monitor-start")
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
                if not rows:
                    # 停在通讯录/好友页/联系人资料页：先退回会话列表，
                    # 否则新消息永远不会被扫描到。
                    _return_to_chat_list()
                    continue
                unread = [
                    r for r in rows
                    if r["unread"] and r["name"] not in SKIP_CHAT_NAMES
                ]
                if unread:
                    row = unread[0]
                    _click_bounds(row["bounds"])
                    time.sleep(0.8)
                    opened = _snapshot()
                    if opened["title"] == row["name"]:
                        handle(row["name"], opened["incoming"], initial_unread=True)
                        # 读完后回主界面，继续看下一个红点
                        _auto_return_to_list()
                elif FRIEND_POLL_SEC > 0 and time.time() - last_friend_check >= FRIEND_POLL_SEC:
                    last_friend_check = time.time()
                    scan_friend_requests()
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
    # 侧车扫描好友请求时插件可能还没连上；连上后补发一次
    for frame in list(pending_friend_frames):
        try:
            await ws.send(json.dumps(frame, ensure_ascii=False))
        except Exception:
            break
    if pending_message_frames:
        for frame in list(pending_message_frames):
            try:
                await ws.send(json.dumps(frame, ensure_ascii=False))
            except Exception:
                break
        pending_message_frames.clear()
    if pending_history_frames:
        for frame in list(pending_history_frames):
            try:
                await ws.send(json.dumps(frame, ensure_ascii=False))
            except Exception:
                break
        pending_history_frames.clear()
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
            if frame.get("type") == "scan_friends":
                rid = str(frame.get("requestId", ""))
                await asyncio.to_thread(scan_friend_requests)
                await ws.send(
                    json.dumps(
                        {"type": "ack", "requestId": rid, "ok": True},
                        ensure_ascii=False,
                    )
                )
                log("scan-friends", ok=True)
                continue
            if frame.get("type") == "friend_respond":
                rid = str(frame.get("requestId", ""))
                ok, reason, wxid = await asyncio.to_thread(
                    respond_friend,
                    str(frame.get("flag", "")),
                    frame.get("approve") is True,
                    str(frame.get("remark", "")),
                )
                await ws.send(
                    json.dumps(
                        {
                            "type": "ack",
                            "requestId": rid,
                            "ok": ok,
                            **({"reason": reason} if reason and reason != "ok" else {}),
                            **({"wxid": wxid} if wxid else {}),
                        },
                        ensure_ascii=False,
                    )
                )
                log("friend-respond", flag=frame.get("flag"), approve=frame.get("approve"), ok=ok, reason=reason, wxid=wxid)
                continue
            if frame.get("type") == "send_image":
                rid = str(frame.get("requestId", ""))
                ok, reason = await asyncio.to_thread(
                    send_image,
                    str(frame.get("receiver", "")),
                    str(frame.get("file", "")),
                )
                await ws.send(
                    json.dumps(
                        {"type": "ack", "requestId": rid, "ok": ok, **({"reason": reason} if reason else {})},
                        ensure_ascii=False,
                    )
                )
                log("send-image", receiver=frame.get("receiver"), ok=ok, reason=reason)
                continue
            if frame.get("type") != "send":
                continue
            rid = str(frame.get("requestId", ""))
            log("send-received", receiver=frame.get("receiver"), chars=len(str(frame.get("text", ""))))
            try:
                ok, reason = await asyncio.to_thread(
                    send_text, str(frame.get("receiver", "")), str(frame.get("text", ""))
                )
            except BaseException as exc:
                log("send-exception", error=repr(exc)[:240])
                ok, reason = False, "send_exception"
            await ws.send(
                json.dumps(
                    {"type": "ack", "requestId": rid, "ok": ok, **({"reason": reason} if reason else {})},
                    ensure_ascii=False,
                )
            )
            log("send", receiver=frame.get("receiver"), ok=ok, reason=reason)
    except BaseException as exc:
        log("ws-handler-error", error=repr(exc)[:300])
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
    if DB_RECEIVE:
        try:
            start_db_listener()
        except Exception as exc:
            log("db-listener-failed", error=str(exc)[:200])
            if not UI_MONITOR:
                log("db-listener-no-ui-fallback")
    if UI_MONITOR:
        threading.Thread(target=monitor, daemon=True, name="wx-monitor").start()
    log("mode", receive="db" if DB_RECEIVE else "ui", ui_monitor=UI_MONITOR)
    async with serve(handler, "127.0.0.1", PORT):
        log("ws-listening", port=PORT, auth=TOKEN != "")
        await asyncio.Future()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
