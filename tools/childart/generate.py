"""Generate a childlike crayon drawing locally.

Usage:
  python generate.py --scene "爸和我手拉手，一条鱼，一个太阳" --out C:/.../made/x.png [--seed 123]
"""

import argparse
import json
import os
import random
import sys
from pathlib import Path

BASE = os.environ.get("SOLARIS_SD_BASE", "stable-diffusion-v1-5/stable-diffusion-v1-5")
LORA = os.environ.get("SOLARIS_SD_LORA", "Kvikontent/crayon-drawing-v1")
LORA_FILE = "crayon-10.safetensors"

PROMPT_TEMPLATE = (
    "a crayon drawing by a five year old child of {scene}, "
    "naive childlike art, wobbly outlines, uneven crayon coloring that goes outside the lines, "
    "white paper, simple flat shapes, imperfect perspective, kindergarten drawing"
)
NEGATIVE = (
    "photorealistic, 3d render, adult art, professional illustration, detailed shading, "
    "text, watermark, frame, signature, smooth vector art"
)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scene", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--seed", type=int, default=None)
    parser.add_argument("--steps", type=int, default=26)
    parser.add_argument("--size", type=int, default=512)
    args = parser.parse_args()

    import torch
    from diffusers import DPMSolverMultistepScheduler, StableDiffusionPipeline

    if not torch.cuda.is_available():
        print(json.dumps({"ok": False, "error": "CUDA 不可用"}, ensure_ascii=False))
        return 2

    dtype = torch.float16
    try:
        pipe = StableDiffusionPipeline.from_pretrained(
            BASE,
            torch_dtype=dtype,
            safety_checker=None,
            requires_safety_checker=False,
            variant="fp16",
        )
    except Exception:
        pipe = StableDiffusionPipeline.from_pretrained(
            BASE,
            torch_dtype=dtype,
            safety_checker=None,
            requires_safety_checker=False,
        )

    pipe.scheduler = DPMSolverMultistepScheduler.from_config(pipe.scheduler.config)
    pipe.to("cuda")
    pipe.set_progress_bar_config(disable=True)
    try:
        pipe.load_lora_weights(LORA, weight_name=LORA_FILE)
        pipe.fuse_lora(lora_scale=0.95)
    except Exception as error:  # still usable without the LoRA
        print(f"lora failed: {error}", file=sys.stderr)

    seed = args.seed if args.seed is not None else random.randint(1, 2**31 - 1)
    generator = torch.Generator(device="cuda").manual_seed(seed)
    prompt = PROMPT_TEMPLATE.format(scene=args.scene.strip().rstrip("。."))

    image = pipe(
        prompt,
        negative_prompt=NEGATIVE,
        num_inference_steps=max(12, min(40, args.steps)),
        guidance_scale=7.5,
        width=args.size,
        height=args.size,
        generator=generator,
    ).images[0]

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    image.save(out)
    print(json.dumps({"ok": True, "path": str(out), "seed": seed}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
