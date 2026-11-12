import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "@daughter/state";
import { rotateLedger } from "../src/event-id.js";

const fresh = (): string => {
  const home = mkdtempSync(join(tmpdir(), "solaris-rotate-"));
  mkdirSync(join(home, "memory"), { recursive: true });
  return home;
};

describe("账本归档", () => {
  it("没超过上限不动", async () => {
    const home = fresh();
    writeFileSync(join(home, "memory", "events.ndjson"), JSON.stringify({ id: "a", hash: "h" }) + "\n");
    const result = await rotateLedger(nodeFileSystem, home, { maxBytes: 1024 });
    expect(result.rotated).toBe(false);
  });

  it("超了上限就归档，并留一条接手记录", async () => {
    const home = fresh();
    const events = Array.from({ length: 50 }, (_, i) =>
      JSON.stringify({ v: 1, id: `e${i}`, hash: `h${i}`, ts: "2026-01-01T00:00:00+08:00", type: "turn", data: { text: "x".repeat(80) } }),
    ).join("\n") + "\n";
    writeFileSync(join(home, "memory", "events.ndjson"), events);

    const result = await rotateLedger(nodeFileSystem, home, { maxBytes: 1024 });
    expect(result.rotated).toBe(true);
    expect(result.events).toBe(50);

    const archived = readdirSync(join(home, "memory", "archive"));
    expect(archived.length).toBe(1);
    const archivedText = readFileSync(join(home, "memory", "archive", archived[0]!), "utf8");
    expect(archivedText).toContain('"e49"');

    const fresh_ = readFileSync(join(home, "memory", "events.ndjson"), "utf8");
    expect(fresh_).toContain('"kind":"archive"');
    expect(fresh_.split("\n").filter(Boolean).length).toBe(1);
  });
});
