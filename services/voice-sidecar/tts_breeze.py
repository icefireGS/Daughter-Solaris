"""Resident GPU Breeze-TTS-2.cpp streaming TTS engine (Vulkan + Q8_0 GGUF, ~3.3 GB VRAM)."""
from __future__ import annotations

import atexit
import io
import os
import subprocess
import threading
import time
from pathlib import Path
from typing import Iterator, Optional

import httpx
import numpy as np
import soundfile as sf

from tts_feiyu import TtsChunk

SOLARIS_CHILD_DESIGN_PROMPT = (
    "A 9-year-old Chinese girl speaking softly, clearly, and naturally with a light, "
    "bright, genuine childlike voice, calm and unhurried."
)
SOLARIS_ANCHOR_TEXT = "爸，我今天画了一张画，晚上还看了会儿窗外的月亮，现在想跟你说说话。"


def emotion_to_breeze_instruction(emotion: Optional[dict]) -> tuple[str, str]:
    """Map Solaris's live emotion snapshot to a Breeze TTS 2 delivery instruction."""
    if not isinstance(emotion, dict):
        return (
            "Speak softly and naturally at a normal, casual conversational pace like a young girl chatting with her dad, not reading aloud.",
            "neutral",
        )
    valence = float(emotion.get("valence", 0.0) or 0.0)
    energy = float(emotion.get("energy", 0.7) or 0.7)
    anxiety = float(emotion.get("anxiety", 0.1) or 0.1)
    irritation = float(emotion.get("irritation", 0.1) or 0.1)
    loneliness = float(emotion.get("loneliness", 0.1) or 0.1)

    if valence <= -0.35 or (valence <= -0.15 and loneliness >= 0.55):
        return (
            "Speak softly and quietly like a slightly downcast young girl talking naturally, gentle and restrained.",
            "low-mood",
        )
    if irritation >= 0.45:
        return (
            "Speak casually and briefly in a quiet, slightly sulky, natural young girl's tone.",
            "irritated",
        )
    if anxiety >= 0.45:
        return (
            "Speak quietly and cautiously at a natural conversational pace like a slightly nervous young girl.",
            "anxious",
        )
    if energy <= 0.35:
        return (
            "Speak softly in a relaxed, slightly sleepy young girl's conversational voice.",
            "tired",
        )
    if valence >= 0.45 and irritation < 0.3 and anxiety < 0.3:
        return (
            "Speak warmly and brightly at a lively, natural conversational pace like a happy young girl chatting.",
            "happy",
        )
    return (
        "Speak softly and naturally at a normal, casual conversational pace like a young girl chatting with her dad, not reading aloud.",
        "calm",
    )


class BreezeTTS2Engine:
    """Manages a windowless local breeze-server.exe process and streams 24kHz PCM16 audio."""

    def __init__(
        self,
        server_exe: Path,
        model_gguf: Path,
        voices_dir: Path,
        log_file: Path,
        port: int = 7791,
        default_style: str = "solaris",
    ) -> None:
        self.server_exe = server_exe.resolve()
        self.model_gguf = model_gguf.resolve()
        self.voices_dir = voices_dir.resolve()
        self.log_file = log_file.resolve()
        self.port = int(port)
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.sample_rate: int = 24_000
        self.styles: dict[str, dict] = {
            "solaris": {"mode": "voice", "voice_id": "solaris"},
            "child_design": {"mode": "design", "base_instruction": SOLARIS_CHILD_DESIGN_PROMPT},
        }
        self.default_style = default_style if default_style in self.styles else "solaris"
        self.current_style = self.default_style
        self._lock = threading.Lock()
        self._proc: Optional[subprocess.Popen] = None
        self._log_fh = None
        self._client = httpx.Client(trust_env=False, timeout=httpx.Timeout(connect=5.0, read=60.0, write=15.0, pool=5.0))

        self.voices_dir.mkdir(parents=True, exist_ok=True)
        self._start_server()
        self._ensure_solaris_voice()
        atexit.register(self.close)

    def _start_server(self) -> None:
        # Check if an existing breeze-server is already healthy on this port
        try:
            r = self._client.get(f"{self.base_url}/health", timeout=2.0)
            if r.status_code == 200:
                data = r.json()
                self.sample_rate = int(data.get("sample_rate", 24_000))
                print(f"[BreezeTTS2] reusing running breeze-server on {self.base_url} ({self.sample_rate}Hz)", flush=True)
                return
        except Exception:
            pass

        if not self.server_exe.exists():
            raise FileNotFoundError(f"breeze-server.exe not found: {self.server_exe}")
        if not self.model_gguf.exists():
            raise FileNotFoundError(f"Breeze GGUF model not found: {self.model_gguf}")

        self.log_file.parent.mkdir(parents=True, exist_ok=True)
        self._log_fh = open(self.log_file, "ab")
        cmd = [
            str(self.server_exe),
            str(self.model_gguf),
            "--host", "127.0.0.1",
            "--port", str(self.port),
            "--ws-port", str(self.port + 1),
            "--voices-dir", str(self.voices_dir),
            "--chunk-first", os.environ.get("BREEZE_CHUNK_FIRST", "1"),
            "--chunk-max", os.environ.get("BREEZE_CHUNK_MAX", "16"),
            "--split-chars", "240",
        ]
        creationflags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
        print(f"[BreezeTTS2] launching {' '.join(cmd)}", flush=True)
        self._proc = subprocess.Popen(
            cmd,
            cwd=str(self.server_exe.parent),
            stdout=self._log_fh,
            stderr=subprocess.STDOUT,
            creationflags=creationflags,
        )

        deadline = time.monotonic() + 90.0
        while time.monotonic() < deadline:
            if self._proc.poll() is not None:
                raise RuntimeError(f"breeze-server exited early with code {self._proc.returncode}; see {self.log_file}")
            try:
                r = self._client.get(f"{self.base_url}/health", timeout=2.0)
                if r.status_code == 200:
                    data = r.json()
                    self.sample_rate = int(data.get("sample_rate", 24_000))
                    print(f"[BreezeTTS2] ready on {self.base_url} (sr={self.sample_rate}Hz)", flush=True)
                    return
            except Exception:
                pass
            time.sleep(0.5)
        raise TimeoutError(f"breeze-server did not become ready within 90s; see {self.log_file}")

    def _ensure_solaris_voice(self) -> None:
        """Create and save a consistent child-girl anchor voice (`solaris.breeze`) on first run."""
        try:
            r = self._client.get(f"{self.base_url}/v1/voices", timeout=5.0)
            if r.status_code == 200:
                existing = {v.get("id") for v in r.json() if isinstance(v, dict)}
                if "solaris" in existing:
                    print("[BreezeTTS2] saved voice 'solaris' loaded", flush=True)
                    return
        except Exception:
            pass

        print("[BreezeTTS2] generating initial child anchor voice 'solaris' via Voice Design...", flush=True)
        resp = self._client.post(
            f"{self.base_url}/v1/audio/speech",
            data={
                "text": SOLARIS_ANCHOR_TEXT,
                "instruction": SOLARIS_CHILD_DESIGN_PROMPT,
                "cfg_scale": "1.5",
                "seed": os.environ.get("SOLARIS_BREEZE_SEED", "42"),
            },
            timeout=60.0,
        )
        resp.raise_for_status()
        pcm_bytes = resp.content
        if len(pcm_bytes) < 24_000:
            raise RuntimeError(f"Breeze anchor voice too short ({len(pcm_bytes)} bytes)")

        arr = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0
        wav_buf = io.BytesIO()
        sf.write(wav_buf, arr, self.sample_rate, format="WAV", subtype="PCM_16")
        wav_bytes = wav_buf.getvalue()
        # Keep a copy for user inspection/listening
        (self.voices_dir / "solaris_anchor.wav").write_bytes(wav_bytes)

        reg = self._client.post(
            f"{self.base_url}/v1/voices",
            files={"ref_audio": ("solaris_anchor.wav", wav_bytes, "audio/wav")},
            data={
                "ref_text": SOLARIS_ANCHOR_TEXT,
                "name": "solaris",
                "description": SOLARIS_CHILD_DESIGN_PROMPT,
            },
            timeout=30.0,
        )
        reg.raise_for_status()
        print(f"[BreezeTTS2] saved voice 'solaris' ({len(arr)/self.sample_rate:.2f}s anchor)", flush=True)

    def set_style(self, style: str) -> str:
        if style not in self.styles:
            raise ValueError(f"Unknown style '{style}'. Available: {list(self.styles.keys())}")
        self.current_style = style
        return self.current_style

    def close(self) -> None:
        if self._proc is not None and self._proc.poll() is None:
            try:
                self._proc.terminate()
                self._proc.wait(timeout=3.0)
            except Exception:
                try:
                    self._proc.kill()
                except Exception:
                    pass
        self._proc = None
        if self._log_fh is not None:
            try:
                self._log_fh.close()
            except Exception:
                pass
            self._log_fh = None

    def stream_synthesize(
        self,
        text: str,
        style: Optional[str] = None,
        cancel_event: Optional[threading.Event] = None,
        speed: Optional[float] = None,
        emotion: Optional[dict] = None,
    ) -> Iterator[TtsChunk]:
        """Stream 24kHz mono PCM16 chunks in real time from breeze-server.exe."""
        clean = text.strip()
        if not clean:
            return
        target_style = style if (style and style in self.styles) else self.current_style
        delivery_cue, mood_tag = emotion_to_breeze_instruction(emotion)
        spec = self.styles[target_style]

        form: dict[str, str] = {
            "text": clean,
            "cfg_scale": os.environ.get("BREEZE_CFG_SCALE", "1.2"),
            "temperature": os.environ.get("BREEZE_TEMPERATURE", "0.65"),
            "seed": os.environ.get("BREEZE_SEED", "42"),
        }
        if spec["mode"] == "voice":
            form["voice_id"] = spec["voice_id"]
            form["instruction"] = delivery_cue
        else:
            form["instruction"] = f"{spec['base_instruction']} {delivery_cue}"

        with self._lock:
            t0 = time.perf_counter()
            first = True
            print(f"[BreezeTTS2] style={target_style} mood={mood_tag} text={clean[:40]!r}", flush=True)
            leftover = b""
            with self._client.stream("POST", f"{self.base_url}/v1/audio/speech", data=form) as resp:
                resp.raise_for_status()
                for raw in resp.iter_bytes(chunk_size=4800):  # ~100ms chunks @ 24kHz Int16
                    if cancel_event is not None and cancel_event.is_set():
                        break
                    if not raw:
                        continue
                    buf = leftover + raw
                    # Ensure even byte count for Int16 PCM
                    if len(buf) % 2 == 1:
                        leftover = buf[-1:]
                        buf = buf[:-1]
                    else:
                        leftover = b""
                    if not buf:
                        continue
                    wav = np.frombuffer(buf, dtype=np.int16).astype(np.float32) / 32768.0
                    # Gentle loudness boost (Breeze raw output sits around ~0.04 RMS) with soft peak protection
                    gain = float(os.environ.get("BREEZE_GAIN", "2.2"))
                    if gain != 1.0 and wav.size:
                        wav = np.clip(wav * gain, -0.96, 0.96)
                        buf = (wav * 32767.0).astype(np.int16).tobytes()
                    rms = float(np.sqrt(np.mean(np.square(wav, dtype=np.float32)))) if wav.size else 0.0
                    duration_ms = (wav.size / self.sample_rate) * 1000.0
                    first_ms = (time.perf_counter() - t0) * 1000.0 if first else None
                    if first and first_ms is not None:
                        print(f"[BreezeTTS2] first chunk {duration_ms:.0f}ms in {first_ms:.1f}ms", flush=True)
                    first = False
                    yield TtsChunk(
                        pcm16=buf,
                        sample_rate=self.sample_rate,
                        rms=min(1.0, rms),
                        duration_ms=duration_ms,
                        first_chunk_ms=first_ms,
                    )
