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


def emotion_to_instruct_and_speed(emotion: Optional[dict]) -> tuple[str, float, str]:
    """Map Solaris's live emotion snapshot to a CosyVoice3 instruct2 cue and speaking speed."""
    if not isinstance(emotion, dict):
        return (
            "You are a helpful assistant. 请用自然、平淡、安静、克制的日常语气说话，不要刻意活泼。<|endofprompt|>",
            0.96,
            "neutral",
        )
    valence = float(emotion.get("valence", 0.0) or 0.0)
    energy = float(emotion.get("energy", 0.7) or 0.7)
    anxiety = float(emotion.get("anxiety", 0.1) or 0.1)
    irritation = float(emotion.get("irritation", 0.1) or 0.1)
    loneliness = float(emotion.get("loneliness", 0.1) or 0.1)

    if valence <= -0.35 or (valence <= -0.15 and loneliness >= 0.55):
        return (
            "You are a helpful assistant. 请用低落、安静、声音偏轻、语速稍慢的语气说话，不要活泼。<|endofprompt|>",
            0.90,
            "low-mood",
        )
    if irritation >= 0.45:
        return (
            "You are a helpful assistant. 请用有点闷闷不乐、略带烦躁、简短平淡的语气说话，不要开心。<|endofprompt|>",
            0.96,
            "irritated",
        )
    if anxiety >= 0.45:
        return (
            "You are a helpful assistant. 请用略微紧张、小心翼翼、声音轻一点的语气说话。<|endofprompt|>",
            0.95,
            "anxious",
        )
    if energy <= 0.35:
        return (
            "You are a helpful assistant. 请用疲惫、慢一点、轻声的语气说话，不要亢奋。<|endofprompt|>",
            0.88,
            "tired",
        )
    if valence >= 0.45 and irritation < 0.3 and anxiety < 0.3:
        return (
            "You are a helpful assistant. 请用自然轻快、带着一点高兴的语气说话。<|endofprompt|>",
            1.02,
            "happy",
        )
    return (
        "You are a helpful assistant. 请用自然、平淡、安静、克制的日常语气说话，不要刻意活泼。<|endofprompt|>",
        0.96,
        "calm",
    )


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
            # Low-latency streaming tuning:
            # 1) token_hop_len=15 yields a 0.72s first chunk so chunk #2 (~0.65s with 4 flow steps)
            #    always arrives BEFORE chunk #1 finishes playing (zero stutter/underrun!).
            self._initial_token_hop = int(os.environ.get("SOLARIS_TOKEN_HOP", "15"))
            if hasattr(self._voice.model, "token_hop_len"):
                self._voice.model.token_hop_len = self._initial_token_hop
                self._voice.model.token_max_hop_len = int(os.environ.get("SOLARIS_TOKEN_MAX_HOP", "45"))
            # 2) 4 Flow Matching ODE steps (~55% faster per chunk, RTF ~0.58-0.68)
            flow_steps = int(os.environ.get("SOLARIS_FLOW_STEPS", "4"))
            if hasattr(self._voice.model, "flow") and hasattr(self._voice.model.flow, "decoder"):
                orig_dec_forward = self._voice.model.flow.decoder.forward

                def _fast_decoder_forward(*args, **kwargs):
                    if "n_timesteps" in kwargs:
                        kwargs["n_timesteps"] = min(int(kwargs["n_timesteps"]), flow_steps)
                    elif len(args) >= 3 and isinstance(args[2], int):
                        args = (*args[:2], min(args[2], flow_steps), *args[3:])
                    return orig_dec_forward(*args, **kwargs)

                self._voice.model.flow.decoder.forward = _fast_decoder_forward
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
            # Pre-cache speaker audio features (flow prompt tokens, mel feat, speaker embedding).
            # Note: CosyVoice's frontend_instruct2 reuses spk2info[id]['prompt_text'] when
            # zero_shot_spk_id is set, so we store a clean instruct prompt here (NEVER the
            # reference transcript, which would otherwise be spoken verbatim!) and update
            # prompt_text dynamically per utterance in stream_synthesize.
            ref_audio = str((self.feiyu_package / selected["reference_audio"]).resolve())
            default_instruct, _, _ = emotion_to_instruct_and_speed(None)
            if hasattr(self._voice, "add_zero_shot_spk"):
                self._voice.add_zero_shot_spk(default_instruct, ref_audio, style)
            self.current_style = style
            return self.current_style

    def stream_synthesize(
        self,
        text: str,
        style: Optional[str] = None,
        cancel_event: Optional[threading.Event] = None,
        speed: Optional[float] = None,
        emotion: Optional[dict] = None,
    ) -> Iterator[TtsChunk]:
        """Yield 24kHz mono PCM16 chunks in real time. Supports emotion-driven instruct2 tone and barge-in."""
        clean = text.strip()
        if not clean:
            return
        target_style = style or self.current_style or self.default_style
        if target_style != self.current_style:
            self.set_style(target_style)

        selected = self.styles[self.current_style]
        params = self.manifest["inference"]
        ref_audio = str((self.feiyu_package / selected["reference_audio"]).resolve())
        instruct, auto_speed, mood_tag = emotion_to_instruct_and_speed(emotion)
        use_speed = float(speed if speed is not None else auto_speed)

        with self._lock:
            # Reset token_hop_len before each utterance (CosyVoice3Model.tts mutates it upward per chunk!)
            if hasattr(self._voice.model, "token_hop_len"):
                self._voice.model.token_hop_len = getattr(self, "_initial_token_hop", 15)
            self._set_seed(params.get("seed", 42))
            t0 = time.perf_counter()
            first = True
            print(f"[TTS] style={self.current_style} mood={mood_tag} speed={use_speed:.2f} text={clean[:40]!r}", flush=True)
            with self._torch.inference_mode():
                spk2info = getattr(self._voice.frontend, "spk2info", {})
                use_cached_spk = hasattr(self._voice, "add_zero_shot_spk") and self.current_style in spk2info
                if use_cached_spk:
                    # Update cached prompt_text to the live emotion instruct so frontend_instruct2
                    # actually applies the emotion cue instead of speaking a stale prompt_text.
                    instruct_tok, instruct_len = self._voice.frontend._extract_text_token(instruct)
                    spk2info[self.current_style]["prompt_text"] = instruct_tok
                    spk2info[self.current_style]["prompt_text_len"] = instruct_len
                gen = self._voice.inference_instruct2(
                    clean,
                    instruct,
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
