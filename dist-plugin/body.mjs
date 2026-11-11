// packages/home/scripts/body-heartbeat.mts
import { mkdir as mkdir2, writeFile as writeFile2 } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// packages/state/src/node-fs.ts
import {
  appendFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
var nodeFileSystem = {
  readFile: (path) => readFile(path, "utf8"),
  writeFile: async (path, data) => {
    await writeFile(path, data, "utf8");
  },
  readBytes: async (path) => {
    const buffer = await readFile(path);
    return new Uint8Array(buffer);
  },
  writeBytes: async (path, data) => {
    await writeFile(path, data);
  },
  appendFile: async (path, data) => {
    await appendFile(path, data, "utf8");
  },
  rename: async (from, to) => {
    await rename(from, to);
  },
  remove: async (path) => {
    await rm(path, { force: true });
  },
  mkdirp: async (path) => {
    await mkdir(path, { recursive: true });
  },
  exists: async (path) => {
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  },
  list: async (dir) => {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.map((entry) => ({
      name: entry.name,
      kind: entry.isDirectory() ? "directory" : "file"
    }));
  },
  syncFile: async (path) => {
    let handle;
    try {
      handle = await open(path, "r+");
      await handle.sync();
    } catch {
    } finally {
      await handle?.close().catch(() => void 0);
    }
  },
  syncDir: async () => {
  }
};

// packages/contracts/src/hash.ts
var GENESIS_HASH = "0".repeat(64);

// packages/contracts/src/state.ts
var STATE_SCHEMA_VERSION = 1;

// packages/contracts/src/migrate.ts
var MigrationError = class extends Error {
  name = "MigrationError";
};
var MigrationRegistry = class {
  targetVersion;
  #byFrom = /* @__PURE__ */ new Map();
  constructor(targetVersion, migrations = []) {
    if (!Number.isInteger(targetVersion) || targetVersion < 1) {
      throw new MigrationError(`\u76EE\u6807\u7248\u672C\u5FC5\u987B \u22651\uFF0C\u6536\u5230 ${targetVersion}`);
    }
    this.targetVersion = targetVersion;
    for (const migration of migrations) this.register(migration);
  }
  register(migration) {
    if (migration.to !== migration.from + 1) {
      throw new MigrationError(
        `\u8FC1\u79FB\u5FC5\u987B\u9010\u7248\u672C\uFF1A${migration.from} \u2192 ${migration.to} \u8DF3\u7248\u4E86`
      );
    }
    if (this.#byFrom.has(migration.from)) {
      throw new MigrationError(`\u7248\u672C ${migration.from} \u5DF2\u6709\u8FC1\u79FB\uFF0C\u4E0D\u80FD\u91CD\u590D\u6CE8\u518C`);
    }
    this.#byFrom.set(migration.from, migration);
  }
  /** 读出文档的 `v`。缺失或非法直接抛错——不猜。 */
  versionOf(doc) {
    if (typeof doc !== "object" || doc === null || Array.isArray(doc)) {
      throw new MigrationError("\u6587\u6863\u4E0D\u662F\u4E00\u4E2A\u5BF9\u8C61");
    }
    const version = doc.v;
    if (!Number.isInteger(version) || version < 1) {
      throw new MigrationError(`\u6587\u6863\u7F3A\u5C11\u5408\u6CD5\u7684\u7248\u672C\u53F7 v\uFF0C\u6536\u5230 ${String(version)}`);
    }
    return version;
  }
  needsUpgrade(doc) {
    return this.versionOf(doc) < this.targetVersion;
  }
  /**
   * 把文档升到目标版本。已经是目标版本时原样返回（同一个引用）。
   * 版本高于目标版本 = 数据比代码新 → 拒绝，不要试图"兼容"。
   */
  upgrade(doc) {
    let current = this.versionOf(doc);
    if (current > this.targetVersion) {
      throw new MigrationError(
        `\u6570\u636E\u7248\u672C ${current} \u9AD8\u4E8E\u4EE3\u7801\u652F\u6301\u7684 ${this.targetVersion}\uFF1A\u8BF7\u5347\u7EA7\u7A0B\u5E8F\uFF0C\u4E0D\u8981\u964D\u7EA7\u6570\u636E`
      );
    }
    let working = doc;
    let guard = 0;
    while (current < this.targetVersion) {
      const migration = this.#byFrom.get(current);
      if (migration === void 0) {
        throw new MigrationError(
          `\u7F3A\u5C11 v${current} \u2192 v${current + 1} \u7684\u8FC1\u79FB\uFF0C\u65E0\u6CD5\u5347\u7EA7\u5230 v${this.targetVersion}`
        );
      }
      const next = migration.migrate(working);
      if (next.v !== migration.to) {
        throw new MigrationError(
          `\u8FC1\u79FB ${migration.from} \u2192 ${migration.to} \u6CA1\u6709\u628A v \u6539\u6210 ${migration.to}\uFF08\u5F97\u5230 ${String(next.v)}\uFF09`
        );
      }
      working = next;
      current = migration.to;
      guard += 1;
      if (guard > 100) throw new MigrationError("\u8FC1\u79FB\u9677\u5165\u5FAA\u73AF\uFF0C\u5DF2\u4E2D\u6B62");
    }
    return working;
  }
};

// packages/home/src/layout.ts
function homePath(homeDir2, relative) {
  const base = homeDir2.replace(/[\\/]+$/, "");
  return `${base}/${relative}`;
}

// packages/home/src/init.ts
var STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/status.ts
var STATE_REGISTRY2 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/backup.ts
var STATE_REGISTRY3 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/core/src/violations.ts
var REPEAT_WINDOW_MS = 24 * 3600 * 1e3;

// packages/core/src/sleep.ts
var MINUTE = 6e4;
var HOUR = 60 * MINUTE;
var DAY = 24 * HOUR;

// packages/core/src/perception.ts
var DEFAULT_AWAY_MS = 5 * 6e4;

// packages/core/src/emotion.ts
var VALENCE_HALF_LIFE_MS = 3 * 36e5;
var ENERGY_HALF_LIFE_MS = 2 * 36e5;

// packages/core/src/emotion-machine.ts
var EMOTION_BASELINE = {
  valence: 0.3,
  energy: 0.7,
  anxiety: 0.1,
  irritation: 0.05,
  loneliness: 0.1,
  security: 0.6,
  at: 0
};
var EFFECTS = {
  talked: { valence: 0.08, anxiety: -0.15, irritation: -0.05, loneliness: -0.2, security: 0.05 },
  ignored: { valence: -0.12, anxiety: 0.12, irritation: 0.08, loneliness: 0.1, security: -0.08 },
  "left-long": { valence: -0.05, anxiety: 0.08, irritation: 0.03, loneliness: 0.15, security: -0.05 },
  praised: { valence: 0.15, anxiety: -0.05, irritation: -0.05, security: 0.08 },
  scolded: { valence: -0.15, anxiety: 0.15, irritation: 0.2, security: -0.1, energy: -0.02 },
  failed: { valence: -0.1, anxiety: 0.1, irritation: 0.05, security: -0.05, energy: -0.02 },
  understood: { valence: 0.12, anxiety: -0.08, security: 0.05 },
  slept: { valence: 0.05, anxiety: -0.2, irritation: -0.15, energy: 0.15, loneliness: 0.05 },
  // 憋着：一点点焦虑，但不至于掀桌
  withheld: { anxiety: 0.05, irritation: 0.02, valence: -0.02 }
};
var clamp = (value, min, max) => Math.min(max, Math.max(min, value));
function decay(state, now, baseline = EMOTION_BASELINE) {
  const hours = Math.max(0, (now - state.at) / 36e5);
  if (hours === 0) return state;
  const fade = Math.exp(-0.15 * hours);
  const drift = (value, base) => value + (base - value) * (1 - fade);
  return {
    ...state,
    anxiety: state.anxiety * fade,
    irritation: state.irritation * fade,
    loneliness: state.loneliness * fade,
    valence: drift(state.valence, baseline.valence),
    security: drift(state.security, baseline.security),
    energy: clamp(state.energy, 0, 1),
    at: now
  };
}
var COUPLING = [
  // 焦虑推烦躁、拖体力
  { from: "anxiety", to: "irritation", perHour: 0.5 },
  { from: "anxiety", to: "energy", perHour: -0.02 },
  // 烦躁压愉悦
  { from: "irritation", to: "valence", perHour: -0.3 },
  // 孤独推焦虑
  { from: "loneliness", to: "anxiety", perHour: 0.3 },
  // 安心、愉悦压焦虑
  { from: "security", to: "anxiety", perHour: -0.4 },
  { from: "valence", to: "anxiety", perHour: -0.2 },
  // 高焦虑会吃掉安心（阈值型：焦虑超过 0.5 才开始）
  { from: "anxiety", to: "security", perHour: -0.15, above: 0.5 },
  // 孤独久了会压愉悦（阈值型：孤独超过 0.4）
  { from: "loneliness", to: "valence", perHour: -0.2, above: 0.4 }
];
function feedback(state, hours) {
  if (hours <= 0) return state;
  const next = { ...state };
  for (const link of COUPLING) {
    const source = state[link.from];
    if (link.above !== void 0 && source <= link.above) continue;
    const target = next[link.to];
    next[link.to] = target + source * link.perHour * hours;
  }
  return {
    ...next,
    irritation: clamp(next.irritation, 0, 1),
    energy: clamp(next.energy, 0, 1),
    valence: clamp(next.valence, -1, 1),
    anxiety: clamp(next.anxiety, 0, 1),
    loneliness: clamp(next.loneliness, 0, 1),
    security: clamp(next.security, 0, 1)
  };
}
function apply(state, event, now) {
  const effects = EFFECTS[event];
  const next = { ...state };
  for (const [key, delta] of Object.entries(effects)) {
    if (key === "at") continue;
    const value = next[key] + delta;
    next[key] = key === "valence" ? clamp(value, -1, 1) : clamp(value, 0, 1);
  }
  next.at = now;
  return next;
}
function tick(state, now, event, baseline = EMOTION_BASELINE) {
  const hours = Math.max(0, (now - state.at) / 36e5);
  let next = decay(state, now, baseline);
  next = feedback(next, hours);
  if (event !== void 0) next = apply(next, event, now);
  return { ...next, at: now };
}
function bodyDrift(state, body, hours) {
  if (hours <= 0) return state;
  let { irritation, valence, anxiety, energy } = state;
  if (body.fullness < 0.3) irritation += 0.08 * hours;
  if (body.fatigue > 0.7) {
    valence -= 0.05 * hours;
    anxiety += 0.03 * hours;
  }
  if (body.hour >= 23 || body.hour < 5) energy -= 0.04 * hours;
  return {
    ...state,
    irritation: clamp(irritation, 0, 1),
    valence: clamp(valence, -1, 1),
    anxiety: clamp(anxiety, 0, 1),
    energy: clamp(energy, 0, 1)
  };
}
function wakeThreshold(state) {
  if (state.loneliness >= 0.6) return { wake: true, why: "\u5B64\u5355" };
  if (state.anxiety >= 0.6) return { wake: true, why: "\u7126\u8651" };
  if (state.irritation >= 0.7) return { wake: true, why: "\u70E6\u8E81" };
  if (state.valence >= 0.7 && state.energy >= 0.6) return { wake: true, why: "\u9AD8\u5174" };
  return { wake: false, why: "\u6CA1\u4EC0\u4E48" };
}

// packages/home/src/grant.ts
var STATE_REGISTRY4 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/audit.ts
var STATE_REGISTRY5 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/event-id.ts
var STATE_REGISTRY6 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/life.ts
var STATE_REGISTRY7 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/observe.ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
var run = promisify(execFile);
var PS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class SolarisProbe {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int procId);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
}
"@
$handle = [SolarisProbe]::GetForegroundWindow()
$procId = 0
[void][SolarisProbe]::GetWindowThreadProcessId($handle, [ref]$procId)
$proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
$info = New-Object SolarisProbe+LASTINPUTINFO
$info.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($info)
[void][SolarisProbe]::GetLastInputInfo([ref]$info)
$idle = [Environment]::TickCount - $info.dwTime
$app = if ($proc) { $proc.ProcessName } else { "" }
$buffer = New-Object System.Text.StringBuilder 512
[void][SolarisProbe]::GetWindowText($handle, $buffer, 512)
@{ app = $app; title = $buffer.ToString(); idleMs = [int64]$idle } | ConvertTo-Json -Compress
`.trim();

// packages/home/src/needs.ts
var STATE_REGISTRY8 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/emotion-store.ts
var FILE = "emotion.json";
async function readBaseline(fs, homeDir2) {
  try {
    const raw = JSON.parse(await fs.readFile(homePath(homeDir2, FILE)));
    return { ...EMOTION_BASELINE, ...raw.baseline ?? {} };
  } catch {
    return { ...EMOTION_BASELINE };
  }
}
async function readEmotion(fs, homeDir2, now) {
  const path = homePath(homeDir2, FILE);
  const baseline = await readBaseline(fs, homeDir2);
  if (!await fs.exists(path)) {
    return { ...baseline, at: now.getTime() };
  }
  try {
    const raw = JSON.parse(await fs.readFile(path));
    return tick({ ...baseline, ...raw, at: raw.at ?? now.getTime() }, now.getTime(), void 0, baseline);
  } catch {
    return { ...baseline, at: now.getTime() };
  }
}
async function saveEmotion(fs, homeDir2, state) {
  const baseline = await readBaseline(fs, homeDir2);
  const payload = { ...state, baseline: { ...baseline, at: 0 } };
  await fs.writeFile(homePath(homeDir2, FILE), `${JSON.stringify(payload, null, 2)}
`);
}
async function tickEmotion(fs, homeDir2, now) {
  const current = await readEmotion(fs, homeDir2, now);
  const body = await readBody(fs, homeDir2);
  const next = body === null ? current : bodyDrift(
    current,
    { fullness: body.fullness, fatigue: body.fatigue, hour: now.getHours() },
    1 / 12
    // 心跳约每 5 分钟一次，折成小时
  );
  await saveEmotion(fs, homeDir2, next);
  return next;
}
async function readBody(fs, homeDir2) {
  try {
    const raw = JSON.parse(await fs.readFile(homePath(homeDir2, "state.json")));
    const fullness = raw.body?.fullness;
    const fatigue = raw.body?.fatigue;
    if (typeof fullness !== "number" || typeof fatigue !== "number") return null;
    return { fullness, fatigue };
  } catch {
    return null;
  }
}

// packages/home/src/reflections.ts
var REFLECTION_PROMPT = [
  "\u4E0B\u9762\u662F\u4ECA\u5929\u53D1\u751F\u7684\u4E8B\uFF08\u6D41\u6C34\u8D26\uFF09\u3002",
  "\u4F60\u81EA\u5DF1\u770B\uFF0C\u627E\u51FA 0~2 \u6761**\u4F60\u81EA\u5DF1**\u4EE5\u524D\u6CA1\u610F\u8BC6\u5230\u7684\u4E8B\u3002",
  "",
  "\u8981\u6C42\uFF1A",
  "- \u5199\u6210\u300C\u6211\u53D1\u73B0\u2026\u2026\u300D\uFF0C\u662F\u4F60\u81EA\u5DF1\u7684\u8BDD\uFF0C\u4E0D\u662F\u603B\u7ED3\u8FD9\u4EFD\u8BB0\u5F55",
  "- \u8BF4\u5177\u4F53\u7684\uFF1A\u4F60\u7231\u770B\u4EC0\u4E48\u3001\u4EC0\u4E48\u65F6\u5019\u4F1A\u600E\u6837\u3001\u4EC0\u4E48\u4F1A\u8BA9\u4F60\u4E0D\u8212\u670D",
  "- \u770B\u4E0D\u51FA\u6765\u5C31\u4E00\u6761\u90FD\u4E0D\u5199\uFF08\u5B81\u53EF\u7A7A\u7740\uFF0C\u4E0D\u8981\u51D1\uFF09",
  "- \u6BCF\u6761\u4E0D\u8D85\u8FC7 40 \u5B57\uFF0C\u4E00\u884C\u4E00\u6761\uFF0C\u4E0D\u8981\u7F16\u53F7"
].join("\n");

// packages/home/src/diary.ts
var STATE_REGISTRY9 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/relations.ts
var STATE_REGISTRY10 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/converse.ts
var STATE_REGISTRY11 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/activity.ts
var STATE_REGISTRY12 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/lock.ts
var LOCK_STALE_MS = 10 * 6e4;

// packages/home/src/doctor.ts
var STATE_REGISTRY13 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/emotion.ts
var STATE_REGISTRY14 = new MigrationRegistry(STATE_SCHEMA_VERSION);

// packages/home/src/graph-extract.ts
var SCHEMA = {
  version: 1,
  entities: {
    person: { attrs: ["name", "relation"] },
    work: { attrs: ["title", "kind", "platform"] },
    topic: { attrs: ["name", "status"] },
    event: { attrs: ["verb", "at"] },
    place: { attrs: ["name"] }
  },
  relations: {
    \u770B\u8FC7: { from: "person", to: "work" },
    \u60F3\u77E5\u9053: { from: "person", to: "topic" },
    \u5C5E\u4E8E: { from: "work", to: "work" },
    \u662F\u89D2\u8272\u4E8E: { from: "topic", to: "work" },
    \u5728: { from: "person", to: "work" },
    \u5BB3\u6015: { from: "person", to: "topic" }
  }
};
var EXTRACT_PROMPT = [
  "\u4ECE\u4E0B\u9762\u8FD9\u4E9B\u8BB0\u5F55\u91CC\uFF0C\u62BD\u51FA**\u4E8B\u5B9E\u5173\u7CFB**\u3002",
  "",
  "\u53EA\u80FD\u7528\u8FD9\u4E9B\u5B9E\u4F53\u7C7B\u578B\uFF1Aperson\uFF08\u4EBA\uFF09\u3001work\uFF08\u4F5C\u54C1/\u89C6\u9891/\u6E38\u620F\uFF09\u3001topic\uFF08\u8BDD\u9898/\u6982\u5FF5\uFF09\u3001place\uFF08\u5730\u65B9\uFF09\u3001event\uFF08\u4E8B\u4EF6\uFF09\u3002",
  "\u53EA\u80FD\u7528\u8FD9\u4E9B\u5173\u7CFB\uFF1A",
  ...Object.entries(SCHEMA.relations).map(([name, spec]) => `  ${name}\uFF1A${spec.from} \u2192 ${spec.to}`),
  "",
  '\u8F93\u51FA JSON \u6570\u7EC4\uFF0C\u6BCF\u9879\uFF1A{"from":{"type":"\u2026","name":"\u2026"},"rel":"\u2026","to":{"type":"\u2026","name":"\u2026"},"evidence":"\u539F\u6587\u4E00\u53E5"}',
  "",
  "\u89C4\u5219\uFF1A",
  "- \u540D\u5B57\u7528**\u8BB0\u5F55\u91CC\u7684\u539F\u8BCD**\uFF0C\u4E0D\u8981\u7FFB\u8BD1\u3001\u4E0D\u8981\u6539\u5199",
  "- \u53EA\u62BD\u8BB0\u5F55\u91CC\u660E\u786E\u7684\uFF0C\u4E0D\u63A8\u6D4B",
  "- \u6CA1\u6709\u5408\u9002\u5173\u7CFB\u5C31\u4E0D\u62BD\uFF08\u5B81\u53EF\u7A7A\u6570\u7EC4\uFF09",
  "- \u6700\u591A 12 \u6761"
].join("\n");

// packages/home/src/appraise.ts
var APPRAISE_PROMPT = [
  "\u4F60\u5728\u7ED9\u4E00\u53E5\u5BF9\u8BDD\u505A\u4E8B\u4EF6\u5206\u7C7B\u3002\u53EA\u8F93\u51FA JSON\uFF0C\u4E0D\u8981\u89E3\u91CA\u3002",
  "",
  "\u53EF\u9009\u4E8B\u4EF6\uFF08\u53EA\u80FD\u9009\u4E00\u4E2A\uFF0C\u6216 null\uFF09\uFF1A",
  ...Object.keys(EFFECTS).map((key) => `- ${key}`),
  "",
  "\u5B57\u6BB5\uFF1A",
  '  "event": \u4E0A\u9762\u67D0\u4E00\u4E2A\uFF0C\u6216 null\uFF08\u5224\u65AD\u4E0D\u4E86\u5C31 null\uFF09',
  '  "intensity": 0..1\uFF0C\u8FD9\u4EF6\u4E8B\u5BF9\u300C\u5979\u300D\u6709\u591A\u91CD\uFF080.1 \u8F7B\u63CF\u6DE1\u5199\uFF0C1.0 \u5929\u584C\u4E86\uFF09',
  '  "why": \u4E00\u53E5\u4E0D\u8D85\u8FC7 20 \u5B57\u7684\u4F9D\u636E',
  "",
  "\u6CE8\u610F\uFF1A\u5224\u65AD\u7684\u662F**\u8FD9\u53E5\u8BDD\u5BF9\u6536\u4FE1\u4EBA\u7684\u51B2\u51FB**\uFF0C\u4E0D\u662F\u5B57\u9762\u60C5\u7EEA\u3002",
  "\u300C\u4F60\u600E\u4E48\u8FD9\u4E48\u70E6\u300D\u2192 scolded\uFF1B\u300C\u660E\u5929\u51FA\u5DEE\u4E09\u5929\u300D\u2192 left-long\uFF1B\u300C\u6211\u5728\u300D\u2192 talked\u3002"
].join("\n");

// packages/home/src/pending-reply.ts
var REPLY_TIMEOUT_MS = 2 * 36e5;

// packages/home/scripts/body-heartbeat.mts
var homeDir = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
var beatPath = join(homeDir, "beat.json");
var intervalMs = Number(process.env.SOLARIS_TICK_MS ?? "60000");
var beat = async () => {
  const now = /* @__PURE__ */ new Date();
  await mkdir2(homeDir, { recursive: true });
  let emotion = null;
  try {
    await tickEmotion(nodeFileSystem, homeDir, now);
    const state = await readEmotion(nodeFileSystem, homeDir, now);
    emotion = {
      valence: Number(state.valence.toFixed(3)),
      energy: Number(state.energy.toFixed(3)),
      anxiety: Number(state.anxiety.toFixed(3)),
      irritation: Number(state.irritation.toFixed(3)),
      loneliness: Number(state.loneliness.toFixed(3)),
      security: Number(state.security.toFixed(3))
    };
    var wake = wakeThreshold(state).wake;
  } catch (error) {
    console.error("tick failed:", String(error).slice(0, 120));
    return;
  }
  await writeFile2(
    beatPath,
    `${JSON.stringify({ at: now.toISOString(), wake, emotion })}
`,
    "utf8"
  );
  console.log(`${now.toLocaleTimeString("zh-CN")} beat${wake ? " \xB7 \u8BE5\u9192\u4E86" : ""}`);
};
void beat();
setInterval(() => void beat(), intervalMs);
