"""Full-duplex Windows WASAPI audio bridge between NTQQ desktop calls and Solaris voice-sidecar (/ws/call)."""
from __future__ import annotations

import asyncio
import ctypes
import os
from pathlib import Path
import json
import logging
import queue
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Optional

import numpy as np
import soxr
import websockets

logging.getLogger("comtypes").setLevel(logging.WARNING)
logging.getLogger("uiautomation").setLevel(logging.WARNING)

def _self_qq() -> str:
    try:
        home = Path(os.environ.get("SOLARIS_HOME", Path.home() / "daughter"))
        value = json.loads((home / "private-identity.json").read_text("utf8"))["qqSelfId"]
        return value if isinstance(value, str) and value.isascii() and value.isdigit() and 5 <= len(value) <= 12 else ""
    except (OSError, ValueError, KeyError, TypeError):
        return ""


_SELF_QQ = _self_qq()
TARGET_IN_SR = 16_000
TTS_OUT_SR = 24_000

_PA_LOCK = threading.Lock()
_AUDIO_DEVICES_CACHE: Optional[dict[str, Any]] = None
_AUDIO_DEVICES_CACHE_TS = 0.0
_AUDIO_DEVICES_CACHE_TTL = 30.0
_PA_ACTIVE_BRIDGES = 0


def list_wasapi_audio_devices(force: bool = False) -> dict[str, Any]:
    """Enumerate Windows WASAPI playback devices (TTS -> QQ Mic) and loopback devices (QQ Speaker -> Solaris ASR).

    Serialized & cached because PortAudio (pyaudiowpatch) Pa_Initialize/Pa_Terminate
    is not thread-safe and can segfault (0xc0000005) if called concurrently from
    multiple FastAPI worker threads or while a bridge stream is open.
    """
    global _AUDIO_DEVICES_CACHE, _AUDIO_DEVICES_CACHE_TS
    with _PA_LOCK:
        now = time.monotonic()
        if (
            _AUDIO_DEVICES_CACHE is not None
            and (_PA_ACTIVE_BRIDGES > 0 or (not force and (now - _AUDIO_DEVICES_CACHE_TS) < _AUDIO_DEVICES_CACHE_TTL))
        ):
            return _AUDIO_DEVICES_CACHE

        import pyaudiowpatch as pyaudio

        p = pyaudio.PyAudio()
        outputs: list[dict[str, Any]] = []
        loopbacks: list[dict[str, Any]] = []
        try:
            wasapi_idx: Optional[int] = None
            for i in range(p.get_host_api_count()):
                info = p.get_host_api_info_by_index(i)
                if "WASAPI" in str(info.get("name", "")):
                    wasapi_idx = i
                    break

            for i in range(p.get_device_count()):
                d = p.get_device_info_by_index(i)
                if wasapi_idx is not None and d.get("hostApi") != wasapi_idx:
                    continue
                if d.get("maxOutputChannels", 0) > 0 and not d.get("isLoopbackDevice", False):
                    outputs.append({
                        "index": int(d["index"]),
                        "name": str(d["name"]),
                        "channels": int(d["maxOutputChannels"]),
                        "sampleRate": int(d["defaultSampleRate"]),
                    })

            for d in p.get_loopback_device_info_generator():
                loopbacks.append({
                    "index": int(d["index"]),
                    "name": str(d["name"]),
                    "channels": int(d["maxInputChannels"]),
                    "sampleRate": int(d["defaultSampleRate"]),
                })
        finally:
            p.terminate()

        def _pick_default_output() -> str:
            for kw in ("CABLE Input", "VB-Audio", "Virtual Cable"):
                for d in outputs:
                    if kw.lower() in d["name"].lower():
                        return d["name"]
            return outputs[0]["name"] if outputs else ""

        def _pick_default_loopback() -> str:
            for kw in ("Pico Streaming Speaker", "Steam Streaming Speakers", "CABLE-B Input", "CABLE Input"):
                for d in loopbacks:
                    if kw.lower() in d["name"].lower():
                        return d["name"]
            return loopbacks[0]["name"] if loopbacks else ""

        vb_installed = any("cable input" in d["name"].lower() for d in outputs)
        result = {
            "outputs": outputs,
            "loopbacks": loopbacks,
            "defaultOutput": _pick_default_output(),
            "defaultLoopback": _pick_default_loopback(),
            "vbCableInstalled": vb_installed,
        }
        _AUDIO_DEVICES_CACHE = result
        _AUDIO_DEVICES_CACHE_TS = now
        return result


def _find_wasapi_device(p: Any, name_hint: str, *, loopback: bool) -> dict[str, Any]:
    """Locate a WASAPI output or loopback device by exact or substring name match."""
    hint = (name_hint or "").strip().lower()
    if loopback:
        candidates = list(p.get_loopback_device_info_generator())
    else:
        wasapi_idx: Optional[int] = None
        for i in range(p.get_host_api_count()):
            if "WASAPI" in str(p.get_host_api_info_by_index(i).get("name", "")):
                wasapi_idx = i
                break
        candidates = []
        for i in range(p.get_device_count()):
            d = p.get_device_info_by_index(i)
            if wasapi_idx is not None and d.get("hostApi") != wasapi_idx:
                continue
            if d.get("maxOutputChannels", 0) > 0 and not d.get("isLoopbackDevice", False):
                candidates.append(d)

    if not candidates:
        raise RuntimeError(f"No WASAPI {'loopback' if loopback else 'output'} devices found")
    if hint:
        for d in candidates:
            if d["name"].strip().lower() == hint:
                return d
        for d in candidates:
            if hint in d["name"].strip().lower():
                return d
    return candidates[0]


# ---------------------------------------------------------------------------
# NTQQ Desktop UI Automation helpers (best-effort, never crashes the bridge)
# ---------------------------------------------------------------------------

def _iter_qq_call_windows():
    """Yield top-level windows belonging to QQ that look like an active or ringing audio/video call."""
    import uiautomation as auto

    root = auto.GetRootControl()
    for win in root.GetChildren():
        try:
            name = (win.Name or "").strip()
            cls = (win.ClassName or "").strip()
            if not name and not cls:
                continue
            # NTQQ (Electron/Chromium) call windows typically have "语音通话" / "视频通话" in title
            # or class Chrome_WidgetWin_1 with call controls.
            if any(k in name for k in ("语音通话", "视频通话", "QQ语音", "通话中")):
                yield win
        except Exception:
            continue


def _click_screen_xy(x: int, y: int, hwnd: int = 0, restore_cursor: bool = False) -> None:
    """Click an absolute screen coordinate via Win32 mouse_event."""
    import ctypes.wintypes as wt

    user32 = ctypes.windll.user32
    MOUSEEVENTF_LEFTDOWN = 0x0002
    MOUSEEVENTF_LEFTUP = 0x0004
    ix, iy = int(x), int(y)

    orig_pt = wt.POINT()
    has_orig = bool(restore_cursor and user32.GetCursorPos(ctypes.byref(orig_pt)))

    if hwnd:
        _force_foreground(hwnd)

    user32.SetCursorPos(ix, iy)
    time.sleep(0.025)
    user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    time.sleep(0.025)
    user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
    if has_orig:
        time.sleep(0.02)
        user32.SetCursorPos(orig_pt.x, orig_pt.y)


def _scan_call_window_buttons(hwnd: int) -> dict[str, Any]:
    """Detect green (Accept) and red (Reject/Hangup) circular buttons in an NTQQ call window via pixel scan."""
    res: dict[str, Any] = {"accept": None, "reject": None}
    if not hwnd:
        return res
    try:
        import ctypes.wintypes as wt
        from PIL import ImageGrab

        user32 = ctypes.windll.user32
        rect = wt.RECT()
        if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            return res
        w = rect.right - rect.left
        h = rect.bottom - rect.top
        if w < 120 or h < 120:
            return res
        # Scan bottom 50% of the call window where Accept (green) and Reject/Hangup (red) buttons live
        y_off = int(h * 0.50)
        img = ImageGrab.grab(bbox=(rect.left, rect.top + y_off, rect.right, rect.bottom))
        arr = np.asarray(img, dtype=np.int16)
        if arr.ndim != 3 or arr.shape[2] < 3:
            return res
        r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]

        green_mask = (g > 150) & ((g - r) > 38) & ((g - b) > 20)
        ys, xs = np.nonzero(green_mask)
        if xs.size >= 120:
            res["accept"] = (rect.left + int(np.mean(xs)), rect.top + y_off + int(np.mean(ys)))

        red_mask = (r > 175) & ((r - g) > 55) & ((r - b) > 50)
        rys, rxs = np.nonzero(red_mask)
        if rxs.size >= 120:
            res["reject"] = (rect.left + int(np.mean(rxs)), rect.top + y_off + int(np.mean(rys)))
    except Exception as exc:
        print(f"[QQ-Bridge] button pixel scan error: {exc}", flush=True)
    return res


def inspect_ntqq_call_state() -> dict[str, Any]:
    """Inspect NTQQ desktop windows via UIA + button color scan. Returns {'state': 'idle'|'ringing'|'in_call', 'window': str, 'caller': str}."""
    try:
        import uiautomation as auto

        with auto.UIAutomationInitializerInThread():
            for win in _iter_qq_call_windows():
                title = (win.Name or "").strip()
                hwnd = int(getattr(win, "NativeWindowHandle", 0) or 0)
                has_accept = False
                has_hangup = False
                caller_hint = ""
                try:
                    # Walk shallowly for Accept / Hangup buttons & caller label
                    for ctrl, _depth in auto.WalkControl(win, maxDepth=8):
                        cname = (ctrl.Name or "").strip()
                        if not cname:
                            continue
                        if any(k in cname for k in ("接听", "接受")):
                            has_accept = True
                        if any(k in cname for k in ("挂断", "结束通话", "取消")):
                            has_hangup = True
                        if (
                            not caller_hint
                            and ctrl.ControlTypeName in ("TextControl", "DocumentControl")
                            and 1 <= len(cname) <= 24
                            and not any(k in cname for k in ("语音通话", "视频通话", "邀请你", "正在呼叫", "等待对方", "接听", "拒绝", "挂断", "静音", "扬声器", "00:"))
                        ):
                            caller_hint = cname
                except Exception:
                    pass
                # Fallback to pixel scan when Electron accessibility tree is disabled
                if not has_accept and hwnd:
                    btns = _scan_call_window_buttons(hwnd)
                    if btns["accept"] is not None:
                        has_accept = True
                if has_accept:
                    return {"state": "ringing", "window": title, "caller": caller_hint}
                if has_hangup or "通话" in title:
                    return {"state": "in_call", "window": title, "caller": caller_hint}
    except Exception:
        pass
    return {"state": "idle", "window": "", "caller": ""}


def click_ntqq_button(keywords: tuple[str, ...]) -> bool:
    """Click a button matching one of `keywords` inside an NTQQ call window."""
    try:
        import uiautomation as auto

        with auto.UIAutomationInitializerInThread():
            for win in _iter_qq_call_windows():
                for ctrl, _depth in auto.WalkControl(win, maxDepth=10):
                    cname = (ctrl.Name or "").strip()
                    if cname and any(k in cname for k in keywords):
                        try:
                            ctrl.Click(simulateMove=False)
                            return True
                        except Exception:
                            try:
                                inv = ctrl.GetInvokePattern()
                                if inv:
                                    inv.Invoke()
                                    return True
                            except Exception:
                                pass
    except Exception:
        pass
    return False


def click_ntqq_hangup() -> bool:
    """End the active NTQQ voice call when Solaris chooses [挂断].

    Tries UIA named buttons first; if NTQQ renders the hangup button as an
    unlabeled Electron icon, falls back to WM_CLOSE on the call window (and
    confirms any '挂断/确定' prompt if NTQQ shows one).
    """
    if click_ntqq_button(("挂断", "结束通话", "取消")):
        return True
    try:
        import uiautomation as auto

        WM_CLOSE = 0x0010
        closed_any = False
        with auto.UIAutomationInitializerInThread():
            for win in _iter_qq_call_windows():
                # Log discovered child button names for diagnostics
                names = []
                try:
                    for ctrl, _depth in auto.WalkControl(win, maxDepth=10):
                        cname = (ctrl.Name or "").strip()
                        if cname and cname not in names:
                            names.append(cname)
                except Exception:
                    pass
                print(f"[QQ-Bridge] hangup UIA names in {win.Name!r}: {names[:15]}", flush=True)
                hwnd = int(getattr(win, "NativeWindowHandle", 0) or 0)
                if hwnd:
                    ctypes.windll.user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
                    closed_any = True
        if closed_any:
            time.sleep(0.35)
            # In case NTQQ shows a confirmation dialog ("确定结束通话？")
            click_ntqq_button(("确定", "挂断", "结束通话"))
            return True
    except Exception as exc:
        print(f"[QQ-Bridge] WM_CLOSE hangup error: {exc}", flush=True)
    return False


def click_ntqq_accept() -> bool:
    """Click the Accept button in NTQQ (only when Solaris chooses to answer)."""
    if click_ntqq_button(("接听", "接受")):
        return True
    try:
        import uiautomation as auto

        with auto.UIAutomationInitializerInThread():
            for win in _iter_qq_call_windows():
                hwnd = int(getattr(win, "NativeWindowHandle", 0) or 0)
                if not hwnd:
                    continue
                ctypes.windll.user32.ShowWindow(hwnd, 9)
                ctypes.windll.user32.SetForegroundWindow(hwnd)
                time.sleep(0.15)
                btns = _scan_call_window_buttons(hwnd)
                if btns["accept"] is not None:
                    gx, gy = btns["accept"]
                    print(f"[QQ-Bridge] clicking green Accept button at ({gx}, {gy})", flush=True)
                    _click_screen_xy(gx, gy, hwnd=hwnd)
                    return True
    except Exception as exc:
        print(f"[QQ-Bridge] accept pixel click error: {exc}", flush=True)
    return False


def click_ntqq_reject() -> bool:
    """Click the Reject/Hangup button in NTQQ (only when Solaris chooses to reject)."""
    if click_ntqq_button(("拒绝", "拒接", "忽略", "挂断")):
        return True
    try:
        import uiautomation as auto

        with auto.UIAutomationInitializerInThread():
            for win in _iter_qq_call_windows():
                hwnd = int(getattr(win, "NativeWindowHandle", 0) or 0)
                if not hwnd:
                    continue
                ctypes.windll.user32.ShowWindow(hwnd, 9)
                ctypes.windll.user32.SetForegroundWindow(hwnd)
                time.sleep(0.15)
                btns = _scan_call_window_buttons(hwnd)
                if btns["reject"] is not None:
                    rx, ry = btns["reject"]
                    print(f"[QQ-Bridge] clicking red Reject button at ({rx}, {ry})", flush=True)
                    _click_screen_xy(rx, ry, hwnd=hwnd)
                    return True
    except Exception as exc:
        print(f"[QQ-Bridge] reject pixel click error: {exc}", flush=True)
    return click_ntqq_hangup()


def _force_foreground(hwnd: int) -> None:
    """Bring an already-visible (or minimized) QQ window to the foreground cleanly."""
    import ctypes.wintypes as wt

    user32 = ctypes.windll.user32
    try:
        user32.SetWindowPos.argtypes = [
            wt.HWND, wt.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT,
        ]
        user32.SetWindowPos.restype = wt.BOOL
        user32.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
        user32.SetForegroundWindow.argtypes = [wt.HWND]
        user32.BringWindowToTop.argtypes = [wt.HWND]
        user32.IsIconic.argtypes = [wt.HWND]
        user32.GetForegroundWindow.restype = wt.HWND

        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
        if user32.GetForegroundWindow() == hwnd:
            return
        HWND_TOPMOST = wt.HWND(-1)
        HWND_NOTOPMOST = wt.HWND(-2)
        SWP_NOMOVE = 0x0002
        SWP_NOSIZE = 0x0001
        SWP_SHOWWINDOW = 0x0040
        user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        user32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        user32.SetForegroundWindow(hwnd)
        user32.BringWindowToTop(hwnd)
    except Exception as exc:
        print(f"[QQ-Bridge] _force_foreground error: {exc}", flush=True)


def _find_hidden_ntqq_hwnd() -> int:
    """Find the NTQQ main Chrome_WidgetWin_1 HWND even when minimized/hidden in the system tray."""
    import ctypes.wintypes as wt

    user32 = ctypes.windll.user32
    user32.FindWindowExW.argtypes = [wt.HWND, wt.HWND, wt.LPCWSTR, wt.LPCWSTR]
    user32.FindWindowExW.restype = wt.HWND
    user32.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
    user32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]

    best_hwnd = 0
    best_area = -1
    hwnd = 0
    while True:
        hwnd = user32.FindWindowExW(None, hwnd, "Chrome_WidgetWin_1", None)
        if not hwnd:
            break
        buf = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(hwnd, buf, 256)
        if buf.value.strip() != "QQ":
            continue
        r = wt.RECT()
        area = 0
        if user32.GetWindowRect(hwnd, ctypes.byref(r)):
            area = max(0, r.right - r.left) * max(0, r.bottom - r.top)
        if area > best_area:
            best_area = area
            best_hwnd = int(hwnd)
    return best_hwnd


def _click_tray_ctrl(ctrl: Any, double: bool = False) -> None:
    """Invoke/click a Windows 11 tray icon. Prefers UIA InvokePattern (DPI-independent on Win11 XAML)."""
    if not double:
        try:
            inv = ctrl.GetInvokePattern()
            if inv is not None:
                inv.Invoke()
                return
        except Exception:
            pass
    br = getattr(ctrl, "BoundingRectangle", None)
    if br is not None and (br.right - br.left) > 2 and (br.bottom - br.top) > 2:
        cx = (br.left + br.right) // 2
        cy = (br.top + br.bottom) // 2
        _click_screen_xy(cx, cy)
        if double:
            time.sleep(0.08)
            _click_screen_xy(cx, cy)
        return
    if double:
        ctrl.DoubleClick(simulateMove=False)
    else:
        ctrl.Click(simulateMove=False)


def _click_ntqq_tray_icon(auto: Any, double: bool = False) -> bool:
    """Locate and click the QQ icon in the Windows system tray notification area (NEVER pinned taskbar shortcuts)."""
    def _is_qq_tray_button(ctrl: Any, min_x: int) -> bool:
        try:
            name = (ctrl.Name or "").strip()
            ctype = ctrl.ControlTypeName
            if ctype not in ("ButtonControl", "MenuItemControl"):
                return False
            if not name or "已固定" in name or "固定" in name or "pinned" in name.lower():
                return False
            if not (name == "QQ" or name.startswith("QQ:") or name.startswith("QQ ") or name.startswith("QQ-") or (_SELF_QQ and _SELF_QQ in name)):
                return False
            # Reject pinned/running taskbar app buttons on the left/center of the taskbar
            br = ctrl.BoundingRectangle
            if br is not None and min_x > 0 and br.left < min_x:
                return False
            return True
        except Exception:
            return False

    try:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
        screen_w = int(ctypes.windll.user32.GetSystemMetrics(0) or 1920)
        min_tray_x = int(screen_w * 0.65)
        root = auto.GetRootControl()
        tray = root.PaneControl(searchDepth=1, ClassName="Shell_TrayWnd")
        if not tray.Exists(0.5, 0.1):
            return False

        # Note: on Windows 11, notification icons live in XAML islands inside Shell_TrayWnd.
        # Walk with a tight depth (maxDepth=6) and time budget (3.0s) so UIA never hangs on widgets.
        chevron = None
        walk_deadline = time.monotonic() + 3.0
        for ctrl, _depth in auto.WalkControl(tray, maxDepth=6):
            if time.monotonic() > walk_deadline:
                break
            try:
                if _is_qq_tray_button(ctrl, min_tray_x):
                    name = (ctrl.Name or "").strip()
                    _click_tray_ctrl(ctrl, double=double)
                    print(f"[QQ-Bridge] clicked notification tray icon {name!r} double={double}", flush=True)
                    return True
                if chevron is None and ctrl.ControlTypeName == "ButtonControl":
                    cname = (ctrl.Name or "").strip()
                    if "隐藏的图标" in cname or "Hidden Icons" in cname or "通知 V 形" in cname:
                        chevron = ctrl
            except Exception:
                continue

        # If QQ is folded inside the "^" hidden tray overflow popup, open it and click QQ there
        if chevron is not None:
            _click_tray_ctrl(chevron, double=False)
            time.sleep(0.45)
            for cls_name in ("TopLevelWindowForOverflowXamlIsland", "NotifyIconOverflowWindow"):
                ov = root.WindowControl(searchDepth=1, ClassName=cls_name)
                if not ov.Exists(0.25, 0.05):
                    ov = root.PaneControl(searchDepth=1, ClassName=cls_name)
                if ov.Exists(0.25, 0.05):
                    ov_deadline = time.monotonic() + 2.5
                    for ctrl, _depth in auto.WalkControl(ov, maxDepth=6):
                        if time.monotonic() > ov_deadline:
                            break
                        if _is_qq_tray_button(ctrl, 0):
                            name = (ctrl.Name or "").strip()
                            _click_tray_ctrl(ctrl, double=double)
                            print(f"[QQ-Bridge] clicked overflow tray icon {name!r} double={double}", flush=True)
                            return True
                    # Click chevron again to close overflow popup (never send Esc/modifier keys)
                    _click_tray_ctrl(chevron, double=False)
                    break
    except Exception as exc:
        print(f"[QQ-Bridge] tray icon lookup failed: {exc}", flush=True)
    return False


def _find_or_restore_ntqq_main(auto: Any) -> tuple[Any, int]:
    """Return (uia_control, hwnd) for NTQQ main window, restoring from system tray if hidden."""
    import ctypes.wintypes as wt

    user32 = ctypes.windll.user32
    user32.FindWindowExW.argtypes = [wt.HWND, wt.HWND, wt.LPCWSTR, wt.LPCWSTR]
    user32.FindWindowExW.restype = wt.HWND
    user32.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
    user32.IsWindowVisible.argtypes = [wt.HWND]
    user32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]

    def _scan_visible() -> tuple[Any, int]:
        # Fast Win32 scan (<1ms) instead of slow UIA root.GetChildren()
        hwnd = 0
        while True:
            hwnd = user32.FindWindowExW(None, hwnd, "Chrome_WidgetWin_1", None)
            if not hwnd:
                break
            if not user32.IsWindowVisible(hwnd):
                continue
            buf = ctypes.create_unicode_buffer(256)
            user32.GetWindowTextW(hwnd, buf, 256)
            if buf.value.strip() == "QQ":
                r = wt.RECT()
                is_min = bool(user32.IsIconic(hwnd))
                if is_min or (user32.GetWindowRect(hwnd, ctypes.byref(r)) and (r.right - r.left) >= 400 and (r.bottom - r.top) >= 300):
                    try:
                        return auto.ControlFromHandle(hwnd), int(hwnd)
                    except Exception:
                        return None, int(hwnd)
        return None, 0

    main_win, hwnd = _scan_visible()
    if hwnd:
        _force_foreground(hwnd)
        return main_win, hwnd

    # 1) Hidden in tray: invoke/click QQ's notification-area tray icon (try Invoke/single-click, then double-click)
    #    so Electron's own show/restore handler runs cleanly. Never send global modifier hotkeys or SW_SHOW.
    for dbl in (False, True):
        if _click_ntqq_tray_icon(auto, double=dbl):
            for _ in range(10):
                time.sleep(0.2)
                main_win, hwnd = _scan_visible()
                if hwnd:
                    _force_foreground(hwnd)
                    return main_win, hwnd

    return None, 0


def dial_ntqq_contact(target: str, dry_run: bool = False) -> dict[str, Any]:
    """Initiate an NTQQ voice call to `target` (QQ number or nickname) via UI Automation."""
    query = (target or "").strip()
    if not query:
        return {"ok": False, "error": "target required"}
    try:
        import subprocess
        import uiautomation as auto

        with auto.UIAutomationInitializerInThread():
            main_win, hwnd = _find_or_restore_ntqq_main(auto)
            if main_win is None or not hwnd:
                return {"ok": False, "error": "未找到桌面 QQ 主窗口（请确认桌面 QQ 已登录运行）"}

            try:
                main_win.SetFocus()
            except Exception:
                pass
            time.sleep(0.35)

            import ctypes.wintypes as wt
            from PIL import ImageGrab

            user32 = ctypes.windll.user32
            try:
                user32.SetProcessDPIAware()
            except Exception:
                pass
            rect = wt.RECT()
            if not hwnd or not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                return {"ok": False, "outcome": "failed", "error": "无法获取桌面 QQ 窗口坐标"}
            win_w = rect.right - rect.left
            win_h = rect.bottom - rect.top
            if win_w < 400 or win_h < 300:
                return {"ok": False, "outcome": "failed", "error": f"桌面 QQ 窗口尺寸异常 ({win_w}x{win_h})"}

            # 1+2+3) Search target, open first result, click 📞 icon, and confirm call window.
            # Retry once automatically if accidental mouse/focus interference interrupts a step.
            call_hwnd = 0
            last_step_error = "点击语音通话图标后未弹出通话窗口"
            for attempt in range(2):
                if attempt > 0:
                    print(f"[QQ-Bridge] dial attempt 1 interrupted ({last_step_error}), retrying...", flush=True)
                    _force_foreground(hwnd)
                    auto.SendKeys("{Esc}", waitTime=0.15)
                    time.sleep(0.25)
                    if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                        return {"ok": False, "outcome": "failed", "error": "无法获取桌面 QQ 窗口坐标"}
                    win_w = rect.right - rect.left
                    win_h = rect.bottom - rect.top

                # 1) Switch to the target conversation first via the left-top "Q 搜索" box.
                #    Re-read window rect AFTER restoring/raising from tray so coordinates are exact.
                _force_foreground(hwnd)
                time.sleep(0.25)
                if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                    return {"ok": False, "outcome": "failed", "error": "无法获取桌面 QQ 窗口坐标"}
                win_w = rect.right - rect.left
                win_h = rect.bottom - rect.top
                if win_w < 400 or win_h < 300:
                    last_step_error = f"桌面 QQ 窗口尺寸异常 ({win_w}x{win_h})"
                    continue

                list_bbox = (
                    rect.left + int(win_w * 0.06),
                    rect.top + int(win_h * 0.14),
                    rect.left + int(win_w * 0.30),
                    rect.top + int(win_h * 0.36),
                )
                before_search = np.asarray(ImageGrab.grab(bbox=list_bbox).convert("L"), dtype=np.float32)

                search_x = rect.left + int(win_w * 0.16)
                search_y = rect.top + int(win_h * 0.095)
                # Verify QQ is actually on top at (search_x, search_y)
                user32.WindowFromPoint.argtypes = [wt.POINT]
                user32.WindowFromPoint.restype = wt.HWND
                user32.GetAncestor.argtypes = [wt.HWND, wt.UINT]
                user32.GetAncestor.restype = wt.HWND
                hit_hwnd = user32.WindowFromPoint(wt.POINT(search_x, search_y))
                hit_root = user32.GetAncestor(hit_hwnd, 2) if hit_hwnd else 0  # GA_ROOT = 2
                _click_screen_xy(search_x, search_y, hwnd=hwnd, restore_cursor=False)
                time.sleep(0.25)
                auto.SetClipboardText(query)
                time.sleep(0.06)
                auto.SendKeys("{Ctrl}a{Ctrl}v", waitTime=0.85)

                after_search = np.asarray(ImageGrab.grab(bbox=list_bbox).convert("L"), dtype=np.float32)
                search_diff = float(np.mean(np.abs(after_search - before_search) > 15.0))
                print(
                    f"[QQ-Bridge] dial search target={query!r} attempt={attempt+1} rect=({rect.left},{rect.top},{win_w}x{win_h}) click=({search_x},{search_y}) hit_qq={int(hit_root)==int(hwnd)} dropdown_diff={search_diff:.3f}",
                    flush=True,
                )
                if search_diff < 0.04:
                    try:
                        from pathlib import Path
                        from PIL import ImageDraw

                        dbg = ImageGrab.grab(bbox=(rect.left, rect.top, rect.right, rect.bottom))
                        draw = ImageDraw.Draw(dbg)
                        rx, ry = search_x - rect.left, search_y - rect.top
                        draw.ellipse((rx - 10, ry - 10, rx + 10, ry + 10), outline="red", width=3)
                        dbg_path = Path(__file__).resolve().parent / ".runtime" / "dial_debug.png"
                        dbg.save(dbg_path)
                    except Exception:
                        pass
                    last_step_error = "搜索框未展开结果，已取消拨号以避免误拨"
                    continue

                # Click directly on the first matched contact row in NTQQ's search dropdown
                # (below the "联系人" section header at ~14%-17.5%, first row is ~18%-24.5% of window height)
                first_row_x = rect.left + int(win_w * 0.16)
                first_row_y = rect.top + int(win_h * 0.21)
                print(f"[QQ-Bridge] clicking first search result at ({first_row_x}, {first_row_y})", flush=True)
                _click_screen_xy(first_row_x, first_row_y, hwnd=hwnd)
                time.sleep(0.60)

                # 2) Find and click "语音通话" phone icon in the chat header right toolbar
                _force_foreground(hwnd)
                clicked_phone = False
                for ctrl, _depth in auto.WalkControl(main_win, maxDepth=12):
                    try:
                        cname = (ctrl.Name or "").strip()
                        if cname == "语音通话" or (cname and "语音通话" in cname and ctrl.ControlTypeName in ("ButtonControl", "CustomControl", "TextControl", "ImageControl")):
                            try:
                                ctrl.Click(simulateMove=False)
                            except Exception:
                                inv = ctrl.GetInvokePattern()
                                if inv:
                                    inv.Invoke()
                            clicked_phone = True
                            break
                    except Exception:
                        continue

                if not clicked_phone:
                    # NTQQ 9.9.37 private chat header has 6 right-aligned icons in the right ~28% strip,
                    # y = 6.0%..13.0% of window height:
                    #   [📞 语音通话] [📹 视频通话] [🖥 屏幕共享] [💻▾ 远程协助] [⊕ 发起群聊] [... 更多]
                    x1 = rect.right - int(win_w * 0.28)
                    x2 = rect.right - int(win_w * 0.015)
                    y1 = rect.top + int(win_h * 0.060)
                    y2 = rect.top + int(win_h * 0.130)
                    img = ImageGrab.grab(bbox=(x1, y1, x2, y2)).convert("L")
                    arr = np.asarray(img, dtype=np.float32)
                    bg = float(np.median(arr))
                    fg = np.abs(arr - bg) > 24.0
                    col_counts = fg.sum(axis=0)
                    clusters: list[tuple[int, int]] = []
                    in_c = False
                    start_c = 0
                    min_w = max(4, int(win_w * 0.005))
                    for idx, val in enumerate(col_counts):
                        if val >= 2 and not in_c:
                            in_c = True
                            start_c = idx
                        elif val < 2 and in_c:
                            in_c = False
                            if idx - start_c >= min_w:
                                clusters.append((start_c, idx - 1))
                    if in_c and len(col_counts) - start_c >= min_w:
                        clusters.append((start_c, len(col_counts) - 1))

                    merged: list[tuple[int, int]] = []
                    gap_px = max(6, int(win_w * 0.010))
                    for s_i, e_i in clusters:
                        if merged and (s_i - merged[-1][1]) <= gap_px:
                            merged[-1] = (merged[-1][0], e_i)
                        else:
                            merged.append((s_i, e_i))

                    if len(merged) >= 5:
                        # Leftmost icon in the right-aligned 6-icon cluster is 📞 语音通话
                        phone_s, phone_e = merged[0]
                        click_x = x1 + (phone_s + phone_e) // 2
                    else:
                        click_x = rect.right - int(win_w * 0.236)
                    click_y = rect.top + int(win_h * 0.095)
                    print(
                        f"[QQ-Bridge] dial header clusters={len(merged)} win={win_w}x{win_h} clicking ({click_x}, {click_y}) dry_run={dry_run}",
                        flush=True,
                    )
                    if dry_run:
                        return {
                            "ok": True,
                            "outcome": "dry_run",
                            "rect": [rect.left, rect.top, win_w, win_h],
                            "searchDiff": round(search_diff, 3),
                            "clusters": len(merged),
                            "phoneClick": [click_x, click_y],
                        }
                    _click_screen_xy(click_x, click_y, hwnd=hwnd)

                # 3) Confirm the '语音通话' window actually opened (never falsely report success!)
                for _ in range(14):
                    time.sleep(0.2)
                    for w in _iter_qq_call_windows():
                        call_hwnd = int(getattr(w, "NativeWindowHandle", 0) or 0)
                        if call_hwnd:
                            break
                    if call_hwnd:
                        break
                if call_hwnd:
                    break
                last_step_error = "点击语音通话图标后未弹出通话窗口"

            if not call_hwnd:
                return {"ok": False, "outcome": "failed", "error": last_step_error}

            # 4) Wait for call outcome: connected vs rejected vs no_answer (up to 32s)
            time.sleep(0.45)
            baseline: Optional[np.ndarray] = None
            try:
                cr = wt.RECT()
                if user32.GetWindowRect(call_hwnd, ctypes.byref(cr)):
                    cw, ch = cr.right - cr.left, cr.bottom - cr.top
                    if cw > 100 and ch > 100:
                        baseline = np.asarray(
                            ImageGrab.grab(bbox=(cr.left, cr.top + int(ch * 0.30), cr.right, cr.top + int(ch * 0.65))).convert("L"),
                            dtype=np.float32,
                        )
            except Exception:
                baseline = None

            t_start = time.monotonic()
            while time.monotonic() - t_start < 32.0:
                time.sleep(0.20)
                if not user32.IsWindow(call_hwnd) or not user32.IsWindowVisible(call_hwnd):
                    elapsed = time.monotonic() - t_start
                    if elapsed < 20.0:
                        return {"ok": False, "outcome": "rejected", "error": "对方拒接或挂断了语音通话"}
                    return {"ok": False, "outcome": "no_answer", "error": "对方未接听"}
                if baseline is not None and (time.monotonic() - t_start) >= 0.6:
                    try:
                        cr = wt.RECT()
                        if user32.GetWindowRect(call_hwnd, ctypes.byref(cr)):
                            cw, ch = cr.right - cr.left, cr.bottom - cr.top
                            cur = np.asarray(
                                ImageGrab.grab(bbox=(cr.left, cr.top + int(ch * 0.30), cr.right, cr.top + int(ch * 0.65))).convert("L"),
                                dtype=np.float32,
                            )
                            if cur.shape == baseline.shape:
                                changed_ratio = float(np.mean(np.abs(cur - baseline) > 20.0))
                                if changed_ratio > 0.035:
                                    print(f"[QQ-Bridge] outgoing call connected (ui_diff={changed_ratio:.3f})", flush=True)
                                    return {"ok": True, "outcome": "connected", "target": query}
                    except Exception:
                        pass

            # Timeout: no answer -> cancel outgoing call cleanly
            click_ntqq_hangup()
            return {"ok": False, "outcome": "no_answer", "error": "对方长时间未接听，已取消呼叫"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)[:180]}


# ---------------------------------------------------------------------------
# Full-duplex QQ Audio Bridge
# ---------------------------------------------------------------------------

@dataclass
class QQBridgeConfig:
    loopback_device: str = ""
    output_device: str = ""
    auto_bridge: bool = False
    auto_hangup_ui: bool = True
    ws_url: str = "ws://127.0.0.1:7790/ws/call"


class QQCallBridge:
    """Manages bidirectional WASAPI audio streaming between NTQQ and /ws/call."""

    def __init__(self, ws_url: str = "ws://127.0.0.1:7790/ws/call") -> None:
        devs = list_wasapi_audio_devices()
        self.config = QQBridgeConfig(
            loopback_device=devs["defaultLoopback"],
            output_device=devs["defaultOutput"],
            auto_bridge=True,
            auto_hangup_ui=True,
            ws_url=ws_url,
        )
        self._lock = threading.Lock()
        self._running = False
        self._stop_ev = threading.Event()
        self._runner_thread: Optional[threading.Thread] = None
        self._watcher_thread: Optional[threading.Thread] = None
        self._watcher_stop = threading.Event()
        self._suppress_auto_until: float = 0.0
        self._last_ring_notified_at: float = 0.0
        self.on_incoming_call: Optional[Any] = None

        self._status: str = "idle"  # idle | connecting | active | error
        self._error: str = ""
        self._started_at: float = 0.0
        self._inbound_rms: float = 0.0
        self._outbound_rms: float = 0.0
        self._ntqq_state: str = "idle"
        self._ntqq_window: str = ""
        self._active_loopback_name: str = ""
        self._active_output_name: str = ""
        self._last_started_by_watcher: bool = False
        self._call_direction: str = "inbound"
        self._call_peer: str = "对方"

    def start_watcher(self) -> None:
        if self._watcher_thread is not None and self._watcher_thread.is_alive():
            return
        self._watcher_stop.clear()
        self._watcher_thread = threading.Thread(target=self._watch_ntqq_loop, name="qq-uia-watcher", daemon=True)
        self._watcher_thread.start()

    def stop_watcher(self) -> None:
        self._watcher_stop.set()

    def _watch_ntqq_loop(self) -> None:
        prev_state = "idle"
        while not self._watcher_stop.is_set():
            try:
                info = inspect_ntqq_call_state()
                st = info["state"]
                self._ntqq_state = st
                self._ntqq_window = info["window"]
                if st == "ringing" and prev_state != "ringing":
                    now_m = time.monotonic()
                    if now_m - self._last_ring_notified_at >= 20.0:
                        self._last_ring_notified_at = now_m
                        caller = info.get("caller") or "对方"
                        self._call_direction = "inbound"
                        self._call_peer = caller
                        print(f"[QQ-Bridge] NTQQ incoming call ringing from {caller!r} ({self._ntqq_window!r})", flush=True)
                        cb = self.on_incoming_call
                        if callable(cb):
                            threading.Thread(
                                target=cb,
                                args=(caller, self._ntqq_window),
                                name="qq-incoming-notify",
                                daemon=True,
                            ).start()
                if self.config.auto_bridge:
                    if st == "in_call" and not self._running and time.monotonic() >= self._suppress_auto_until:
                        print(f"[QQ-Bridge] NTQQ call detected ({self._ntqq_window!r}), auto-starting bridge", flush=True)
                        self._last_started_by_watcher = True
                        if prev_state != "ringing":
                            self._call_direction = "inbound"
                            self._call_peer = info.get("caller") or "对方"
                        try:
                            self.start()
                        except Exception as exc:
                            print(f"[QQ-Bridge] auto-start failed: {exc}", flush=True)
                    elif prev_state == "in_call" and st == "idle" and self._running and self._last_started_by_watcher:
                        print("[QQ-Bridge] NTQQ call window closed, auto-stopping bridge", flush=True)
                        self.stop()
                prev_state = st
            except Exception:
                pass
            self._watcher_stop.wait(1.5)

    def update_config(
        self,
        *,
        loopback_device: Optional[str] = None,
        output_device: Optional[str] = None,
        auto_bridge: Optional[bool] = None,
        auto_hangup_ui: Optional[bool] = None,
    ) -> dict[str, Any]:
        with self._lock:
            if loopback_device is not None:
                self.config.loopback_device = loopback_device.strip()
            if output_device is not None:
                self.config.output_device = output_device.strip()
            if auto_bridge is not None:
                self.config.auto_bridge = bool(auto_bridge)
            if auto_hangup_ui is not None:
                self.config.auto_hangup_ui = bool(auto_hangup_ui)
        return self.get_status()

    def get_status(self) -> dict[str, Any]:
        return {
            "running": self._running,
            "status": self._status,
            "error": self._error,
            "durationSec": round(time.monotonic() - self._started_at, 1) if (self._running and self._started_at > 0) else 0.0,
            "inboundRms": round(self._inbound_rms, 4),
            "outboundRms": round(self._outbound_rms, 4),
            "ntqqState": self._ntqq_state,
            "ntqqWindow": self._ntqq_window,
            "activeLoopback": self._active_loopback_name,
            "activeOutput": self._active_output_name,
            "config": {
                "loopbackDevice": self.config.loopback_device,
                "outputDevice": self.config.output_device,
                "autoBridge": self.config.auto_bridge,
                "autoHangupUi": self.config.auto_hangup_ui,
            },
        }

    def dial(self, target: str) -> dict[str, Any]:
        """Dial a contact while suppressing premature auto-bridge during outgoing ringing."""
        self._suppress_auto_until = time.monotonic() + 45.0
        self._call_direction = "outbound"
        self._call_peer = (target or "").strip() or "对方"
        try:
            res = dial_ntqq_contact(target)
        finally:
            self._suppress_auto_until = 0.0
        if res.get("ok") and res.get("outcome") == "connected":
            self._last_started_by_watcher = True
            self.start()
        return res

    def start(self, loopback_device: Optional[str] = None, output_device: Optional[str] = None) -> dict[str, Any]:
        with self._lock:
            if loopback_device is not None:
                self.config.loopback_device = loopback_device.strip()
            if output_device is not None:
                self.config.output_device = output_device.strip()
            if self._running:
                return self.get_status()
            self._running = True
            self._status = "connecting"
            self._error = ""
            self._started_at = time.monotonic()
            self._stop_ev.clear()
            self._runner_thread = threading.Thread(target=self._run_thread, name="qq-audio-bridge", daemon=True)
            self._runner_thread.start()
        return self.get_status()

    def stop(self) -> dict[str, Any]:
        with self._lock:
            self._stop_ev.set()
            t = self._runner_thread
        if t is not None and t.is_alive() and t is not threading.current_thread():
            t.join(timeout=4.0)
        with self._lock:
            self._running = False
            self._status = "idle"
            self._inbound_rms = 0.0
            self._outbound_rms = 0.0
            self._last_started_by_watcher = False
        return self.get_status()

    def _run_thread(self) -> None:
        try:
            asyncio.run(self._bridge_async())
        except Exception as exc:
            self._error = str(exc)[:200]
            self._status = "error"
            print(f"[QQ-Bridge] fatal error: {exc}", flush=True)
        finally:
            self._running = False
            if self._status != "error":
                self._status = "idle"
            self._inbound_rms = 0.0
            self._outbound_rms = 0.0

    async def _bridge_async(self) -> None:
        global _PA_ACTIVE_BRIDGES
        import pyaudiowpatch as pyaudio

        with _PA_LOCK:
            _PA_ACTIVE_BRIDGES += 1
            p = pyaudio.PyAudio()
        in_stream = None
        out_stream = None
        out_queue: queue.Queue[Optional[bytes]] = queue.Queue(maxsize=256)
        in_queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=128)
        loop = asyncio.get_running_loop()

        try:
            lb_dev = _find_wasapi_device(p, self.config.loopback_device, loopback=True)
            out_dev = _find_wasapi_device(p, self.config.output_device, loopback=False)
            self._active_loopback_name = str(lb_dev["name"])
            self._active_output_name = str(out_dev["name"])

            in_sr = int(lb_dev["defaultSampleRate"])
            in_ch = max(1, int(lb_dev["maxInputChannels"]))
            out_sr = int(out_dev["defaultSampleRate"])
            out_ch = max(1, min(2, int(out_dev["maxOutputChannels"])))

            print(
                f"[QQ-Bridge] opening loopback={self._active_loopback_name!r} ({in_sr}Hz/{in_ch}ch) "
                f"output={self._active_output_name!r} ({out_sr}Hz/{out_ch}ch)",
                flush=True,
            )

            # Frame size ~32ms at device sample rate
            in_frames = max(256, int(round(in_sr * 0.032)))
            in_resampler = soxr.ResampleStream(in_sr, TARGET_IN_SR, 1, dtype="float32") if in_sr != TARGET_IN_SR else None
            out_resampler = soxr.ResampleStream(TTS_OUT_SR, out_sr, 1, dtype="float32") if out_sr != TTS_OUT_SR else None

            def _in_callback(in_data, frame_count, time_info, status_flags):
                if self._stop_ev.is_set():
                    return (None, pyaudio.paComplete)
                try:
                    raw = np.frombuffer(in_data, dtype=np.int16).astype(np.float32) / 32768.0
                    if in_ch > 1:
                        raw = raw.reshape(-1, in_ch).mean(axis=1)
                    if in_resampler is not None:
                        mono_16k = in_resampler.resample_chunk(raw)
                    else:
                        mono_16k = raw
                    if mono_16k.size == 0:
                        return (None, pyaudio.paContinue)
                    self._inbound_rms = float(np.sqrt(np.mean(np.square(mono_16k, dtype=np.float32))))
                    pcm16 = (np.clip(mono_16k, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()
                    loop.call_soon_threadsafe(_put_drop_oldest, in_queue, pcm16)
                except Exception:
                    pass
                return (None, pyaudio.paContinue)

            in_stream = p.open(
                format=pyaudio.paInt16,
                channels=in_ch,
                rate=in_sr,
                input=True,
                input_device_index=int(lb_dev["index"]),
                frames_per_buffer=in_frames,
                stream_callback=_in_callback,
            )

            out_stream = p.open(
                format=pyaudio.paInt16,
                channels=out_ch,
                rate=out_sr,
                output=True,
                output_device_index=int(out_dev["index"]),
                frames_per_buffer=max(256, int(round(out_sr * 0.04))),
            )

            def _playback_worker() -> None:
                # Accumulate a ~140ms pre-buffer at the start of each utterance to absorb
                # Vulkan TTS ramp-up jitter while keeping first-audio latency tight.
                PREBUF_BYTES = int(TTS_OUT_SR * 2 * 0.14)
                in_utterance = False
                pending_buf = bytearray()

                def _write_pcm24k(raw_bytes: bytes) -> None:
                    if not raw_bytes:
                        return
                    mono_24k = np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32) / 32768.0
                    if mono_24k.size == 0:
                        return
                    self._outbound_rms = float(np.sqrt(np.mean(np.square(mono_24k, dtype=np.float32))))
                    if out_resampler is not None:
                        resampled = out_resampler.resample_chunk(mono_24k)
                    else:
                        resampled = mono_24k
                    if resampled.size == 0:
                        return
                    if out_ch > 1:
                        interleaved = np.repeat(resampled[:, None], out_ch, axis=1).reshape(-1)
                    else:
                        interleaved = resampled
                    out_bytes = (np.clip(interleaved, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()
                    out_stream.write(out_bytes)

                while not self._stop_ev.is_set():
                    try:
                        chunk = out_queue.get(timeout=0.18)
                    except queue.Empty:
                        if pending_buf:
                            try:
                                _write_pcm24k(bytes(pending_buf))
                            except Exception as exc:
                                print(f"[QQ-Bridge] playback flush error: {exc}", flush=True)
                            pending_buf.clear()
                        in_utterance = False
                        self._outbound_rms = 0.0
                        continue
                    if chunk is None:
                        break
                    try:
                        if not in_utterance:
                            pending_buf.extend(chunk)
                            if len(pending_buf) < PREBUF_BYTES:
                                continue
                            in_utterance = True
                            _write_pcm24k(bytes(pending_buf))
                            pending_buf.clear()
                        else:
                            _write_pcm24k(chunk)
                    except Exception as exc:
                        print(f"[QQ-Bridge] playback error: {exc}", flush=True)
                self._outbound_rms = 0.0

            pb_thread = threading.Thread(target=_playback_worker, name="qq-audio-playback", daemon=True)
            pb_thread.start()

            async with websockets.connect(self.config.ws_url, max_size=None, proxy=None) as ws:
                self._status = "active"
                sending_paused = False
                await ws.send(json.dumps({
                    "type": "mode",
                    "mode": "call",
                    "direction": self._call_direction,
                    "peer": self._call_peer,
                }))

                async def _send_loop() -> None:
                    while not self._stop_ev.is_set():
                        try:
                            pcm = await asyncio.wait_for(in_queue.get(), timeout=0.2)
                            if not sending_paused:
                                await ws.send(pcm)
                        except asyncio.TimeoutError:
                            continue
                        except Exception:
                            break

                async def _recv_loop() -> None:
                    nonlocal sending_paused
                    while not self._stop_ev.is_set():
                        try:
                            msg = await asyncio.wait_for(ws.recv(), timeout=0.2)
                        except asyncio.TimeoutError:
                            continue
                        except Exception:
                            break
                        if isinstance(msg, bytes):
                            try:
                                out_queue.put_nowait(msg)
                            except queue.Full:
                                try:
                                    out_queue.get_nowait()
                                except queue.Empty:
                                    pass
                                out_queue.put_nowait(msg)
                        elif isinstance(msg, str):
                            try:
                                ev = json.loads(msg)
                            except Exception:
                                continue
                            etype = ev.get("type")
                            if etype == "interrupt":
                                _drain_queue(out_queue)
                            elif etype == "hangup" and ev.get("by") == "solaris":
                                print("[QQ-Bridge] Solaris chose to hang up — waiting for farewell audio then closing", flush=True)
                                sending_paused = True
                                self._suppress_auto_until = time.monotonic() + 8.0
                                # Wait briefly for queued farewell audio to finish playing (up to 6s)
                                deadline = time.monotonic() + 6.0
                                while not out_queue.empty() and time.monotonic() < deadline:
                                    await asyncio.sleep(0.1)
                                await asyncio.sleep(0.5)
                                if self.config.auto_hangup_ui:
                                    clicked = await asyncio.to_thread(click_ntqq_hangup)
                                    print(f"[QQ-Bridge] NTQQ hangup button clicked={clicked}", flush=True)
                                self._stop_ev.set()
                                break

                send_task = asyncio.create_task(_send_loop())
                recv_task = asyncio.create_task(_recv_loop())
                done, pending = await asyncio.wait([send_task, recv_task], return_when=asyncio.FIRST_COMPLETED)
                self._stop_ev.set()
                for t in pending:
                    t.cancel()
                    try:
                        await t
                    except (asyncio.CancelledError, Exception):
                        pass

            out_queue.put_nowait(None)
            pb_thread.join(timeout=2.0)
        finally:
            if in_stream is not None:
                try:
                    in_stream.stop_stream()
                    in_stream.close()
                except Exception:
                    pass
            if out_stream is not None:
                try:
                    out_stream.stop_stream()
                    out_stream.close()
                except Exception:
                    pass
            with _PA_LOCK:
                try:
                    p.terminate()
                finally:
                    _PA_ACTIVE_BRIDGES = max(0, _PA_ACTIVE_BRIDGES - 1)


def _put_drop_oldest(q: asyncio.Queue[bytes], item: bytes) -> None:
    if q.full():
        try:
            q.get_nowait()
        except asyncio.QueueEmpty:
            pass
    try:
        q.put_nowait(item)
    except asyncio.QueueFull:
        pass


def _drain_queue(q: queue.Queue[Optional[bytes]]) -> None:
    while True:
        try:
            q.get_nowait()
        except queue.Empty:
            break
