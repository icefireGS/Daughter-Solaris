#!/usr/bin/env python
"""PC 微信掉登录恢复。

默认是 watchdog：PC 微信在登录页时，点登录 → 手机确认；手机确认失败再走二维码。

不是后台偷操作：只在检测到登录页时动；正常聊天时只读窗口状态。
"""
from __future__ import annotations

import argparse
import ctypes
from ctypes import wintypes
import json
import os
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np
import psutil
import pyautogui
import uiautomator2 as u2
import win32con
import win32gui
import win32ui

try:
    from PIL import Image, ImageGrab
except ImportError:  # pragma: no cover
    ImageGrab = None

HOME = Path(os.environ.get("SOLARIS_HOME", Path.home() / "daughter"))
LOG = Path(r"D:\daughter-wechat\pc-login.ndjson")
ALERT = Path(r"D:\daughter-wechat\pc-login-alert.json")
QR_FILE = Path(r"D:\daughter-wechat\pc-login-qr.png")
WEXIN = Path(r"C:\Program Files\Tencent\Weixin\Weixin.exe")
ADB_SERIAL = os.environ.get("WECHAT_ANDROID_SERIAL") or json.loads(
    (HOME / "private-identity.json").read_text("utf8")
)["androidSerial"]
if not ADB_SERIAL:
    raise RuntimeError("Android serial missing")


def _resolve_adb_serial() -> str:
    """Return the currently online ADB device serial (auto-connecting ADB_SERIAL if needed)."""
    try:
        from adbutils import adb as _adb

        devs = [d.serial for d in _adb.device_list() if getattr(d, "state", "device") == "device"]
        if ADB_SERIAL in devs:
            return ADB_SERIAL
        if devs:
            return devs[0]
        if ":" in ADB_SERIAL:
            try:
                _adb.connect(ADB_SERIAL, timeout=5)
                devs = [d.serial for d in _adb.device_list() if getattr(d, "state", "device") == "device"]
                if ADB_SERIAL in devs:
                    return ADB_SERIAL
                if devs:
                    return devs[0]
            except Exception:
                pass
    except Exception:
        pass
    try:
        out = subprocess.check_output(["adb", "devices"], text=True, timeout=5)
        devs = []
        for line in out.splitlines()[1:]:
            parts = line.strip().split()
            if len(parts) >= 2 and parts[1] == "device":
                devs.append(parts[0])
        if ADB_SERIAL in devs:
            return ADB_SERIAL
        if devs:
            return devs[0]
    except Exception:
        pass
    return ADB_SERIAL
TOKEN = os.environ.get("WECHAT_TOKEN") or json.loads((HOME / "wechat.json").read_text("utf8"))["token"]
if not TOKEN:
    raise RuntimeError("Missing local WeChat token")
STARTUP_COOLDOWN = 90.0

LOCK = Path(r"D:\daughter-wechat\pc-login.lock")
_last_attempt = 0.0
_last_state = ""
_consecutive_failures = 0
_backoff_until = 0.0
MAX_CONSECUTIVE_FAILURES = 2
FAILURE_BACKOFF_SEC = 7200.0


def has_logged_in_weixin_process() -> bool:
    """微信 4.x 登录后才会拉起 wxpublic/wxutility/wxocr 子进程；即使主窗缩进托盘也常驻。"""
    try:
        for proc in psutil.process_iter(["name", "cmdline"]):
            name = (proc.info.get("name") or "").lower()
            if name != "weixin.exe":
                continue
            cmd = " ".join(proc.info.get("cmdline") or ()).lower()
            if any(tag in cmd for tag in ("--type=wxpublic", "--type=wxutility", "--type=wxocr")):
                return True
    except Exception:
        pass
    return False


def has_main_weixin_process() -> bool:
    """判断是否已有 Weixin.exe 主进程在跑（防止托盘隐藏时重复拉起第二个登录窗）。"""
    try:
        for proc in psutil.process_iter(["name", "cmdline"]):
            name = (proc.info.get("name") or "").lower()
            if name != "weixin.exe":
                continue
            cmd = " ".join(proc.info.get("cmdline") or ()).lower()
            if "--type=" not in cmd:
                return True
    except Exception:
        pass
    return False


def _dpi_aware() -> None:
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


def log(event: str, **fields: object) -> None:
    row = {"ts": datetime.now().astimezone().isoformat(timespec="seconds"), "event": event, **fields}
    try:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    except Exception:
        pass
    print(json.dumps(row, ensure_ascii=False), flush=True)


def write_alert(kind: str, detail: str) -> None:
    try:
        ALERT.write_text(
            json.dumps(
                {
                    "at": time.time(),
                    "kind": kind,
                    "detail": detail,
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
    except Exception:
        pass


def clear_alert() -> None:
    try:
        ALERT.unlink(missing_ok=True)
    except Exception:
        pass


def find_window() -> int | None:
    found: list[tuple[int, int, int, bool, bool]] = []

    def enum(hwnd: int, _ctx: object) -> None:
        try:
            title = win32gui.GetWindowText(hwnd)
            if title == "微信" or "WeChat" in title or "Weixin" in title:
                rect = win32gui.GetWindowRect(hwnd)
                w, h = rect[2] - rect[0], rect[3] - rect[1]
                if w > 300 and h > 200:
                    found.append((hwnd, w, h, bool(win32gui.IsWindowVisible(hwnd)), bool(win32gui.IsIconic(hwnd))))
        except Exception:
            return

    win32gui.EnumWindows(enum, None)
    if not found:
        return None
    # 优先选宽主窗口（已登录主界面，避免多开残留的窄登录窗抢占判断）
    for hwnd, w, _h, vis, ico in found:
        if w >= 650 and vis and not ico:
            return hwnd
    for hwnd, w, _h, _vis, _ico in found:
        if w >= 650:
            return hwnd
    for hwnd, _w, _h, vis, ico in found:
        if vis and not ico:
            return hwnd
    return found[0][0]


def window_rect(hwnd: int) -> tuple[int, int, int, int]:
    try:
        if win32gui.IsIconic(hwnd):
            win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
            time.sleep(0.4)
        return tuple(int(v) for v in win32gui.GetWindowRect(hwnd))  # type: ignore[return-value]
    except Exception:
        return (0, 0, 0, 0)


def grab(hwnd: int):
    if ImageGrab is None:
        return None
    if not win32gui.IsWindowVisible(hwnd):
        return None
    rect = window_rect(hwnd)
    width, height = rect[2] - rect[0], rect[3] - rect[1]
    if width < 200 or height < 200:
        return None
    # PrintWindow 只读窗口自身内容，不会把上面盖住的 DSH/其它窗口拍进来，
    # 也不会为了判断状态把微信拉到前台。
    try:
        hdc = win32gui.GetWindowDC(hwnd)
        source = win32ui.CreateDCFromHandle(hdc)
        memory = source.CreateCompatibleDC()
        bitmap = win32ui.CreateBitmap()
        bitmap.CreateCompatibleBitmap(source, width, height)
        memory.SelectObject(bitmap)
        user32 = ctypes.windll.user32
        ok = user32.PrintWindow(hwnd, memory.GetSafeHdc(), 2)
        if ok:
            info = bitmap.GetInfo()
            raw = bitmap.GetBitmapBits(True)
            image = Image.frombuffer(
                "RGB",
                (info["bmWidth"], info["bmHeight"]),
                raw,
                "raw",
                "BGRX",
                0,
                1,
            )
            memory.DeleteDC()
            source.DeleteDC()
            win32gui.ReleaseDC(hwnd, hdc)
            return image.convert("RGB")
        memory.DeleteDC()
        source.DeleteDC()
        win32gui.ReleaseDC(hwnd, hdc)
    except Exception:
        pass
    return ImageGrab.grab(bbox=rect, all_screens=True).convert("RGB")


def login_button_box(img) -> tuple[int, int, int, int] | None:
    """找「登录」绿色按钮；只在窗口下半部、水平居中附近找大块绿色。"""
    if img is None:
        return None
    arr = np.asarray(img)
    h, w = arr.shape[:2]
    r, g, b = arr[:, :, 0].astype(int), arr[:, :, 1].astype(int), arr[:, :, 2].astype(int)
    # 微信绿 #07C160 附近
    mask = (g > 140) & (r < 90) & (b < 150) & (g - r > 60) & (g - b > 30)
    mask[: int(h * 0.45), :] = False
    ys, xs = np.where(mask)
    if len(xs) < 600:
        return None
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    bw, bh = x1 - x0, y1 - y0
    if bw < 80 or bh < 20 or bw > w * 0.8:
        return None
    if not (w * 0.25 < (x0 + x1) / 2 < w * 0.75):
        return None
    return (x0, y0, x1, y1)


def is_qr_login_page(img) -> bool:
    """识别纯二维码登录页（窄登录窗 + 检测到二维码），避免误判为已登录主界面。"""
    if img is None:
        return False
    arr = np.asarray(img)
    h, w = arr.shape[:2]
    # 微信 4.x 登录窗尺寸约 440x580；主界面一般宽得多，限制尺寸避免聊天里出现二维码图片误触
    if w > 620 or h > 760:
        return False
    try:
        ok, _ = cv2.QRCodeDetector().detect(arr)
        return bool(ok)
    except Exception:
        return False


def state_of(img) -> str:
    box = login_button_box(img)
    if box is not None:
        return "login"
    if is_qr_login_page(img):
        return "qr"
    return "main"


def click_window_point(hwnd: int, x: int, y: int) -> None:
    left, top, _, _ = window_rect(hwnd)
    # Try PostMessageW directly to hwnd first (works even when Windows lock screen / LogonUI is active!)
    try:
        pt = wintypes.POINT(left + x, top + y)
        ctypes.windll.user32.ScreenToClient(hwnd, ctypes.byref(pt))
        lparam = ((pt.y & 0xFFFF) << 16) | (pt.x & 0xFFFF)
        win32gui.PostMessage(hwnd, win32con.WM_MOUSEMOVE, 0, lparam)
        time.sleep(0.03)
        win32gui.PostMessage(hwnd, win32con.WM_LBUTTONDOWN, win32con.MK_LBUTTON, lparam)
        time.sleep(0.05)
        win32gui.PostMessage(hwnd, win32con.WM_LBUTTONUP, 0, lparam)
        time.sleep(0.15)
    except Exception:
        pass
    try:
        pyautogui.click(left + x, top + y)
    except Exception:
        pass


def focus_window(hwnd: int) -> None:
    try:
        user32 = ctypes.windll.user32
        user32.SetWindowPos.argtypes = [
            wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT,
        ]
        user32.SetWindowPos.restype = wintypes.BOOL
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
        SWP_NOMOVE = 0x0002
        SWP_NOSIZE = 0x0001
        SWP_SHOWWINDOW = 0x0040
        user32.SetWindowPos(hwnd, wintypes.HWND(-1), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        user32.SetWindowPos(hwnd, wintypes.HWND(-2), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        win32gui.SetForegroundWindow(hwnd)
        time.sleep(0.35)
    except Exception:
        pass


def click_login(hwnd: int) -> bool:
    img = grab(hwnd)
    box = login_button_box(img)
    if box is None:
        return False
    x = (box[0] + box[2]) // 2
    y = (box[1] + box[3]) // 2
    focus_window(hwnd)
    click_window_point(hwnd, x, y)
    log("pc-login-clicked", x=x, y=y)
    return True


def ensure_running() -> int | None:
    hwnd = find_window()
    if hwnd is not None:
        return hwnd
    if has_logged_in_weixin_process() or has_main_weixin_process():
        # 已有主进程在跑（例如隐藏在系统托盘），绝不重复拉起第二个 Weixin.exe 造成多开登录窗
        return None
    if not WEXIN.exists():
        log("wechat-exe-missing", path=str(WEXIN))
        return None
    log("wechat-starting")
    try:
        subprocess.Popen([str(WEXIN)], cwd=str(WEXIN.parent))
    except Exception as exc:
        log("wechat-start-failed", error=str(exc)[:160])
        return None
    for _ in range(30):
        time.sleep(1)
        hwnd = find_window()
        if hwnd is not None:
            return hwnd
    log("wechat-window-timeout")
    return None


def _node_center(node) -> tuple[int, int]:
    bounds = node.bounds
    return ((bounds[0] + bounds[2]) // 2, (bounds[1] + bounds[3]) // 2)


def _find_text(d, needle: str, timeout: float = 0.0):
    end = time.time() + max(0.0, timeout)
    while True:
        try:
            for node in d.dump_hierarchy().split("<node")[1:]:
                pass
        except Exception:
            pass
        try:
            node = d(textContains=needle)
            if node.exists:
                return node
        except Exception:
            pass
        if time.time() >= end:
            return None
        time.sleep(0.4)


def _click_text(d, needle: str, timeout: float = 2.0) -> bool:
    """用 dumped hierarchy 找按钮，比 u2 的 textContains 稳。"""
    end = time.time() + max(0.0, timeout)
    while True:
        try:
            root = ET.fromstring(d.dump_hierarchy())
            fallback = None
            for node in root.iter("node"):
                text = (node.get("text") or "").strip()
                if text == needle:
                    bounds = node.get("bounds") or ""
                    if bounds:
                        first, second = bounds.split("][")
                        left, top = (int(v) for v in first.strip("[").split(","))
                        right, bottom = (int(v) for v in second.strip("]").split(","))
                        d.click((left + right) // 2, (top + bottom) // 2)
                        return True
                if fallback is None and needle in text:
                    fallback = node
            if fallback is not None:
                bounds = fallback.get("bounds") or ""
                if bounds:
                    first, second = bounds.split("][")
                    left, top = (int(v) for v in first.strip("[").split(","))
                    right, bottom = (int(v) for v in second.strip("]").split(","))
                    d.click((left + right) // 2, (top + bottom) // 2)
                    return True
        except Exception:
            pass
        if time.time() >= end:
            return False
        time.sleep(0.35)


def _wake_and_unlock(d) -> None:
    """Wake phone screen and swipe up if stuck on the lock screen (no PIN)."""
    try:
        d.screen_on()
        time.sleep(0.35)
        w, h = d.window_size()
        # Check if lock screen is active (keyguard / 上滑解锁)
        if d(textContains="上滑解锁").exists(timeout=0.4) or "keyguard" in str(d.app_current().get("package", "")).lower():
            d.swipe(w // 2, int(h * 0.80), w // 2, int(h * 0.22), 0.2)
            time.sleep(0.7)
    except Exception:
        pass


def phone_confirm() -> bool:
    """点手机上的「登录 Windows 电脑」通知，并尝试确认按钮。"""
    try:
        d = u2.connect(_resolve_adb_serial())
        _wake_and_unlock(d)
        time.sleep(0.3)
        # 展开通知栏
        try:
            d.open_notification()
        except Exception:
            d.swipe(0.5, 0.02, 0.5, 0.7, 0.2)
        time.sleep(1.2)
        hit = None
        for needle in ("登录 Windows 电脑", "Windows 电脑", "微信"):
            try:
                node = d(textContains=needle)
                if node.exists:
                    hit = node
                    break
            except Exception:
                continue
        if hit is None:
            log("phone-notification-missing")
            d.press("back")
            return False
        hit.click()
        log("phone-notification-tapped")
        time.sleep(2.0)
        # 通知点开后有时是微信内的登录确认页
        for needle in ("登录", "允许", "确定", "确认登录"):
            if _click_text(d, needle, timeout=1.5):
                log("phone-confirm-tapped", button=needle)
                time.sleep(1.2)
                return True
        log("phone-confirm-not-found", activity=str(d.app_current()))
        return False
    except Exception as exc:
        log("phone-confirm-failed", error=str(exc)[:160])
        return False


def phone_scan_qr(qr_path: Path) -> bool:
    """把 PC 二维码推到手机相册，用微信扫一扫的「相册」扫。"""
    try:
        d = u2.connect(_resolve_adb_serial())
        _wake_and_unlock(d)
        remote = "/sdcard/DCIM/pc-login-qr.png"
        d.push(str(qr_path), remote)
        d.shell(f"am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file://{remote}")
        time.sleep(0.8)
        # 从微信主界面进 + → 扫一扫（冷启动等待首页加载完再点 +）
        d.app_stop("com.tencent.mm")
        time.sleep(1)
        d.app_start("com.tencent.mm", wait=True)
        deadline = time.time() + 10.0
        plus_node = None
        while time.time() < deadline:
            try:
                node = d(descriptionContains="更多功能")
                if node.exists:
                    plus_node = node
                    break
                if d(text="通讯录").exists or d(text="发现").exists:
                    break
            except Exception:
                pass
            time.sleep(0.5)
        w, h = d.window_size()
        if plus_node is not None:
            plus_node.click()
        else:
            d.click(int(w * 0.936), int(h * 0.057))
        time.sleep(1.0)
        if not _click_text(d, "扫一扫", timeout=2.5):
            log("phone-scan-menu-missing")
            return False
        time.sleep(1.2)
        if not _click_text(d, "相册", timeout=1.5):
            log("phone-scan-album-missing")
            return False
        time.sleep(1.0)
        # 相册按时间倒序，刚 push 的二维码在左上
        d.click(int(w * 0.13), int(h * 0.18))
        time.sleep(1.5)
        # 预览页如果有发送/完成，点一下；扫描识别后如弹出「登录确认」页，自动点「登录」
        for needle in ("发送", "完成", "确定"):
            if _click_text(d, needle, timeout=1.0):
                break
        time.sleep(2.0)
        for needle in ("登录", "确认登录", "允许"):
            if _click_text(d, needle, timeout=1.5):
                log("phone-qr-confirm-tapped", button=needle)
                break
        log("phone-qr-scanned")
        return True
    except Exception as exc:
        log("phone-qr-failed", error=str(exc)[:160])
        return False


def capture_qr(hwnd: int) -> Path | None:
    """截 PC 登录窗口，尽量从截图里找到二维码区域。"""
    img = grab(hwnd)
    if img is None:
        return None
    arr = np.asarray(img)
    detector = cv2.QRCodeDetector()
    try:
        ok, points = detector.detect(arr)
    except Exception:
        ok, points = False, None
    if ok and points is not None:
        xs = points[0][:, 0]
        ys = points[0][:, 1]
        pad = 20
        x0, x1 = max(0, int(xs.min()) - pad), min(arr.shape[1], int(xs.max()) + pad)
        y0, y1 = max(0, int(ys.min()) - pad), min(arr.shape[0], int(ys.max()) + pad)
        crop = img.crop((x0, y0, x1, y1))
    else:
        crop = img
    QR_FILE.parent.mkdir(parents=True, exist_ok=True)
    crop.save(QR_FILE)
    return QR_FILE


def _record_recovery_failure(kind: str, detail: str) -> bool:
    global _consecutive_failures, _backoff_until
    _consecutive_failures += 1
    if _consecutive_failures >= MAX_CONSECUTIVE_FAILURES:
        _backoff_until = time.time() + FAILURE_BACKOFF_SEC
        log("pc-login-backoff", failures=_consecutive_failures, seconds=int(FAILURE_BACKOFF_SEC))
    write_alert(kind, detail)
    return False


def _reset_recovery_failures() -> None:
    global _consecutive_failures, _backoff_until
    _consecutive_failures = 0
    _backoff_until = 0.0
    clear_alert()


def recover() -> bool:
    global _last_attempt
    now = time.time()
    if has_logged_in_weixin_process():
        _reset_recovery_failures()
        return True
    if now < _backoff_until:
        return False
    if now - _last_attempt < STARTUP_COOLDOWN:
        return False
    _last_attempt = now
    hwnd = ensure_running()
    if hwnd is None:
        if has_logged_in_weixin_process():
            _reset_recovery_failures()
            return True
        if has_main_weixin_process():
            # 进程已在跑但窗口隐藏/托盘中，暂不误报
            return True
        return _record_recovery_failure("pc-missing", "PC 微信没有启动起来")
    state = state_of(grab(hwnd))
    log("pc-state", state=state, hwnd=hwnd)
    if state == "main":
        _reset_recovery_failures()
        return True
    if state not in ("login", "qr"):
        return True
    if state == "login":
        if not click_login(hwnd):
            log("pc-login-button-missing")
            return _record_recovery_failure("login-button-missing", "PC 微信登录按钮没找到")
        # 先等手机确认
        time.sleep(2.0)
        if phone_confirm():
            time.sleep(3.0)
            hwnd = find_window()
            if has_logged_in_weixin_process() or (hwnd is not None and state_of(grab(hwnd)) == "main"):
                log("pc-login-recovered", via="phone")
                _reset_recovery_failures()
                return True
        # 手机确认不通：等 PC 出二维码，交给手机相册扫
        time.sleep(8.0)
    if has_logged_in_weixin_process():
        _reset_recovery_failures()
        return True
    hwnd = find_window()
    if hwnd is None:
        return _record_recovery_failure("login-window-gone", "登录时 PC 微信窗口消失")
    qr = capture_qr(hwnd)
    if qr is None:
        log("pc-qr-capture-failed")
        return _record_recovery_failure("qr-capture-failed", "PC 微信登录页没截到二维码")
    log("pc-qr-captured", path=str(qr))
    if phone_scan_qr(qr):
        time.sleep(4.0)
        hwnd = find_window()
        if has_logged_in_weixin_process() or (hwnd is not None and state_of(grab(hwnd)) == "main"):
            log("pc-login-recovered", via="qr")
            _reset_recovery_failures()
            return True
    log("pc-login-failed")
    return _record_recovery_failure("recovery-failed", "手机确认和扫码都没能恢复 PC 微信登录")


def another_watchdog() -> int | None:
    """用 PID 锁判断是否已有 watchdog；进程不在了就当过期锁。"""
    try:
        raw = LOCK.read_text(encoding="utf-8").strip()
        pid = int(raw)
    except Exception:
        return None
    if pid == os.getpid():
        return None
    try:
        proc = psutil.Process(pid)
        cmd = proc.cmdline()
        if any("wechat-pc-login.py" in item for item in cmd) and "--watch" in cmd:
            return pid
    except Exception:
        pass
    return None


def hold_lock() -> None:
    LOCK.parent.mkdir(parents=True, exist_ok=True)
    LOCK.write_text(str(os.getpid()), encoding="utf-8")


def release_lock() -> None:
    try:
        if LOCK.read_text(encoding="utf-8").strip() == str(os.getpid()):
            LOCK.unlink(missing_ok=True)
    except Exception:
        pass


def main() -> int:
    global _last_state
    parser = argparse.ArgumentParser()
    parser.add_argument("--watch", action="store_true", help="循环 watchdog")
    parser.add_argument("--interval", type=float, default=600.0)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    _dpi_aware()
    if args.watch and not args.once:
        existing = another_watchdog()
        if existing is not None:
            log("watchdog-already-running", pid=existing)
            return 0
        hold_lock()
    log("watchdog-start", watch=args.watch, interval=args.interval)
    while True:
        try:
            if has_logged_in_weixin_process():
                state = "main"
                _reset_recovery_failures()
            else:
                hwnd = find_window()
                if hwnd is None:
                    state = "tray" if has_main_weixin_process() else "missing"
                else:
                    state = state_of(grab(hwnd))
            if state != _last_state:
                log("pc-state", state=state)
                _last_state = state
            if state in ("login", "qr", "missing"):
                recover()
        except Exception as exc:
            log("watchdog-error", error=str(exc)[:200])
        if args.once or not args.watch:
            return 0
        time.sleep(max(10.0, args.interval))


if __name__ == "__main__":
    raise SystemExit(main())
