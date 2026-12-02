"""Generate voice-tuning audition samples (pyworld F0/formant shift + CosyVoice3 base llm.pt / instruct2)."""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import numpy as np
import pyworld as pw
import soundfile as sf

ROOT = Path(__file__).resolve().parent
VENDOR = ROOT / "vendor" / "CosyVoice"
PKG = ROOT / "models" / "FeiyuVoice-CosyVoice3"
OUT_DIR = ROOT / ".runtime" / "voice_audition"


def shift_ref_audio(src_wav: Path, dst_wav: Path, semitones: float, formant_ratio: float) -> None:
    """Shift pitch (F0) and vocal-tract formant envelope using WORLD vocoder."""
    x, sr = sf.read(str(src_wav), dtype="float64")
    if x.ndim > 1:
        x = x.mean(axis=1)
    f0, t = pw.harvest(x, sr)
    sp = pw.cheaptrick(x, f0, t, sr)
    ap = pw.d4c(x, f0, t, sr)

    f0_shifted = f0 * (2.0 ** (semitones / 12.0))

    # Stretch spectral envelope along frequency axis to shorten vocal tract (raise formants)
    n_frames, n_bins = sp.shape
    old_idx = np.arange(n_bins, dtype=np.float64)
    src_idx = old_idx / formant_ratio
    sp_shifted = np.empty_like(sp)
    for i in range(n_frames):
        sp_shifted[i] = np.interp(src_idx, old_idx, sp[i], left=sp[i, 0], right=sp[i, -1])

    y = pw.synthesize(f0_shifted, sp_shifted, ap, sr)
    peak = float(np.max(np.abs(y))) if y.size else 0.0
    if peak > 0.95:
        y = y * (0.95 / peak)
    sf.write(str(dst_wav), y.astype(np.float32), sr, subtype="PCM_16")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((PKG / "manifest.json").read_text(encoding="utf-8"))
    cute = manifest["styles"]["cute"]
    src_ref = (PKG / cute["reference_audio"]).resolve()
    ref_text = cute["reference_text"]
    prompt_prefix = manifest["inference"]["prompt_prefix"]

    presets = [
        ("mild", 2.5, 1.10),
        ("mid", 4.0, 1.16),
        ("high", 5.5, 1.22),
    ]
    ref_paths: dict[str, Path] = {}
    for name, st, fr in presets:
        dst = OUT_DIR / f"ref_{name}.wav"
        shift_ref_audio(src_ref, dst, semitones=st, formant_ratio=fr)
        ref_paths[name] = dst
        print(f"Prepared reference {dst.name} (pitch +{st}st, formant x{fr})")

    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", OMP_NUM_THREADS="4")
    for p in (str(VENDOR / "third_party" / "Matcha-TTS"), str(VENDOR)):
        if p not in sys.path:
            sys.path.insert(0, p)

    import onnxruntime as ort
    import torch
    import torchaudio

    def _sf_load(uri, *args, **kwargs):
        data, sr = sf.read(str(uri), dtype="float32", always_2d=True)
        return torch.from_numpy(data.T.copy()), int(sr)

    torchaudio.load = _sf_load

    orig_session = ort.InferenceSession

    def cpu_session(path_or_bytes, sess_options=None, providers=None, **kwargs):
        return orig_session(path_or_bytes, sess_options=sess_options, providers=["CPUExecutionProvider"], **kwargs)

    ort.InferenceSession = cpu_session
    try:
        from cosyvoice.cli.cosyvoice import AutoModel
        from cosyvoice.utils.common import set_all_random_seed

        base_dir = (PKG / manifest["base_model_dir"]).resolve()
        print("Loading CosyVoice3 base model (llm.pt)...")
        voice = AutoModel(model_dir=str(base_dir), fp16=True, load_trt=False, load_vllm=False)
    finally:
        ort.InferenceSession = orig_session

    test_text = "爸，今天你下班早不早呀？我刚才画了一张新画，等你回来给你看。"
    instruct = "You are a helpful assistant. 请用清脆稚嫩、语速轻快带点天真感的童声说话。<|endofprompt|>"

    jobs = [
        ("1_mild_zeroshot.wav", "zero_shot", ref_paths["mild"], prompt_prefix + ref_text),
        ("2_mid_zeroshot.wav", "zero_shot", ref_paths["mid"], prompt_prefix + ref_text),
        ("3_mid_instruct.wav", "instruct2", ref_paths["mid"], instruct),
        ("4_high_instruct.wav", "instruct2", ref_paths["high"], instruct),
    ]

    with torch.inference_mode():
        for filename, mode, ref_wav, prompt in jobs:
            set_all_random_seed(42)
            t0 = time.perf_counter()
            if mode == "zero_shot":
                gen = voice.inference_zero_shot(test_text, prompt, str(ref_wav), stream=False, speed=1.0, text_frontend=False)
            else:
                gen = voice.inference_instruct2(test_text, prompt, str(ref_wav), stream=False, speed=1.0, text_frontend=False)
            chunks = [item["tts_speech"].detach().cpu().numpy()[0] for item in gen]
            audio = np.concatenate(chunks)
            peak = float(np.max(np.abs(audio)))
            if peak > 0.98:
                audio = audio * (0.98 / peak)
            out_path = OUT_DIR / filename
            sf.write(str(out_path), audio, voice.sample_rate, subtype="PCM_16")
            print(f"Generated {out_path} ({len(audio)/voice.sample_rate:.2f}s audio in {time.perf_counter()-t0:.2f}s)")


if __name__ == "__main__":
    main()
