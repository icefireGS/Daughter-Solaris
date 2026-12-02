"""Local ultra-low-latency Silero-VAD + SenseVoiceSmall ASR via sherpa-onnx."""
from __future__ import annotations

import re
import time
from pathlib import Path
from typing import Optional

import numpy as np
import sherpa_onnx

SAMPLE_RATE = 16_000
_TAG_RE = re.compile(r"<\|[^|]+\|>")


class LocalVoiceRecognizer:
    """Wraps Silero-VAD (ONNX) + SenseVoiceSmall (int8 ONNX) for ~40-80ms Chinese ASR."""

    def __init__(
        self,
        vad_model: Path,
        sensevoice_dir: Path,
        num_threads: int = 4,
        vad_threshold: float = 0.38,
        min_silence_duration: float = 0.32,
        min_speech_duration: float = 0.16,
    ) -> None:
        if not vad_model.exists():
            raise FileNotFoundError(f"Silero VAD model not found: {vad_model}")
        model_onnx = sensevoice_dir / "model.int8.onnx"
        if not model_onnx.exists():
            model_onnx = sensevoice_dir / "model.onnx"
        tokens_txt = sensevoice_dir / "tokens.txt"
        if not model_onnx.exists() or not tokens_txt.exists():
            raise FileNotFoundError(f"SenseVoice model/tokens not found in: {sensevoice_dir}")

        self.vad_model = str(vad_model)
        self.vad_threshold = vad_threshold
        self.min_silence_duration = min_silence_duration
        self.min_speech_duration = min_speech_duration

        self.recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(model_onnx),
            tokens=str(tokens_txt),
            num_threads=num_threads,
            use_itn=True,
            debug=False,
            provider="cpu",
        )

    def create_vad(self) -> sherpa_onnx.VoiceActivityDetector:
        cfg = sherpa_onnx.VadModelConfig()
        cfg.silero_vad.model = self.vad_model
        cfg.silero_vad.threshold = self.vad_threshold
        cfg.silero_vad.min_silence_duration = self.min_silence_duration
        cfg.silero_vad.min_speech_duration = self.min_speech_duration
        cfg.silero_vad.max_speech_duration = 25.0
        cfg.sample_rate = SAMPLE_RATE
        return sherpa_onnx.VoiceActivityDetector(cfg, buffer_size_in_seconds=30.0)

    def transcribe(self, samples: np.ndarray) -> tuple[str, float]:
        """Transcribe float32 16kHz mono PCM array. Returns (clean_text, elapsed_ms)."""
        if samples.size == 0:
            return "", 0.0
        if samples.dtype != np.float32:
            samples = samples.astype(np.float32)
        t0 = time.perf_counter()
        stream = self.recognizer.create_stream()
        stream.accept_waveform(SAMPLE_RATE, samples)
        self.recognizer.decode_stream(stream)
        raw = (stream.result.text or "").strip()
        clean = _TAG_RE.sub("", raw).strip()
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        return clean, elapsed_ms


def pcm16_to_float32(pcm_bytes: bytes) -> np.ndarray:
    if not pcm_bytes:
        return np.empty(0, dtype=np.float32)
    return np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0


def compute_rms(samples: np.ndarray) -> float:
    if samples.size == 0:
        return 0.0
    val = float(np.sqrt(np.mean(np.square(samples, dtype=np.float32))))
    return min(1.0, val)
