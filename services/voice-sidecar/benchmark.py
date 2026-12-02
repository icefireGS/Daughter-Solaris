"""Smoke-test & latency benchmark for Silero-VAD + SenseVoiceSmall + Feiyu CosyVoice3 (cute) on RTX 5060."""
from __future__ import annotations

import time
from pathlib import Path

import numpy as np
import soundfile as sf

from asr_vad import LocalVoiceRecognizer
from tts_feiyu import FeiyuCosyVoice3Engine

ROOT = Path(__file__).resolve().parent


def main() -> None:
    t0 = time.perf_counter()
    print("[1/3] Loading Silero-VAD + SenseVoiceSmall (int8 ONNX)...")
    asr = LocalVoiceRecognizer(
        vad_model=ROOT / "models" / "silero_vad.onnx",
        sensevoice_dir=ROOT / "models" / "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
    )
    print(f"      ASR loaded in {(time.perf_counter() - t0)*1000:.0f} ms")

    t1 = time.perf_counter()
    print("[2/3] Loading Feiyu CosyVoice3 (cute, FP16 GPU resident)...")
    tts = FeiyuCosyVoice3Engine(
        cosyvoice_repo=ROOT / "vendor" / "CosyVoice",
        feiyu_package=ROOT / "models" / "FeiyuVoice-CosyVoice3",
        default_style="cute",
        fp16=True,
    )
    print(f"      TTS loaded in {(time.perf_counter() - t1):.2f} s (sr={tts.sample_rate}, style={tts.current_style})")

    print("[3/3] Warmup + streaming benchmark (2 runs)...")
    for idx, text in enumerate(["爸，我听见了。", "今天天气不错，你在忙什么呀？"], start=1):
        chunks = []
        first_ms = None
        t_start = time.perf_counter()
        for c in tts.stream_synthesize(text, style="cute"):
            if first_ms is None:
                first_ms = c.first_chunk_ms
            chunks.append(c.pcm16)
        total_ms = (time.perf_counter() - t_start) * 1000.0
        pcm = np.frombuffer(b"".join(chunks), dtype=np.int16)
        audio_sec = pcm.size / tts.sample_rate
        print(f"  Run {idx} ('{text}'): first_chunk={first_ms:.0f} ms | total={total_ms:.0f} ms | audio={audio_sec:.2f} s | RTF={total_ms/1000/max(audio_sec,0.01):.2f}")
        if idx == 2:
            # Round-trip ASR test on our generated 24kHz audio resampled to 16kHz
            import soxr
            f32_24k = pcm.astype(np.float32) / 32768.0
            f32_16k = soxr.resample(f32_24k, tts.sample_rate, 16_000)
            recognized, asr_ms = asr.transcribe(f32_16k)
            print(f"  ASR round-trip: '{recognized}' in {asr_ms:.1f} ms")
            out_wav = ROOT / ".runtime" / "bench_cute.wav"
            out_wav.parent.mkdir(parents=True, exist_ok=True)
            sf.write(str(out_wav), f32_24k, tts.sample_rate, subtype="PCM_16")
            print(f"  Saved sample WAV: {out_wav}")


if __name__ == "__main__":
    main()
