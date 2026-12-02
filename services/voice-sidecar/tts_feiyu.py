"""Resident GPU Feiyu CosyVoice3 streaming TTS engine (default style: cute)."""
from __future__ import annotations

import json
import os
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator, Optional

import numpy as np


@dataclass
class TtsChunk:
    pcm16: bytes
    sample_rate: int
    rms: float
    duration_ms: float
    first_chunk_ms: Optional[float] = None


class FeiyuCosyVoice3Engine:
    """Keeps Feiyu CosyVoice3 resident in RTX GPU VRAM for low-latency streaming synthesis."""

    def __init__(
        self,
        cosyvoice_repo: Path,
        feiyu_package: Path,
        default_style: str = "cute",
        fp16: bool = True,
    ) -> None:
        self.cosyvoice_repo = cosyvoice_repo.resolve()
        self.feiyu_package = feiyu_package.resolve()
        self.default_style = default_style
        self.fp16 = fp16

        manifest_path = self.feiyu_package / "manifest.json"
        if not manifest_path.exists():
            raise FileNotFoundError(f"FeiyuVoice manifest.json not found: {manifest_path}")
        self.manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.styles: dict[str, dict] = dict(self.manifest["styles"])
        # Register Solaris custom tuned preset if present (base llm.pt + mild F0/formant reference)
        solaris_ref = self.feiyu_package / "references" / "solaris_mild.wav"
        if solaris_ref.exists() and "cute" in self.styles:
            self.styles["solaris"] = {
                "llm_checkpoint": f"{self.manifest['base_model_dir']}/llm.pt",
                "reference_audio": "references/solaris_mild.wav",
                "reference_text": self.styles["cute"]["reference_text"],
            }
        if default_style not in self.styles:
            self.default_style = "solaris" if "solaris" in self.styles else self.manifest.get("default_style", next(iter(self.styles)))

        self.current_style: str = ""
        self.sample_rate: int = 24_000
        self._lock = threading.Lock()
        self._voice = None
        self._torch = None
        self._set_seed = None
        self._load_model()

    def _load_model(self) -> None:
        os.environ.setdefault("HF_HUB_OFFLINE", "1")
        os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
        os.environ.setdefault("OMP_NUM_THREADS", "4")

        matcha_path = str(self.cosyvoice_repo / "third_party" / "Matcha-TTS")
        repo_str = str(self.cosyvoice_repo)
        for p in (matcha_path, repo_str):
            if p not in sys.path:
                sys.path.insert(0, p)

        import onnxruntime as ort
        import soundfile as sf
        import torch
        import torchaudio

        # torchaudio 2.11+ removed the soundfile backend in favor of torchcodec;
        # shim torchaudio.load with soundfile so CosyVoice's load_wav works cleanly on Windows.
        def _sf_load(uri, *args, **kwargs):
            data, sr = sf.read(str(uri), dtype="float32", always_2d=True)
            return torch.from_numpy(data.T.copy()), int(sr)

        torchaudio.load = _sf_load

        from cosyvoice.cli.cosyvoice import AutoModel
        from cosyvoice.utils.common import set_all_random_seed

        self._torch = torch
        self._set_seed = set_all_random_seed

        # Force CPU ONNX sessions for campplus/speech_tokenizer just like feiyu_runtime/tts.py
        orig_session = ort.InferenceSession

        def cpu_session(path_or_bytes, sess_options=None, providers=None, **kwargs):
            return orig_session(
                path_or_bytes,
                sess_options=sess_options,
                providers=["CPUExecutionProvider"],
                **kwargs,
            )

        ort.InferenceSession = cpu_session
        try:
            base_dir = (self.feiyu_package / self.manifest["base_model_dir"]).resolve()
            use_fp16 = self.fp16 and torch.cuda.is_available()
            self._voice = AutoModel(
                model_dir=str(base_dir),
                fp16=use_fp16,
                load_trt=False,
                load_vllm=False,
            )
            self.sample_rate = int(getattr(self._voice, "sample_rate", 24_000))
        finally:
            ort.InferenceSession = orig_session

        self.set_style(self.default_style)
        # Warm up CUDA kernels once on startup so the first call turn avoids JIT compilation latency
        try:
            for _ in self.stream_synthesize("你好。", style=self.default_style):
                pass
        except Exception:
            pass

    def set_style(self, style: str) -> str:
        """Hot-swap between Feiyu styles ('cute' / 'gentle') while staying resident in VRAM."""
        if style not in self.styles:
            raise ValueError(f"Unknown style '{style}'. Available: {list(self.styles.keys())}")
        with self._lock:
            if style == self.current_style:
                return self.current_style
            selected = self.styles[style]
            checkpoint = (self.feiyu_package / selected["llm_checkpoint"]).resolve()
            state = self._torch.load(checkpoint, map_location="cpu", weights_only=True)
            self._voice.model.llm.load_state_dict(state, strict=True)
            del state
            if self.fp16 and self._torch.cuda.is_available():
                self._voice.model.llm.half()
            self._voice.model.llm.eval()
            # Pre-cache zero-shot speaker embedding & prompt audio features in memory for low latency
            params = self.manifest["inference"]
            ref_audio = str((self.feiyu_package / selected["reference_audio"]).resolve())
            prompt_text = params["prompt_prefix"] + selected["reference_text"]
            if hasattr(self._voice, "add_zero_shot_spk"):
                self._voice.add_zero_shot_spk(prompt_text, ref_audio, style)
            self.current_style = style
            return self.current_style

    def stream_synthesize(
        self,
        text: str,
        style: Optional[str] = None,
        cancel_event: Optional[threading.Event] = None,
        speed: Optional[float] = None,
    ) -> Iterator[TtsChunk]:
        """Yield 24kHz mono PCM16 chunks in real time. Supports instant cancellation (barge-in)."""
        clean = text.strip()
        if not clean:
            return
        target_style = style or self.current_style or self.default_style
        if target_style != self.current_style:
            self.set_style(target_style)

        selected = self.styles[self.current_style]
        params = self.manifest["inference"]
        ref_audio = str((self.feiyu_package / selected["reference_audio"]).resolve())
        prompt_text = params["prompt_prefix"] + selected["reference_text"]
        use_speed = float(speed if speed is not None else params.get("speed", 1.0))

        with self._lock:
            self._set_seed(params.get("seed", 1986))
            t0 = time.perf_counter()
            first = True
            with self._torch.inference_mode():
                use_cached_spk = hasattr(self._voice, "add_zero_shot_spk") and self.current_style in getattr(
                    self._voice.frontend, "spk2info", {}
                )
                gen = self._voice.inference_zero_shot(
                    clean,
                    "" if use_cached_spk else prompt_text,
                    "" if use_cached_spk else ref_audio,
                    zero_shot_spk_id=self.current_style if use_cached_spk else "",
                    stream=True,
                    speed=use_speed,
                    text_frontend=False,
                )
                for item in gen:
                    if cancel_event is not None and cancel_event.is_set():
                        break
                    wav = item["tts_speech"].detach().cpu().numpy()[0]
                    if wav.size == 0 or not np.isfinite(wav).all():
                        continue
                    peak = float(np.max(np.abs(wav)))
                    if peak > 0.98:
                        wav = wav * (0.98 / peak)
                    rms = float(np.sqrt(np.mean(np.square(wav, dtype=np.float32))))
                    pcm16 = (np.clip(wav, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()
                    duration_ms = (wav.size / self.sample_rate) * 1000.0
                    first_ms = (time.perf_counter() - t0) * 1000.0 if first else None
                    first = False
                    yield TtsChunk(
                        pcm16=pcm16,
                        sample_rate=self.sample_rate,
                        rms=min(1.0, rms),
                        duration_ms=duration_ms,
                        first_chunk_ms=first_ms,
                    )
