import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("自检汇总所有失败项，同时隔离第三方文档和历史提示过滤条件", () => {
  const root = mkdtempSync(join(tmpdir(), "solaris-check-"));
  try {
    const scripts = join(root, "scripts");
    const src = join(root, "packages/home/src");
    const vendor = join(root, "services/voice-sidecar/vendor");
    for (const dir of [scripts, src, vendor, join(root, "schemas")]) mkdirSync(dir, { recursive: true });
    for (const name of ["check.mjs", "core-md.mjs", "check-voice.mjs"]) {
      copyFileSync(join("scripts", name), join(scripts, name));
    }
    const check = (...args: string[]) => spawnSync(process.execPath, [join(scripts, "check.mjs"), ...args], {
      cwd: root, env: { ...process.env, SOLARIS_HOME: root }, encoding: "utf8",
    });
    writeFileSync(join(root, "schemas/test.json"), '{"$id":"example","type":"object"}');
    writeFileSync(join(scripts, "core-md.lock"), "0".repeat(64));
    writeFileSync(join(root, "core.md"), "fixture");
    const broken = "[broken](missing.md)";
    writeFileSync(join(vendor, "README.md"), broken);
    expect(check("--only=links").status).toBe(0);
    writeFileSync(join(root, "README.md"), broken);
    const file = join(src, "memory-space.ts");
    const filter = 'trimmed.includes("你现在想主动给爸发一条消息");';
    writeFileSync(file, filter);
    expect(check("--only=voice").status).toBe(0);
    writeFileSync(file, filter + '\nconst prompt = "你现在想主动给爸发一条消息";');
    const result = check();
    expect(result.status).toBe(1);
    for (const name of ["links", "voice", "core"]) expect(result.stdout).toContain("✗ " + name);
    expect(result.stderr).toContain("memory-space.ts:2");
    expect(result.stdout).not.toContain("全部通过");
    expect(check("--only=core").status).toBe(1);
    expect(check("--only=voice").status).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
