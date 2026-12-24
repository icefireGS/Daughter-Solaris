"""
Standalone Real-Time Voice Sidecar for Daughter-Solaris.

Decoupled layers:
  1. Audio I/O: WebSocket `/ws/call` (16kHz PCM16 in -> 24kHz PCM16 out).
     Today driven by browser `/voice` (with hardware AEC); later pluggable
     into QQ desktop audio via VB-Cable with zero changes here.
  2. Speech Engine: Local Silero-VAD + SenseVoiceSmall ASR (~40-80ms) +
     Resident GPU Feiyu CosyVoice3 streaming TTS (default style: `cute`).
  3. Event Bus: WebSocket `/ws/events` broadcasts `state`, `rms`, `transcript`,
     `style`, and `emotion` in real time for the future Live2D layer.
  4. Brain Bridge: Calls DSH plugin `POST http://127.0.0.1:7788/api/voice/turn`
     (falls back to echo if standalone/offline).
"""
from __future__ import annotations

import asyncio
import json
import os
import queue as thread_queue
import re
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional, Set

import httpx
import numpy as np
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

from asr_vad import LocalVoiceRecognizer, SAMPLE_RATE, compute_rms, pcm16_to_float32
from qq_audio_bridge import (
    QQCallBridge,
    click_ntqq_accept,
    click_ntqq_reject,
    dial_ntqq_contact,
    list_wasapi_audio_devices,
)
from tts_breeze import BreezeTTS2Engine
from tts_feiyu import FeiyuCosyVoice3Engine

ROOT = Path(__file__).resolve().parent
MODELS_DIR = ROOT / "models"
VENDOR_DIR = ROOT / "vendor"

DEFAULT_STYLE = os.environ.get("SOLARIS_VOICE_STYLE", "solaris")
TTS_ENGINE = os.environ.get("SOLARIS_TTS_ENGINE", "breeze").strip().lower()
BRAIN_URL = os.environ.get("SOLARIS_BRAIN_URL", "http://127.0.0.1:7788")
DAUGHTER_HOME = Path(os.environ.get("SOLARIS_HOME", Path.home() / "daughter"))
VOICE_PORT = int(os.environ.get("SOLARIS_VOICE_PORT", "7790"))
USE_FP16 = os.environ.get("SOLARIS_TTS_FP16", "1") != "0"


def _brain_headers() -> dict[str, str]:
    tok_file = DAUGHTER_HOME / "memory" / ".dashboard-token"
    try:
        tok = tok_file.read_text(encoding="utf-8").strip()
        if tok:
            return {"Cookie": f"solaris_dash={tok}"}
    except Exception:
        pass
    return {}

_SENTENCE_SPLIT_RE = re.compile(r"(?<=[。！？!?；;\n])\s*")

app = FastAPI(title="Solaris Real-Time Voice Sidecar", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class EventHub:
    """Broadcasts structured real-time voice/lip-sync events to Live2D & UI subscribers."""

    def __init__(self) -> None:
        self._clients: Set[WebSocket] = set()
        self.state: str = "idle"

    async def register(self, ws: WebSocket) -> None:
        await ws.accept()
        self._clients.add(ws)
        await ws.send_json({"type": "state", "state": self.state, "ts": time.time()})

    def unregister(self, ws: WebSocket) -> None:
        self._clients.discard(ws)

    async def emit(self, payload: dict[str, Any]) -> None:
        if payload.get("type") == "state":
            self.state = str(payload.get("state", "idle"))
        dead = []
        for ws in list(self._clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._clients.discard(ws)


hub = EventHub()
asr_engine: Optional[LocalVoiceRecognizer] = None
tts_engine: Optional[Any] = None
qq_bridge: Optional[QQCallBridge] = None
active_calls: int = 0


_ASR_NOISE_WORDS = frozenset({
    "the", "a", "an", "i", "you", "it", "is", "to", "of", "in", "on", "at",
    "oh", "ah", "uh", "um", "mm", "hmm", "hm", "er", "eh", "ha", "heh",
    "ok", "okay", "yeah", "yea", "yep", "yes", "no", "hey", "hi", "bye",
    "thanks", "thank you", "thank", "please", "sorry", "well", "so", "and", "but",
})

_CHECKIN_PHRASES = frozenset({
    "喂", "喂喂", "喂喂喂", "在吗", "在不在", "听到吗", "听得到吗", "听不到吗",
    "能听到吗", "听见吗", "听得见吗", "听不见吗", "能听见吗", "听见了吗", "听到了吗",
    "hello", "hi", "hey", "哈喽", "啊hello", "喂hello", "你好", "你好呀", "有人吗",
})

_STRONG_CLAUSE_RE = re.compile(r"[。！？!?；;\n]")
_SOFT_CLAUSE_RE = re.compile(r"[，,、：:…]")
_CTRL_TAG_RE = re.compile(r"[\[【]\s*(?:挂断|沉默)\s*[\]】]")


def _is_thinking_check_in(text: str) -> bool:
    """Short 'hello / can you hear me?' check-ins should not cancel an already-thinking reply."""
    norm = re.sub(r"[\s,.!?;:'\"`~，。！？、；：（）()【】\[\]…\-]+", "", text).lower()
    if not norm:
        return True
    return norm in _CHECKIN_PHRASES


def _pop_ready_clauses(buf: str, first_clause: bool) -> tuple[list[str], str]:
    """Pop complete speakable clauses from streaming LLM buffer for low-latency TTS."""
    out: list[str] = []
    cur = buf
    is_first = first_clause
    while cur:
        stripped = cur.lstrip()
        # Hold back while a control tag like [沉默] / [挂断] is still being streamed
        if stripped.startswith(("[", "【")) and ("]" not in stripped and "】" not in stripped) and len(stripped) < 12:
            break
        m_strong = _STRONG_CLAUSE_RE.search(cur)
        cut_idx = -1
        if m_strong is not None:
            candidate = cur[: m_strong.end()].strip()
            if len(re.sub(r"\s+", "", candidate)) >= (3 if is_first else 4):
                cut_idx = m_strong.end()
        if cut_idx < 0:
            m_soft = _SOFT_CLAUSE_RE.search(cur)
            if m_soft is not None:
                candidate = cur[: m_soft.end()].strip()
                min_soft = 6 if is_first else 18
                if len(re.sub(r"\s+", "", candidate)) >= min_soft:
                    cut_idx = m_soft.end()
        if cut_idx < 0:
            break
        piece = cur[:cut_idx].strip()
        cur = cur[cut_idx:].lstrip()
        if piece:
            out.append(piece)
            is_first = False
    return out, cur


def _is_asr_noise_hallucination(text: str, seg_sec: float, seg_rms: float, since_call_start: float) -> bool:
    """Filter SenseVoice short English/noise hallucinations (e.g. 'The.', 'Okay.') on line clicks/static."""
    t = (text or "").strip()
    if not t:
        return True
    # Drop very quiet static right after call connects
    if since_call_start < 1.8 and seg_rms < 0.015 and seg_sec < 1.5:
        return True
    # If text contains any CJK character, keep it (never filter real Chinese speech)
    if re.search(r"[\u4e00-\u9fff]", t):
        return False
    norm = re.sub(r"[^a-zA-Z\s]+", "", t).strip().lower()
    norm = re.sub(r"\s+", " ", norm)
    if not norm:
        return True
    if seg_sec < 1.5 and norm in _ASR_NOISE_WORDS:
        return True
    return False


def split_sentences(text: str) -> list[str]:
    clean = re.sub(r"```[\s\S]*?```", "", text)
    clean = re.sub(r"[`*_#>~]", "", clean).strip()
    if not clean:
        return []
    parts = [p.strip() for p in _SENTENCE_SPLIT_RE.split(clean) if p.strip()]
    # Merge tiny fragments (<4 chars) into previous sentence for natural prosody
    merged: list[str] = []
    for part in parts:
        if merged and len(part) < 4:
            merged[-1] = merged[-1] + part
        else:
            merged.append(part)
    # Eagerly split the very first sentence on comma if long, so TTS starts speaking sooner
    if merged and len(merged[0]) > 10:
        first_clauses = [c.strip() for c in re.split(r"(?<=[，,、])\s*", merged[0], maxsplit=1) if c.strip()]
        if len(first_clauses) == 2 and len(first_clauses[0]) >= 3 and len(first_clauses[1]) >= 3:
            merged = [first_clauses[0], first_clauses[1], *merged[1:]]
    return merged


def init_engines() -> None:
    global asr_engine, tts_engine, qq_bridge
    if asr_engine is None:
        asr_engine = LocalVoiceRecognizer(
            vad_model=MODELS_DIR / "silero_vad.onnx",
            sensevoice_dir=MODELS_DIR / "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
        )
    if tts_engine is None:
        breeze_exe = VENDOR_DIR / "breeze-tts-2" / "breeze-tts-2-v0.1.7-windows-x64-vulkan" / "breeze-server.exe"
        breeze_model = MODELS_DIR / "breeze-tts-2" / "breeze-tts-2-q8_0.gguf"
        if TTS_ENGINE == "breeze" and breeze_exe.exists() and breeze_model.exists():
            tts_engine = BreezeTTS2Engine(
                server_exe=breeze_exe,
                model_gguf=breeze_model,
                voices_dir=MODELS_DIR / "breeze-tts-2" / "voices",
                log_file=ROOT / ".runtime" / "breeze-server.log",
                port=int(os.environ.get("BREEZE_PORT", "7791")),
                default_style=DEFAULT_STYLE,
            )
        else:
            tts_engine = FeiyuCosyVoice3Engine(
                cosyvoice_repo=VENDOR_DIR / "CosyVoice",
                feiyu_package=MODELS_DIR / "FeiyuVoice-CosyVoice3",
                default_style=DEFAULT_STYLE,
                fp16=USE_FP16,
            )
    if qq_bridge is None:
        qq_bridge = QQCallBridge(ws_url=f"ws://127.0.0.1:{VOICE_PORT}/ws/call")

        def _notify_incoming(caller: str, window_title: str) -> None:
            try:
                with httpx.Client(timeout=10.0, trust_env=False) as client:
                    client.post(
                        f"{BRAIN_URL}/api/voice/incoming",
                        headers=_brain_headers(),
                        json={"caller": caller, "window": window_title},
                    )
            except Exception as exc:
                print(f"[QQ-Bridge] notify incoming failed: {exc}", flush=True)

        qq_bridge.on_incoming_call = _notify_incoming
        qq_bridge.start_watcher()


@app.on_event("startup")
async def on_startup() -> None:
    await asyncio.to_thread(init_engines)


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "ok": asr_engine is not None and tts_engine is not None,
        "engine": type(tts_engine).__name__ if tts_engine else "loading",
        "style": tts_engine.current_style if tts_engine else DEFAULT_STYLE,
        "styles": list(tts_engine.styles.keys()) if tts_engine else [],
        "sampleRate": tts_engine.sample_rate if tts_engine else 24_000,
        "state": hub.state,
        "activeCalls": active_calls,
        "brainUrl": BRAIN_URL,
    }


class StyleRequest(BaseModel):
    style: str


@app.post("/api/style")
async def set_style(req: StyleRequest) -> dict[str, Any]:
    if tts_engine is None:
        raise HTTPException(status_code=503, detail="TTS engine not loaded")
    try:
        current = await asyncio.to_thread(tts_engine.set_style, req.style)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await hub.emit({"type": "style", "style": current, "ts": time.time()})
    return {"ok": True, "style": current}


class SpeakRequest(BaseModel):
    text: str
    style: Optional[str] = None
    emotion: Optional[dict[str, Any]] = None
    format: Optional[str] = "wav"


class TranscribeRequest(BaseModel):
    path: Optional[str] = None
    base64: Optional[str] = None
    ext: Optional[str] = "wav"


@app.post("/api/speak")
async def speak_once(req: SpeakRequest) -> Response:
    if tts_engine is None:
        raise HTTPException(status_code=503, detail="TTS engine not loaded")

    def _run() -> bytes:
        chunks = [c.pcm16 for c in tts_engine.stream_synthesize(req.text, style=req.style, emotion=req.emotion)]
        return b"".join(chunks)

    pcm = await asyncio.to_thread(_run)
    return Response(
        content=pcm,
        media_type="audio/L16",
        headers={"X-Sample-Rate": str(tts_engine.sample_rate)},
    )


@app.post("/api/speak-wav")
async def speak_wav(req: SpeakRequest) -> Response:
    """Synthesize speech with live emotion tone and return WAV or native Tencent SILK v3 (for QQ voice messages)."""
    if tts_engine is None:
        raise HTTPException(status_code=503, detail="TTS engine not loaded")
    sentences = split_sentences(req.text)
    if not sentences:
        raise HTTPException(status_code=400, detail="Empty text")
    want_silk = (req.format or "wav").lower() == "silk"

    def _run() -> bytes:
        import io
        import tempfile
        import soundfile as sf

        pcm_parts = []
        if type(tts_engine).__name__ == "BreezeTTS2Engine":
            # Breeze-TTS-2 handles sentence splitting internally while conditioning each
            # sentence on the previous one so timbre and prosody stay smooth end-to-end.
            full_clean = " ".join(sentences)
            for c in tts_engine.stream_synthesize(full_clean, style=req.style, emotion=req.emotion):
                pcm_parts.append(c.pcm16)
        else:
            for sent in sentences:
                for c in tts_engine.stream_synthesize(sent, style=req.style, emotion=req.emotion):
                    pcm_parts.append(c.pcm16)
        raw = b"".join(pcm_parts)
        if not raw:
            raise ValueError("TTS returned empty audio")
        if want_silk:
            import pilk

            fd_pcm, pcm_path = tempfile.mkstemp(prefix="solaris-tts-", suffix=".pcm")
            fd_silk, silk_path = tempfile.mkstemp(prefix="solaris-tts-", suffix=".silk")
            os.close(fd_pcm)
            os.close(fd_silk)
            try:
                Path(pcm_path).write_bytes(raw)
                pilk.encode(pcm_path, silk_path, pcm_rate=tts_engine.sample_rate, tencent=True)
                return Path(silk_path).read_bytes()
            finally:
                for p in (pcm_path, silk_path):
                    try:
                        os.unlink(p)
                    except Exception:
                        pass
        arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        buf = io.BytesIO()
        sf.write(buf, arr, tts_engine.sample_rate, format="WAV", subtype="PCM_16")
        return buf.getvalue()

    try:
        audio_bytes = await asyncio.to_thread(_run)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e)[:200])
    return Response(
        content=audio_bytes,
        media_type="audio/silk" if want_silk else "audio/wav",
        headers={"X-Sample-Rate": str(tts_engine.sample_rate)},
    )


@app.post("/api/transcribe")
async def transcribe_file(req: TranscribeRequest) -> dict[str, Any]:
    """Transcribe a local audio file or base64 audio (SILK/AMR/WAV/FLAC/OGG/MP3) using local SenseVoiceSmall."""
    if asr_engine is None:
        raise HTTPException(status_code=503, detail="ASR engine not loaded")
    if not req.path and not req.base64:
        raise HTTPException(status_code=400, detail="path or base64 required")

    def _run() -> tuple[str, float]:
        import base64
        import tempfile
        import librosa
        import soundfile as sf
        import soxr

        tmp_path: Optional[Path] = None
        pcm_tmp: Optional[Path] = None
        try:
            if req.path:
                src = Path(req.path)
                if not src.exists():
                    raise FileNotFoundError(f"Audio file not found: {src}")
            else:
                raw = base64.b64decode(req.base64 or "")
                suffix = "." + (req.ext or "wav").lstrip(".")
                fd, name = tempfile.mkstemp(prefix="solaris-asr-", suffix=suffix)
                os.close(fd)
                tmp_path = Path(name)
                tmp_path.write_bytes(raw)
                src = tmp_path

            header = src.read_bytes()[:16]
            if b"#!SILK_V3" in header:
                import pilk

                fd_pcm, pcm_name = tempfile.mkstemp(prefix="solaris-silk-", suffix=".pcm")
                os.close(fd_pcm)
                pcm_tmp = Path(pcm_name)
                pilk.decode(str(src), str(pcm_tmp))
                pcm_24k = np.fromfile(str(pcm_tmp), dtype=np.int16).astype(np.float32) / 32768.0
                data = soxr.resample(pcm_24k, 24_000, SAMPLE_RATE)
            else:
                try:
                    data, sr = sf.read(str(src), dtype="float32")
                    if data.ndim > 1:
                        data = data.mean(axis=1)
                    if sr != SAMPLE_RATE:
                        data = soxr.resample(data, sr, SAMPLE_RATE)
                except Exception:
                    data, _ = librosa.load(str(src), sr=SAMPLE_RATE, mono=True)
                    data = data.astype(np.float32)

            return asr_engine.transcribe(data)
        finally:
            for p in (tmp_path, pcm_tmp):
                if p is not None:
                    try:
                        p.unlink()
                    except Exception:
                        pass

    try:
        text, asr_ms = await asyncio.to_thread(_run)
        return {"ok": True, "text": text, "asrMs": round(asr_ms, 1)}
    except Exception as e:
        return {"ok": False, "text": "", "error": str(e)[:200]}


class QQCallConfigRequest(BaseModel):
    loopbackDevice: Optional[str] = None
    outputDevice: Optional[str] = None
    autoBridge: Optional[bool] = None
    autoHangupUi: Optional[bool] = None


class QQCallStartRequest(BaseModel):
    loopbackDevice: Optional[str] = None
    outputDevice: Optional[str] = None


@app.get("/api/audio-devices")
async def get_audio_devices() -> dict[str, Any]:
    """List Windows WASAPI playback & loopback endpoints for QQ real-time call routing."""
    return await asyncio.to_thread(list_wasapi_audio_devices)


@app.get("/api/qq-call/status")
async def qq_call_status() -> dict[str, Any]:
    if qq_bridge is None:
        return {"running": False, "status": "idle", "error": "bridge not initialized"}
    return qq_bridge.get_status()


@app.post("/api/qq-call/config")
async def qq_call_config(req: QQCallConfigRequest) -> dict[str, Any]:
    if qq_bridge is None:
        raise HTTPException(status_code=503, detail="QQ bridge not initialized")
    return qq_bridge.update_config(
        loopback_device=req.loopbackDevice,
        output_device=req.outputDevice,
        auto_bridge=req.autoBridge,
        auto_hangup_ui=req.autoHangupUi,
    )


@app.post("/api/qq-call/start")
async def qq_call_start(req: Optional[QQCallStartRequest] = None) -> dict[str, Any]:
    if qq_bridge is None:
        raise HTTPException(status_code=503, detail="QQ bridge not initialized")
    return qq_bridge.start(
        loopback_device=req.loopbackDevice if req else None,
        output_device=req.outputDevice if req else None,
    )


@app.post("/api/qq-call/stop")
async def qq_call_stop() -> dict[str, Any]:
    if qq_bridge is None:
        return {"running": False, "status": "idle"}
    return await asyncio.to_thread(qq_bridge.stop)


class QQCallDialRequest(BaseModel):
    target: str = ""
    dryRun: bool = False


@app.post("/api/qq-call/answer")
async def qq_call_answer() -> dict[str, Any]:
    """Answer an incoming NTQQ voice call (invoked only when Solaris chooses to answer)."""
    ok = await asyncio.to_thread(click_ntqq_accept)
    return {"ok": ok}


@app.post("/api/qq-call/reject")
async def qq_call_reject() -> dict[str, Any]:
    """Reject an incoming NTQQ voice call (invoked only when Solaris chooses to reject)."""
    ok = await asyncio.to_thread(click_ntqq_reject)
    return {"ok": ok}


@app.post("/api/qq-call/restore-window")
async def qq_call_restore_window() -> dict[str, Any]:
    """Restore NTQQ main window from system tray (for testing/diagnostics without dialing)."""
    def _run() -> dict[str, Any]:
        import ctypes, ctypes.wintypes as wt
        import uiautomation as auto
        from qq_audio_bridge import _find_or_restore_ntqq_main

        user32 = ctypes.windll.user32
        user32.FindWindowExW.argtypes = [wt.HWND, wt.HWND, wt.LPCWSTR, wt.LPCWSTR]
        user32.FindWindowExW.restype = wt.HWND
        user32.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
        user32.IsWindowVisible.argtypes = [wt.HWND]
        user32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
        with auto.UIAutomationInitializerInThread():
            win, hwnd = _find_or_restore_ntqq_main(auto)
            if not win or not hwnd:
                cw = []
                h = 0
                while True:
                    h = user32.FindWindowExW(None, h, "Chrome_WidgetWin_1", None)
                    if not h:
                        break
                    b = ctypes.create_unicode_buffer(128)
                    user32.GetWindowTextW(h, b, 128)
                    if b.value:
                        r = wt.RECT()
                        user32.GetWindowRect(h, ctypes.byref(r))
                        cw.append({"hwnd": int(h), "vis": bool(user32.IsWindowVisible(h)), "title": b.value[:40], "w": r.right - r.left, "h": r.bottom - r.top})
                return {"ok": False, "error": "not_found", "chromeWins": cw}
            r = wt.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(r))
            return {"ok": True, "hwnd": int(hwnd), "rect": [r.left, r.top, r.right - r.left, r.bottom - r.top]}

    return await asyncio.to_thread(_run)


@app.post("/api/qq-call/dial")
async def qq_call_dial(req: QQCallDialRequest) -> dict[str, Any]:
    """Use the local owner binding only when a target was omitted."""
    if not req.target.strip():
        try:
            owner = json.loads((DAUGHTER_HOME / "private-identity.json").read_text("utf8"))["qqOwnerId"]
            if not isinstance(owner, str) or not owner.isascii() or not owner.isdigit() or not 5 <= len(owner) <= 12:
                raise ValueError("invalid binding")
            req.target = owner
        except (OSError, KeyError, TypeError, ValueError):
            raise HTTPException(status_code=400, detail="No QQ recipient configured") from None
    if req.dryRun:
        return await asyncio.to_thread(dial_ntqq_contact, req.target, True)
    if qq_bridge is not None:
        return await asyncio.to_thread(qq_bridge.dial, req.target)
    return await asyncio.to_thread(dial_ntqq_contact, req.target)


async def notify_brain_session(
    action: str,
    summary: str = "",
    duration_sec: Optional[int] = None,
    ended_by: str = "user",
    peer: str = "爸",
    direction: str = "inbound",
) -> tuple[str, Optional[dict[str, Any]]]:
    try:
        payload: dict[str, Any] = {
            "action": action,
            "summary": summary,
            "peer": peer,
            "direction": direction,
        }
        if duration_sec is not None:
            payload["durationSec"] = duration_sec
        if action == "end":
            payload["endedBy"] = ended_by
        timeout = 30.0 if action == "start" else 5.0
        async with httpx.AsyncClient(timeout=timeout, trust_env=False) as client:
            resp = await client.post(
                f"{BRAIN_URL}/api/voice/session",
                headers=_brain_headers(),
                json=payload,
            )
            if resp.status_code == 200:
                data = resp.json()
                return str(data.get("reply", "")).strip(), data.get("emotion")
    except Exception:
        pass
    return "", None


async def ask_brain(user_text: str, mode: str = "message", speaker: str = "爸") -> tuple[str, Optional[dict[str, Any]]]:
    """Send user utterance to Solaris DSH plugin and return (reply_text, emotion_snapshot)."""
    try:
        async with httpx.AsyncClient(timeout=45.0, trust_env=False) as client:
            resp = await client.post(
                f"{BRAIN_URL}/api/voice/turn",
                headers=_brain_headers(),
                json={"text": user_text, "speaker": speaker or "对方", "mode": mode},
            )
            if resp.status_code == 200:
                data = resp.json()
                return str(data.get("reply", "")).strip(), data.get("emotion")
            return f"（主会话返回 HTTP {resp.status_code}）", None
    except Exception as exc:
        return f"（主会话暂时没连上：{str(exc)[:40]}）", None


async def ask_brain_stream(
    user_text: str,
    mode: str,
    speaker: str,
    on_delta: Callable[[str], None],
    cancel_ev: threading.Event,
) -> tuple[str, Optional[dict[str, Any]]]:
    """Stream text deltas from DSH /api/voice/turn-stream so TTS can start on the first clause."""
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=5.0, read=45.0, write=10.0, pool=5.0), trust_env=False) as client:
            async with client.stream(
                "POST",
                f"{BRAIN_URL}/api/voice/turn-stream",
                headers=_brain_headers(),
                json={"text": user_text, "speaker": speaker or "对方", "mode": mode},
            ) as resp:
                if resp.status_code in (404, 501):
                    # Backwards-compatible fallback before DSH reloads
                    reply, emotion = await ask_brain(user_text, mode=mode, speaker=speaker)
                    if reply and not cancel_ev.is_set():
                        on_delta(reply)
                    return reply, emotion
                if resp.status_code != 200:
                    return f"（主会话返回 HTTP {resp.status_code}）", None
                accumulated: list[str] = []
                final_reply = ""
                final_emotion: Optional[dict[str, Any]] = None
                async for raw_line in resp.aiter_lines():
                    if cancel_ev.is_set():
                        break
                    line = raw_line.strip()
                    if not line:
                        continue
                    try:
                        ev = json.loads(line)
                    except Exception:
                        continue
                    etype = ev.get("type")
                    if etype == "delta":
                        piece = str(ev.get("text") or "")
                        if piece:
                            accumulated.append(piece)
                            on_delta(piece)
                    elif etype == "done":
                        final_reply = str(ev.get("reply") or "").strip()
                        final_emotion = ev.get("emotion")
                if not final_reply and accumulated:
                    final_reply = "".join(accumulated).strip()
                return final_reply, final_emotion
    except Exception as exc:
        return f"（主会话暂时没连上：{str(exc)[:40]}）", None


@app.websocket("/ws/events")
async def ws_events(ws: WebSocket) -> None:
    """Dedicated real-time event stream for Live2D and external observers."""
    await hub.register(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        hub.unregister(ws)


@app.websocket("/ws/call")
async def ws_call(ws: WebSocket) -> None:
    """
    Bidirectional real-time voice call WebSocket.
    Client -> Server:
      - binary: 16kHz mono Int16 PCM frames
      - json: {"type": "interrupt"} | {"type": "style", "style": "cute"|"gentle"} | {"type": "text", "text": "..."}
    Server -> Client:
      - binary: 24kHz mono Int16 PCM TTS chunks
      - json: {"type": "state"|"transcript"|"rms"|"interrupt"|"metrics"|"style"|"emotion", ...}
    """
    global active_calls
    if asr_engine is None or tts_engine is None:
        await ws.close(code=1013, reason="Engines still loading")
        return

    await ws.accept()
    in_live_call = False
    hung_up = False
    call_direction = "inbound"
    call_peer = "爸"
    call_started_at = 0.0
    last_activity_at = time.monotonic()
    silence_nudges = 0
    silence_task: Optional[asyncio.Task[None]] = None

    vad = asr_engine.create_vad()
    vad_buf = np.empty(0, dtype=np.float32)
    VAD_WINDOW = 512
    last_mic_rms_at = 0.0
    current_cancel = threading.Event()
    reply_task: Optional[asyncio.Task[None]] = None
    transcript_log: list[str] = []
    speaking = False
    opening_done = asyncio.Event()
    opening_done.set()

    async def send_json_safe(payload: dict[str, Any]) -> None:
        try:
            await ws.send_json(payload)
        except Exception:
            pass
        await hub.emit(payload)

    async def speak_reply(reply_text: str, emotion: Optional[dict[str, Any]], asr_ms: float, brain_ms: float, cancel_ev: threading.Event) -> None:
        nonlocal speaking, last_activity_at
        if cancel_ev.is_set() or not reply_text:
            await send_json_safe({"type": "state", "state": "listening", "ts": time.time()})
            return
        transcript_log.append(f"索拉里斯：{reply_text}")
        if emotion is not None:
            await send_json_safe({"type": "emotion", "emotion": emotion, "ts": time.time()})
        await send_json_safe({
            "type": "transcript",
            "role": "assistant",
            "text": reply_text,
            "brainMs": round(brain_ms, 1),
            "ts": time.time(),
        })
        sentences = split_sentences(reply_text)
        if not sentences:
            await send_json_safe({"type": "state", "state": "listening", "ts": time.time()})
            return
        speaking = True
        await send_json_safe({"type": "state", "state": "speaking", "ts": time.time()})
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[Optional[Any]] = asyncio.Queue()

        def _tts_worker() -> None:
            try:
                if type(tts_engine).__name__ == "BreezeTTS2Engine":
                    full_clean = " ".join(sentences)
                    for chunk in tts_engine.stream_synthesize(full_clean, cancel_event=cancel_ev, emotion=emotion):
                        if cancel_ev.is_set():
                            break
                        loop.call_soon_threadsafe(queue.put_nowait, chunk)
                else:
                    for sent in sentences:
                        if cancel_ev.is_set():
                            break
                        for chunk in tts_engine.stream_synthesize(sent, cancel_event=cancel_ev, emotion=emotion):
                            if cancel_ev.is_set():
                                break
                            loop.call_soon_threadsafe(queue.put_nowait, chunk)
            finally:
                loop.call_soon_threadsafe(queue.put_nowait, None)

        worker_fut = loop.run_in_executor(None, _tts_worker)
        first_chunk_reported = False
        try:
            while True:
                chunk = await queue.get()
                if chunk is None or cancel_ev.is_set():
                    break
                if not first_chunk_reported and chunk.first_chunk_ms is not None:
                    first_chunk_reported = True
                    await send_json_safe({
                        "type": "metrics",
                        "asrMs": round(asr_ms, 1),
                        "brainMs": round(brain_ms, 1),
                        "ttsFirstChunkMs": round(chunk.first_chunk_ms, 1),
                        "ts": time.time(),
                    })
                await send_json_safe({"type": "rms", "value": round(chunk.rms, 4), "ts": time.time()})
                await ws.send_bytes(chunk.pcm16)
        finally:
            await worker_fut
            speaking = False
            last_activity_at = time.monotonic()
            await send_json_safe({"type": "rms", "value": 0.0, "ts": time.time()})
            if not cancel_ev.is_set():
                await send_json_safe({"type": "state", "state": "listening", "ts": time.time()})

    async def silence_watcher() -> None:
        """Adaptive call heartbeat: 15s -> 30s -> 60s -> 120s (repeats every 120s; resets when user speaks)."""
        nonlocal silence_nudges, reply_task, last_activity_at
        intervals = [15, 30, 60, 120]
        try:
            while in_live_call:
                await asyncio.sleep(2.0)
                if not in_live_call or speaking or (reply_task is not None and not reply_task.done()):
                    last_activity_at = time.monotonic()
                    continue
                wait_sec = intervals[min(silence_nudges, len(intervals) - 1)]
                silent_for = time.monotonic() - last_activity_at
                if silent_for >= wait_sec:
                    silence_nudges += 1
                    last_activity_at = time.monotonic()
                    total_sec = int(max(1, time.monotonic() - call_started_at)) if call_started_at > 0 else int(silent_for)
                    reply_task = asyncio.create_task(handle_call_heartbeat(int(silent_for), total_sec))
        except asyncio.CancelledError:
            pass

    async def handle_call_heartbeat(silent_sec: int, total_sec: int) -> None:
        nonlocal current_cancel
        current_cancel = threading.Event()
        cancel_ev = current_cancel
        t0 = time.perf_counter()
        reply_text, emotion = await ask_brain(f"__call_heartbeat__:{silent_sec}:{total_sec}", mode="call", speaker=call_peer)
        brain_ms = (time.perf_counter() - t0) * 1000.0
        await deliver_reply_with_controls(reply_text, emotion, 0.0, brain_ms, cancel_ev)

    async def greet_on_call_start() -> None:
        nonlocal current_cancel, last_activity_at
        current_cancel = threading.Event()
        cancel_ev = current_cancel
        await send_json_safe({"type": "state", "state": "thinking", "ts": time.time()})
        t0 = time.perf_counter()
        try:
            reply_text, emotion = await notify_brain_session("start", peer=call_peer, direction=call_direction)
        finally:
            opening_done.set()
        brain_ms = (time.perf_counter() - t0) * 1000.0
        last_activity_at = time.monotonic()
        await speak_reply(reply_text, emotion, 0.0, brain_ms, cancel_ev)

    async def enter_live_call() -> None:
        nonlocal in_live_call, call_started_at, last_activity_at, silence_nudges, silence_task, reply_task
        global active_calls
        if not in_live_call:
            in_live_call = True
            call_started_at = time.monotonic()
            last_activity_at = call_started_at
            silence_nudges = 0
            active_calls += 1
            opening_done.clear()
            reply_task = asyncio.create_task(greet_on_call_start())
            silence_task = asyncio.create_task(silence_watcher())

    async def leave_live_call(ended_by: str = "user") -> None:
        nonlocal in_live_call, silence_task
        global active_calls
        if silence_task is not None and not silence_task.done():
            silence_task.cancel()
            try:
                await silence_task
            except (asyncio.CancelledError, Exception):
                pass
        silence_task = None
        if in_live_call:
            in_live_call = False
            active_calls = max(0, active_calls - 1)
            dur = int(max(1, time.monotonic() - call_started_at)) if call_started_at > 0 else 1
            summary = "\n".join(transcript_log[-12:])
            await notify_brain_session("end", summary, duration_sec=dur, ended_by=ended_by, peer=call_peer, direction=call_direction)

    async def deliver_reply_with_controls(
        reply_text: str,
        emotion: Optional[dict[str, Any]],
        asr_ms: float,
        brain_ms: float,
        cancel_ev: threading.Event,
    ) -> None:
        nonlocal last_activity_at, hung_up
        wants_hangup = bool(re.search(r"[\[【]\s*挂断\s*[\]】]", reply_text))
        spoken = re.sub(r"[\[【]\s*挂断\s*[\]】]", "", reply_text).strip()
        cleaned = re.sub(r"[\s\[\]【】()（）.。…]+", "", spoken)
        if cleaned and cleaned != "沉默":
            await speak_reply(spoken, emotion, asr_ms, brain_ms, cancel_ev)
        else:
            if emotion is not None:
                await send_json_safe({"type": "emotion", "emotion": emotion, "ts": time.time()})
            last_activity_at = time.monotonic()
        if wants_hangup and in_live_call and not cancel_ev.is_set():
            hung_up = True
            await send_json_safe({"type": "hangup", "by": "solaris", "ts": time.time()})
            await leave_live_call(ended_by="solaris")

    async def cancel_current_reply(target_task: Optional[asyncio.Task[None]] = None) -> None:
        nonlocal reply_task, speaking
        current_cancel.set()
        task_to_cancel = target_task if target_task is not None else reply_task
        me = asyncio.current_task()
        if task_to_cancel is not None and task_to_cancel is not me and not task_to_cancel.done():
            task_to_cancel.cancel()
            try:
                await task_to_cancel
            except (asyncio.CancelledError, Exception):
                pass
        if task_to_cancel is reply_task:
            reply_task = None
        speaking = False
        await send_json_safe({"type": "interrupt", "ts": time.time()})

    async def handle_utterance(
        user_text: str,
        asr_ms: float,
        mode: str,
        prev_task: Optional[asyncio.Task[None]] = None,
    ) -> None:
        nonlocal current_cancel, last_activity_at, silence_nudges, speaking, hung_up
        # If user speaks right after call connects before greeting finishes, yield immediately
        # instead of blocking up to 6s on opening_done.
        if mode == "call" and not opening_done.is_set():
            opening_done.set()
        await cancel_current_reply(prev_task)
        current_cancel = threading.Event()
        cancel_ev = current_cancel
        last_activity_at = time.monotonic()
        silence_nudges = 0

        transcript_log.append(f"{call_peer}：{user_text}")
        await send_json_safe({
            "type": "transcript",
            "role": "user",
            "text": user_text,
            "asrMs": round(asr_ms, 1),
            "ts": time.time(),
        })
        await send_json_safe({"type": "state", "state": "thinking", "ts": time.time()})

        t_brain = time.perf_counter()
        loop = asyncio.get_running_loop()
        clause_q: thread_queue.Queue[Optional[str]] = thread_queue.Queue()
        pcm_q: asyncio.Queue[Optional[Any]] = asyncio.Queue()
        stream_buf = ""
        first_clause_sent = False
        first_clause_ms: Optional[float] = None
        any_clause_queued = False

        def _enqueue_clause(raw_clause: str) -> None:
            nonlocal first_clause_sent, first_clause_ms, any_clause_queued
            spoken = _CTRL_TAG_RE.sub("", raw_clause).strip()
            cleaned = re.sub(r"[\s\[\]【】()（）.。…]+", "", spoken)
            if not cleaned or cleaned == "沉默":
                return
            if not first_clause_sent:
                first_clause_sent = True
                first_clause_ms = (time.perf_counter() - t_brain) * 1000.0
            any_clause_queued = True
            clause_q.put(spoken)

        def _on_delta(piece: str) -> None:
            nonlocal stream_buf
            if cancel_ev.is_set():
                return
            stream_buf += piece
            ready, stream_buf = _pop_ready_clauses(stream_buf, not first_clause_sent)
            for c in ready:
                _enqueue_clause(c)

        def _stream_tts_worker() -> None:
            try:
                while not cancel_ev.is_set():
                    item = clause_q.get()
                    if item is None or cancel_ev.is_set():
                        break
                    for chunk in tts_engine.stream_synthesize(item, cancel_event=cancel_ev, emotion=None):
                        if cancel_ev.is_set():
                            break
                        loop.call_soon_threadsafe(pcm_q.put_nowait, chunk)
            finally:
                loop.call_soon_threadsafe(pcm_q.put_nowait, None)

        async def _pcm_sender() -> None:
            nonlocal speaking, last_activity_at
            first_audio_sent = False
            try:
                while True:
                    chunk = await pcm_q.get()
                    if chunk is None or cancel_ev.is_set():
                        break
                    if not first_audio_sent:
                        first_audio_sent = True
                        speaking = True
                        await send_json_safe({"type": "state", "state": "speaking", "ts": time.time()})
                        total_first_ms = (time.perf_counter() - t_brain) * 1000.0
                        tts_first_ms = chunk.first_chunk_ms or 0.0
                        print(
                            f"[VoiceLatency] asr={asr_ms:.0f}ms firstClause={first_clause_ms or 0:.0f}ms "
                            f"ttsFirst={tts_first_ms:.0f}ms totalFirstAudio={total_first_ms:.0f}ms",
                            flush=True,
                        )
                        await send_json_safe({
                            "type": "metrics",
                            "asrMs": round(asr_ms, 1),
                            "brainMs": round(first_clause_ms if first_clause_ms is not None else total_first_ms, 1),
                            "ttsFirstChunkMs": round(tts_first_ms, 1),
                            "ts": time.time(),
                        })
                    await send_json_safe({"type": "rms", "value": round(chunk.rms, 4), "ts": time.time()})
                    await ws.send_bytes(chunk.pcm16)
            finally:
                speaking = False
                last_activity_at = time.monotonic()
                await send_json_safe({"type": "rms", "value": 0.0, "ts": time.time()})

        tts_fut = loop.run_in_executor(None, _stream_tts_worker)
        sender_task = asyncio.create_task(_pcm_sender())
        reply_text = ""
        emotion: Optional[dict[str, Any]] = None
        try:
            reply_text, emotion = await ask_brain_stream(user_text, mode=mode, speaker=call_peer, on_delta=_on_delta, cancel_ev=cancel_ev)
            brain_ms = (time.perf_counter() - t_brain) * 1000.0
            if not cancel_ev.is_set():
                # Flush remaining tail text (or full reply if no delta was streamed)
                if stream_buf.strip():
                    _enqueue_clause(stream_buf.strip())
                    stream_buf = ""
                elif not any_clause_queued and reply_text:
                    _enqueue_clause(reply_text)
        finally:
            clause_q.put(None)
            await tts_fut
            await sender_task

        if cancel_ev.is_set():
            return
        wants_hangup = bool(re.search(r"[\[【]\s*挂断\s*[\]】]", reply_text))
        spoken_full = _CTRL_TAG_RE.sub("", reply_text).strip()
        if spoken_full:
            transcript_log.append(f"索拉里斯：{spoken_full}")
            await send_json_safe({
                "type": "transcript",
                "role": "assistant",
                "text": spoken_full,
                "brainMs": round(brain_ms, 1),
                "ts": time.time(),
            })
        if emotion is not None:
            await send_json_safe({"type": "emotion", "emotion": emotion, "ts": time.time()})
        last_activity_at = time.monotonic()
        await send_json_safe({"type": "state", "state": "listening", "ts": time.time()})
        if wants_hangup and in_live_call and not cancel_ev.is_set():
            hung_up = True
            await send_json_safe({"type": "hangup", "by": "solaris", "ts": time.time()})
            await leave_live_call(ended_by="solaris")

    await send_json_safe({
        "type": "ready",
        "sampleRateIn": SAMPLE_RATE,
        "sampleRateOut": tts_engine.sample_rate,
        "style": tts_engine.current_style,
        "ts": time.time(),
    })
    await send_json_safe({"type": "state", "state": "listening", "ts": time.time()})

    try:
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if msg.get("bytes") is not None:
                if hung_up:
                    continue
                await enter_live_call()
                samples = pcm16_to_float32(msg["bytes"])
                if samples.size == 0:
                    continue
                rms = compute_rms(samples)
                now_t = time.perf_counter()
                if not speaking and now_t - last_mic_rms_at >= 0.06:
                    last_mic_rms_at = now_t
                    await send_json_safe({"type": "rms", "value": round(rms, 4), "ts": time.time()})
                vad_buf = np.concatenate([vad_buf, samples])
                while vad_buf.size >= VAD_WINDOW:
                    frame = vad_buf[:VAD_WINDOW]
                    vad_buf = vad_buf[VAD_WINDOW:]
                    vad.accept_waveform(frame)
                    # Barge-in: if user starts speaking loudly while Solaris is talking
                    if speaking and vad.is_speech_detected() and compute_rms(frame) > 0.03:
                        await cancel_current_reply()
                    while not vad.empty():
                        # IMPORTANT: copy samples BEFORE vad.pop() (sherpa-onnx 2.x frees front on pop)
                        seg_samples = np.array(vad.front.samples, dtype=np.float32, copy=True)
                        vad.pop()
                        since_call_start = (time.monotonic() - call_started_at) if call_started_at > 0 else 99.0
                        min_seg_sec = 0.60 if since_call_start < 1.2 else 0.35
                        if seg_samples.size < int(SAMPLE_RATE * min_seg_sec):
                            continue
                        seg_sec = seg_samples.size / SAMPLE_RATE
                        seg_rms = compute_rms(seg_samples)
                        text, asr_ms = await asyncio.to_thread(asr_engine.transcribe, seg_samples)
                        if _is_asr_noise_hallucination(text, seg_sec, seg_rms, since_call_start):
                            print(
                                f"[ASR] filtered noise len={seg_sec:.2f}s rms={seg_rms:.4f} text={text!r} ({asr_ms:.1f}ms)",
                                flush=True,
                            )
                            continue
                        print(f"[ASR] len={seg_sec:.2f}s text={text!r} ({asr_ms:.1f}ms)", flush=True)
                        if text:
                            # Do not cancel an in-flight thinking reply on short check-ins like "听到吗?" / "Hello"
                            if (
                                not speaking
                                and reply_task is not None
                                and not reply_task.done()
                                and opening_done.is_set()
                                and _is_thinking_check_in(text)
                            ):
                                print(f"[ASR] kept in-flight reply (ignored thinking check-in: {text!r})", flush=True)
                                continue
                            prev = reply_task
                            reply_task = asyncio.create_task(handle_utterance(text, asr_ms, "call", prev))
            elif msg.get("text") is not None:
                try:
                    data = json.loads(msg["text"])
                except Exception:
                    continue
                mtype = data.get("type")
                if mtype == "mode":
                    if data.get("mode") == "call":
                        if isinstance(data.get("direction"), str) and data["direction"] in ("inbound", "outbound"):
                            call_direction = data["direction"]
                        if isinstance(data.get("peer"), str) and data["peer"].strip():
                            call_peer = data["peer"].strip()
                        await enter_live_call()
                    else:
                        await leave_live_call()
                elif mtype == "interrupt":
                    await cancel_current_reply()
                    await send_json_safe({"type": "state", "state": "listening", "ts": time.time()})
                elif mtype == "style" and isinstance(data.get("style"), str):
                    try:
                        st = await asyncio.to_thread(tts_engine.set_style, data["style"])
                        await send_json_safe({"type": "style", "style": st, "ts": time.time()})
                    except ValueError as e:
                        await send_json_safe({"type": "error", "message": str(e), "ts": time.time()})
                elif mtype == "text" and isinstance(data.get("text"), str) and data["text"].strip():
                    mode = "call" if in_live_call else "message"
                    reply_task = asyncio.create_task(handle_utterance(data["text"].strip(), 0.0, mode))
    except WebSocketDisconnect:
        pass
    finally:
        await cancel_current_reply()
        await leave_live_call()
        await hub.emit({"type": "state", "state": "idle", "ts": time.time()})


if __name__ == "__main__":
    import sys
    import uvicorn

    # Under pythonw.exe (windowless background mode), sys.stdout/stderr may be None.
    if sys.stdout is None or sys.stderr is None or os.environ.get("SOLARIS_VOICE_LOG"):
        log_path = ROOT / ".runtime" / "voice-sidecar.log"
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_fh = open(log_path, "a", encoding="utf-8", buffering=1)
        if sys.stdout is None or os.environ.get("SOLARIS_VOICE_LOG"):
            sys.stdout = log_fh
        if sys.stderr is None or os.environ.get("SOLARIS_VOICE_LOG"):
            sys.stderr = log_fh

    uvicorn.run(app, host="127.0.0.1", port=VOICE_PORT, log_level="info", use_colors=False)
