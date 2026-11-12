import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { principlesForPrompt, renderPersona } from "@daughter/core";
import { readPersonality, readPrinciples, readReflections } from "@daughter/home";
import type { State } from "@daughter/contracts";
import { nodeFileSystem } from "@daughter/state";

const home = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
const core = readFileSync(join(home, "core.md"), "utf8");
const character = existsSync(join(home, "character.md"))
  ? readFileSync(join(home, "character.md"), "utf8")
  : "";
const state = JSON.parse(readFileSync(join(home, "state.json"), "utf8")) as State;
const principles = await readPrinciples(nodeFileSystem, home);
const personality = await readPersonality(nodeFileSystem, home);
const reflections = readReflections(join(home, "memory", "reflections.jsonl"), 5);
const stickerDir = join(home, "stickers");
const stickers = existsSync(stickerDir)
  ? readdirSync(stickerDir).filter((n) => /\.(gif|png|jpe?g|webp)$/i.test(n) && !n.startsWith("."))
  : [];

const persona = renderPersona({
  core,
  state,
  person: { name: "爸", relation: "father" },
  ...(character.trim() === "" ? {} : { character: character.trim() }),
  ...(principles.length === 0 ? {} : { principles: principlesForPrompt(principles) }),
  ocean: personality.ocean,
  ...(reflections.length === 0 ? {} : { reflections: reflections.map((r) => `（${r.day}）${r.text}`) }),
  ...(stickers.length === 0 ? {} : { stickers }),
});

console.log(persona);
console.log("\n=== 长度 ===", persona.length);
