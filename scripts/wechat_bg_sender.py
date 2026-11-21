#!/usr/bin/env python3
"""微信 4.x 零焦点文本发送（独立实现）。

只做三件事：
  1. 物化微信 UIA 控件树（SPI_SETSCREENREADER + accessibility gate）
  2. 用 PostMessage 点会话行 / 输入框写 WM_CHAR / 点「发送」
  3. 读回输入框确认

不调用 SetForegroundWindow / SetFocus / SendInput / keybd_event。
"""
from __future__ import annotations

import atexit
import ctypes
import os
import time
from ctypes import wintypes
from typing import Any

from wechatauto import accessibility
from wechatauto.uia_driver import WeChatUIA

WM_SETFOCUS = 0x0007
WM_KILLFOCUS = 0x0008
WM_CHAR = 0x0102
WM_MOUSEMOVE = 0x0200
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
SPI_GETSCREENREADER = 0x0046
SPI_SETSCREENREADER = 0x0047
SPIF_UPDATEINIFILE = 0x01
SPIF_SENDCHANGE = 0x02
SW_SHOWNOACTIVATE = 4
CHAT_INPUT_AID = "chat_input_field"
SEND_BUTTON_NAME = "发送"

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.PostMessageW.restype = wintypes.BOOL
user32.ScreenToClient.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.POINT)]
user32.ScreenToClient.restype = wintypes.BOOL


def _dpi_aware() -> None:
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            user32.SetProcessDPIAware()
        except Exception:
            pass


_dpi_aware()


class _ScreenReader:
    on = False
    prev = 0

    @classmethod
    def enable(cls) -> None:
        if cls.on:
            return
        v = ctypes.c_uint(0)
        try:
            user32.SystemParametersInfoW(SPI_GETSCREENREADER, 0, ctypes.byref(v), 0)
        except Exception:
            v = ctypes.c_uint(0)
        cls.prev = int(v.value)
        try:
            user32.SystemParametersInfoW(
                SPI_SETSCREENREADER, 0, ctypes.c_void_p(1), SPIF_UPDATEINIFILE | SPIF_SENDCHANGE
            )
        except Exception:
            pass
        cls.on = True

    @classmethod
    def restore(cls) -> None:
        if not cls.on:
            return
        try:
            user32.SystemParametersInfoW(
                SPI_SETSCREENREADER,
                0,
                ctypes.c_void_p(cls.prev),
                SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
            )
        except Exception:
            pass
        cls.on = False


atexit.register(_ScreenReader.restore)


def find_hwnd() -> int:
    for title in ("微信", "Weixin", "WeChat"):
        try:
            h = user32.FindWindowW(None, title)
        except Exception:
            h = 0
        if h:
            return int(h)
    return 0


def _norm_name(text: str | None) -> str:
    head = str(text or "").split("\n", 1)[0].strip()
    for tail in ("长按鼠标", "语音输入", "按住说话", "按 Enter", "按回车"):
        if tail in head:
            head = head.split(tail, 1)[0].strip()
    return head


def _click(hwnd: int, sx: int, sy: int) -> None:
    pt = wintypes.POINT(int(sx), int(sy))
    if not user32.ScreenToClient(hwnd, ctypes.byref(pt)):
        raise OSError("ScreenToClient failed")
    lp = (pt.y << 16) | (pt.x & 0xFFFF)
    user32.PostMessageW(hwnd, WM_MOUSEMOVE, 0, lp)
    user32.PostMessageW(hwnd, WM_LBUTTONDOWN, 1, lp)
    time.sleep(0.06)
    user32.PostMessageW(hwnd, WM_LBUTTONUP, 0, lp)


def _children(ctrl: Any, depth: int = 0, limit: int = 30) -> list[Any]:
    out: list[Any] = []

    def walk(node: Any, d: int) -> None:
        if d > limit:
            return
        try:
            kids = node.GetChildren()
        except Exception:
            kids = []
        for kid in kids or []:
            out.append(kid)
            walk(kid, d + 1)

    walk(ctrl, depth)
    return out


def _find_input(nodes: list[Any]) -> Any | None:
    for c in nodes:
        try:
            if CHAT_INPUT_AID in str(getattr(c, "AutomationId", "") or ""):
                return c
        except Exception:
            pass
    return None


def _find_send(nodes: list[Any]) -> Any | None:
    for c in nodes:
        try:
            if (
                str(getattr(c, "Name", "") or "").strip() == SEND_BUTTON_NAME
                and "Button" in str(getattr(c, "ControlTypeName", "") or "")
            ):
                return c
        except Exception:
            pass
    return None


def _coinit() -> None:
    """worker 线程也要初始化 COM，否则 UIA 会报「尚未调用 CoInitialize」。"""
    try:
        ctypes.windll.ole32.CoInitializeEx(None, 0x2)  # COINIT_APARTMENTTHREADED
    except Exception:
        pass
    try:
        from uiautomation import InitializeUIAutomationInCurrentThread

        InitializeUIAutomationInCurrentThread()
    except Exception:
        pass


def _read(hwnd: int) -> dict[str, Any]:
    _coinit()
    info: dict[str, Any] = {"root": None, "nodes": [], "input": None, "chat": None,
                            "value": None, "send": None, "rows": []}
    try:
        u = WeChatUIA()
        root = u._find_main()
        if root is None:
            return info
        info["root"] = root
        nodes = _children(root)
        info["nodes"] = nodes
        edit = _find_input(nodes)
        info["input"] = edit
        if edit is not None:
            try:
                info["chat"] = _norm_name(getattr(edit, "Name", "") or "")
            except Exception:
                pass
            try:
                info["value"] = edit.GetValuePattern().Value
            except Exception:
                info["value"] = None
        info["send"] = _find_send(nodes)
        # 会话列表：aid 以 session_list 结尾的容器下取一层带名字的子节点
        for c in nodes:
            try:
                if "session_list" not in str(getattr(c, "AutomationId", "") or ""):
                    continue
                for row in _children(c, 0, 4):
                    name = _norm_name(getattr(row, "Name", "") or "")
                    if name:
                        info["rows"].append((name, row))
                break
            except Exception:
                continue
    except Exception:
        return info
    return info


def _ensure(hwnd: int) -> dict[str, Any]:
    _ScreenReader.enable()
    try:
        accessibility.wake([hwnd])
    except Exception:
        pass
    time.sleep(0.9)
    info = _read(hwnd)
    if len(info["nodes"]) >= 20:
        return info
    try:
        accessibility.wake([hwnd])
    except Exception:
        pass
    time.sleep(0.8)
    return _read(hwnd)


def _show_noactivate(hwnd: int) -> None:
    try:
        user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
        time.sleep(0.3)
    except Exception:
        pass


def _open_chat(hwnd: int, target: str) -> bool:
    info = _read(hwnd)
    if _norm_name(info.get("chat")) == _norm_name(target):
        return True
    rows = info.get("rows") or []
    for name, ctrl in rows:
        if _norm_name(name) != _norm_name(target):
            continue
        try:
            r = ctrl.BoundingRectangle
            if r and r.width() > 40 and r.height() > 10:
                _click(hwnd, (r.left + r.right) // 2, (r.top + r.bottom) // 2)
                time.sleep(0.6)
                return _norm_name(_read(hwnd).get("chat")) == _norm_name(target)
        except Exception:
            continue
    return _norm_name(_read(hwnd).get("chat")) == _norm_name(target)


def _encode_utf16(text: str) -> list[int]:
    data = text.encode("utf-16-le", "surrogatepass")
    return [int.from_bytes(data[i:i + 2], "little") for i in range(0, len(data), 2)]


def send(text: str, chat: str | None = None) -> tuple[bool, str]:
    text = str(text or "")
    if not text.strip():
        return False, "empty"
    hwnd = find_hwnd()
    if not hwnd:
        return False, "no_window"
    _show_noactivate(hwnd)
    info = _ensure(hwnd)
    if len(info["nodes"]) < 20 or info["input"] is None:
        return False, "tree_not_ready"
    if chat and _norm_name(info.get("chat")) != _norm_name(chat):
        # 4.2.0.53 上点会话行会激活微信；严格零焦点模式宁可回报失败，也不偷前台
        if os.environ.get("WECHAT_ZERO_FOCUS_ONLY", "0") == "1":
            return False, "chat_switch_needed"
    if chat and not _open_chat(hwnd, chat):
        return False, "chat_not_found"
    info = _read(hwnd)
    edit = info["input"]
    if edit is None:
        return False, "no_input_field"
    value = info.get("value")
    if value is not None and str(value).strip() != "":
        return False, "input_not_empty"

    text = " ".join(text.splitlines())
    units = _encode_utf16(text)
    try:
        user32.PostMessageW(hwnd, WM_SETFOCUS, 0, 0)
        time.sleep(0.08)
        for u in units:
            user32.PostMessageW(hwnd, WM_CHAR, u, 1)
            time.sleep(0.03)
    except Exception as e:
        try:
            user32.PostMessageW(hwnd, WM_KILLFOCUS, 0, 0)
        except Exception:
            pass
        return False, "error:" + type(e).__name__

    time.sleep(0.35)
    info = _read(hwnd)
    if info["input"] is None or str(info.get("value") or "").strip() != text.strip():
        try:
            user32.PostMessageW(hwnd, WM_KILLFOCUS, 0, 0)
        except Exception:
            pass
        return False, "content_mismatch"

    send_ctrl = info["send"]
    if send_ctrl is None:
        try:
            user32.PostMessageW(hwnd, WM_KILLFOCUS, 0, 0)
        except Exception:
            pass
        return False, "no_send_button"
    try:
        r = send_ctrl.BoundingRectangle
        _click(hwnd, (r.left + r.right) // 2, (r.top + r.bottom) // 2)
    except Exception as e:
        return False, "error:" + type(e).__name__
    time.sleep(0.6)
    try:
        after = _read(hwnd).get("value")
        if after is None or str(after).strip() == "":
            ok = True
        else:
            ok = False
    finally:
        try:
            user32.PostMessageW(hwnd, WM_KILLFOCUS, 0, 0)
        except Exception:
            pass
    return ok, "sent" if ok else "residue_left"
