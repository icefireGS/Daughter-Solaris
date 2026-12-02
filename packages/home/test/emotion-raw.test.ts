import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "@daughter/state";
import { EMOTION_BASELINE } from "@daughter/core";
import { readEmotion, readEmotionRaw, saveEmotion } from "../src/emotion-store.js";

describe("readEmotionRaw", () => {
  it("reads persisted emotion without applying awake feedback coupling", async () => {
    const dir = mkdtempSync(join(tmpdir(), "solaris-emotion-raw-"));
    try {
      const t0 = Date.UTC(2026, 11, 2, 0, 0, 0);
      const t1 = t0 + 2 * 3_600_000; // 2 hours later
      await saveEmotion(nodeFileSystem, dir, {
        ...EMOTION_BASELINE,
        valence: -0.8,
        anxiety: 0.5,
        irritation: 0.6,
        loneliness: 0.8,
        security: 0.7,
        at: t0,
      });

      const raw = await readEmotionRaw(nodeFileSystem, dir, new Date(t1));
      expect(raw.valence).toBe(-0.8);
      expect(raw.anxiety).toBe(0.5);
      expect(raw.irritation).toBe(0.6);
      expect(raw.loneliness).toBe(0.8);
      expect(raw.security).toBe(0.7);

      // Contrast: readEmotion applies awake decay + loneliness->anxiety/valence coupling
      const coupled = await readEmotion(nodeFileSystem, dir, new Date(t1));
      expect(coupled.anxiety).not.toBe(raw.anxiety);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
