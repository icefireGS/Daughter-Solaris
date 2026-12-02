"""Full-duplex Windows WASAPI audio bridge between NTQQ desktop calls and Solaris voice-sidecar (/ws/call)."""
from __future__ import annotations

import asyncio
import ctypes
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

TARGET_IN_SR = 16_000
TTS_OUT_SR = 24_000


def list_wasapi_audio_devices() -> dict[str, Any]:
    """Enumerate Windows WASAPI playback devices (TTS -> QQ Mic) and loopback devices (QQ Speaker -> Solaris ASR)."""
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
    return {
        "outputs": outputs,
        "loopbacks": loopbacks,
        "defaultOutput": _pick_default_output(),
        "defaultLoopback": _pick_default_loopback(),
        "vbCableInstalled": vb_installed,
    }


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


def _click_screen_xy(x: int, y: int) -> None:
    """Click an absolute screen coordinate via Win32 mouse_event."""
    user32 = ctypes.windll.user32
    MOUSEEVENTF_LEFTDOWN = 0x0002
    MOUSEEVENTF_LEFTUP = 0x0004
    user32.SetCursorPos(int(x), int(y))
    time.sleep(0.05)
    user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    time.sleep(0.04)
    user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)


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
                    _click_screen_xy(gx, gy)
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
                    _click_screen_xy(rx, ry)
                    return True
    except Exception as exc:
        print(f"[QQ-Bridge] reject pixel click error: {exc}", flush=True)
    return click_ntqq_hangup()


def dial_ntqq_contact(target: str) -> dict[str, Any]:
    """Initiate an NTQQ voice call to `target` (QQ number or nickname) via UI Automation."""
    query = (target or "").strip()
    if not query:
        return {"ok": False, "error": "target required"}
    try:
        import subprocess
        import uiautomation as auto

        with auto.UIAutomationInitializerInThread():
            root = auto.GetRootControl()
            main_win = None
            for win in root.GetChildren():
                try:
                    wname = (win.Name or "").strip()
                    wcls = (win.ClassName or "").strip()
                    if wname == "QQ" and "Chrome_WidgetWin" in wcls:
                        main_win = win
                        break
                except Exception:
                    continue
            if main_win is None:
                return {"ok": False, "error": "未找到桌面 QQ 主窗口（请确认 QQ 窗口未关闭）"}

            hwnd = int(getattr(main_win, "NativeWindowHandle", 0) or 0)
            if hwnd:
                ctypes.windll.user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                ctypes.windll.user32.SetForegroundWindow(hwnd)
            main_win.SetFocus()
            time.sleep(0.25)

            # Put target into clipboard cleanly via clip.exe (handles Chinese & digits safely)
            subprocess.run(["clip"], input=query.encode("utf-16le"), check=False)

            # Open search box (Ctrl+F), select all, paste target, press Enter to open chat
            auto.SendKeys("{Ctrl}f", waitTime=0.25)
            auto.SendKeys("{Ctrl}a{Ctrl}v", waitTime=0.55)
            auto.SendKeys("{Enter}", waitTime=0.65)

            # Find and click "语音通话" button in the chat toolbar (UIA first)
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
                        return {"ok": True, "target": query}
                except Exception:
                    continue

            # Fallback when Electron accessibility tree is disabled:
            # Locate the 5 right-aligned header icons in NTQQ private chat:
            #   [📞 语音通话] [📹 视频通话] [🖥 屏幕共享] [👤+ 发起群聊] [... 更多]
            # and click the leftmost one (📞 语音通话).
            if hwnd:
                import ctypes.wintypes as wt
                from PIL import ImageGrab

                user32 = ctypes.windll.user32
                try:
                    user32.SetProcessDPIAware()
                except Exception:
                    pass
                rect = wt.RECT()
                if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                    try:
                        dpi = int(user32.GetDpiForWindow(hwnd)) or 96
                    except Exception:
                        dpi = 96
                    scale = dpi / 96.0
                    # Header icon strip: right 220 logical px, y = 34..74 logical px
                    strip_w = int(220 * scale)
                    y1 = rect.top + int(34 * scale)
                    y2 = rect.top + int(74 * scale)
                    x1 = max(rect.left, rect.right - strip_w)
                    x2 = rect.right
                    img = ImageGrab.grab(bbox=(x1, y1, x2, y2)).convert("L")
                    arr = np.asarray(img, dtype=np.float32)
                    bg = float(np.median(arr))
                    fg = np.abs(arr - bg) > 22.0
                    col_counts = fg.sum(axis=0)
                    # Find contiguous horizontal icon clusters (width >= 6px)
                    clusters: list[tuple[int, int]] = []
                    in_c = False
                    start_c = 0
                    for idx, val in enumerate(col_counts):
                        if val >= 2 and not in_c:
                            in_c = True
                            start_c = idx
                        elif val < 2 and in_c:
                            in_c = False
                            if idx - start_c >= int(5 * scale):
                                clusters.append((start_c, idx - 1))
                    if in_c and len(col_counts) - start_c >= int(5 * scale):
                        clusters.append((start_c, len(col_counts) - 1))

                    # Merge tiny sub-gaps within the same icon (< 8 logical px)
                    merged: list[tuple[int, int]] = []
                    gap_px = int(8 * scale)
                    for s_i, e_i in clusters:
                        if merged and (s_i - merged[-1][1]) <= gap_px:
                            merged[-1] = (merged[-1][0], e_i)
                        else:
                            merged.append((s_i, e_i))

                    # Private chat header has 5 right-aligned icons; leftmost of the last 5 is 📞 语音通话
                    if len(merged) >= 5:
                        phone_s, phone_e = merged[-5]
                        click_x = x1 + (phone_s + phone_e) // 2
                    else:
                        # Standard NTQQ 9.9.37 fallback offset (~162 logical px from right edge)
                        click_x = rect.right - int(162 * scale)
                    click_y = rect.top + int(54 * scale)
                    print(
                        f"[QQ-Bridge] dial icon clusters={len(merged)} scale={scale:.2f} clicking ({click_x}, {click_y})",
                        flush=True,
                    )
                    _click_screen_xy(click_x, click_y)
                    # Verify call window popped up within 2s
                    for _ in range(10):
                        time.sleep(0.2)
                        st = inspect_ntqq_call_state()
                        if st["state"] != "idle":
                            return {"ok": True, "target": query}
                    return {"ok": True, "target": query, "note": "clicked phone icon"}

            return {"ok": False, "error": "已打开聊天窗口，但未找到「语音通话」按钮"}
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
        import pyaudiowpatch as pyaudio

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

            def _in_callback(in_data, frame_count, time_info, status_flags):
                if self._stop_ev.is_set():
                    return (None, pyaudio.paComplete)
                try:
                    raw = np.frombuffer(in_data, dtype=np.int16).astype(np.float32) / 32768.0
                    if in_ch > 1:
                        raw = raw.reshape(-1, in_ch).mean(axis=1)
                    if in_sr != TARGET_IN_SR:
                        mono_16k = soxr.resample(raw, in_sr, TARGET_IN_SR)
                    else:
                        mono_16k = raw
                    self._inbound_rms = float(np.sqrt(np.mean(np.square(mono_16k, dtype=np.float32)))) if mono_16k.size else 0.0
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
                while not self._stop_ev.is_set():
                    try:
                        chunk = out_queue.get(timeout=0.1)
                    except queue.Empty:
                        self._outbound_rms = 0.0
                        continue
                    if chunk is None:
                        break
                    try:
                        mono_24k = np.frombuffer(chunk, dtype=np.int16).astype(np.float32) / 32768.0
                        if mono_24k.size == 0:
                            continue
                        self._outbound_rms = float(np.sqrt(np.mean(np.square(mono_24k, dtype=np.float32))))
                        if out_sr != TTS_OUT_SR:
                            resampled = soxr.resample(mono_24k, TTS_OUT_SR, out_sr)
                        else:
                            resampled = mono_24k
                        if out_ch > 1:
                            interleaved = np.repeat(resampled[:, None], out_ch, axis=1).reshape(-1)
                        else:
                            interleaved = resampled
                        out_bytes = (np.clip(interleaved, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()
                        out_stream.write(out_bytes)
                    except Exception as exc:
                        print(f"[QQ-Bridge] playback error: {exc}", flush=True)
                self._outbound_rms = 0.0

            pb_thread = threading.Thread(target=_playback_worker, name="qq-audio-playback", daemon=True)
            pb_thread.start()

            async with websockets.connect(self.config.ws_url, max_size=None, proxy=None) as ws:
                self._status = "active"
                sending_paused = False
                await ws.send(json.dumps({"type": "mode", "mode": "call"}))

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
            p.terminate()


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
