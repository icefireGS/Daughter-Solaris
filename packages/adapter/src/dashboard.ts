import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { VOICE_PAGE } from "./voice-page.js";

/**
 * 她的实时状态页。
 *
 * 只读、只监听 127.0.0.1。数据全部从家里的文件读；
 * 运行时那部分（QQ、群缓冲、待 feel）由插件传进来。
 */

export interface DashboardRuntime {
  qqConnected: boolean;
  qqLoginOk?: boolean | null;
  qqLoginReason?: string;
  qqLoginUserId?: string;
  qqReconnecting?: boolean;
  wechatConnected?: boolean;
  wechatLoginOk?: boolean | null;
  wechatLoginReason?: string;
  wechatSelfId?: string;
  wechatReconnecting?: boolean;
  pendingWechat?: number;
  pendingQq: number;
  pendingFeel: boolean;
  lastWake: number;
  groups: Array<{ id: string; lines: number; images: number }>;
  observation?: { at: number; app: string; title: string; note: string } | null;
}

export interface DashboardOptions {
  homeDir: string;
  port: number;
  /** 设了就要带 token（?token= 或 cookie），公网暴露时必须设。 */
  token?: string;
  runtime: () => DashboardRuntime;
  /** 当前生效的群白名单。 */
  groups?: () => string[];
  /** 改写群白名单（会持久化）。 */
  setGroups?: (groups: string[]) => void;
  /** 当前装配的人格段和状态段（只读，调试用）。 */
  prompt?: () => { persona: string; state: string };
  /** 强行唤醒她（除晕厥外均可唤醒）。 */
  forceWake?: (note?: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  /** 本地实时语音通话：把识别出的语音或网页语音消息送进主会话并等待回复（支持流式 delta 回调）。 */
  voiceTurn?: (
    text: string,
    speaker?: string,
    mode?: "call" | "message",
    onDelta?: (delta: string) => void,
  ) => Promise<{ ok: boolean; reply?: string; emotion?: Record<string, number>; error?: string }>;
  /** 本地实时语音通话：通知通话开始/结束（开始时可返回她的接听开场白）。 */
  voiceSession?: (
    action: "start" | "end",
    summary?: string,
    durationSec?: number,
    endedBy?: "user" | "solaris",
    peer?: string,
    direction?: "inbound" | "outbound",
  ) => Promise<{ ok: boolean; reply?: string; emotion?: Record<string, number> }>;
  /** QQ 来电响铃通知：交由 Solaris 自己决定接听或拒接。 */
  voiceIncoming?: (caller: string, windowTitle?: string) => Promise<{ ok: boolean }>;
  /** 语音服务（voice-sidecar + Breeze TTS）启停控制：关闭可完全释放显存。 */
  voiceService?: (
    action: "status" | "start" | "stop",
  ) => Promise<{ ok: boolean; running: boolean; starting?: boolean; engine?: string; error?: string }>;
  /** 实时屏幕视觉（dsh-see-now）总开关：关闭后立即停采并禁止模型自行打开。 */
  seeNowService?: (
    action: "status" | "on" | "off",
  ) => Promise<{ ok: boolean; enabled: boolean; loaded?: boolean; live?: boolean; error?: string }>;
  /** 可选扩展路由（例如 Antigravity 宿主挂载 `/chat` 与 `/api/chat/*`）。返回 true 表示已处理响应。 */
  extraRoutes?: (req: IncomingMessage, res: ServerResponse, url: URL) => boolean | Promise<boolean>;
  /** 是否在顶部导航栏显示「对话（/chat）」标签页。 */
  hasChatTab?: boolean;
}

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
};

const readText = (path: string): string => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return "";
  }
};

/** 网页投喂：只增加当天的临时额度，不改账户余额。 */
const topUpAllowance = (
  homeDir: string,
  amount: number,
): { topUpYuan: number; limitYuan: number; spentYuan: number; remainingYuan: number; fullness: number } => {
  const path = join(homeDir, "memory", "allowance.json");
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  let state: Record<string, unknown> = {};
  try {
    state = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, "")) as Record<string, unknown>;
  } catch {
    state = {};
  }
  if (String(state["day"] ?? "") !== today) {
    state = {
      day: today,
      limitYuan: 6,
      spentYuan: 0,
      emptyAlerted: false,
      balanceYuan: state["balanceYuan"] ?? null,
      lowAlerted: false,
      topUpYuan: 0,
    };
  }
  const currentTopUp = Math.max(0, Number(state["topUpYuan"] ?? 0));
  const balanceYuan = typeof state["balanceYuan"] === "number" ? state["balanceYuan"] : null;
  const currentLimit = Math.max(0, Number(state["limitYuan"] ?? 0));
  if (balanceYuan !== null && (amount > balanceYuan || currentLimit + amount > balanceYuan)) {
    throw new Error("账户余额不够这次投喂（余额 ¥" + balanceYuan.toFixed(2) + "）");
  }
  const nextTopUp = currentTopUp + amount;
  const limitYuan = currentLimit + amount;
  const spentYuan = Math.max(0, Number(state["spentYuan"] ?? 0));
  const next = {
    ...state,
    limitYuan: Number(limitYuan.toFixed(4)),
    topUpYuan: Number(nextTopUp.toFixed(4)),
    emptyAlerted: false,
  };
  const tmp = path + ".tmp";
  writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  renameSync(tmp, path);
  try {
    const statePath = join(homeDir, "state.json");
    const life = JSON.parse(readFileSync(statePath, "utf8").replace(/^﻿/, "")) as {
      body?: { fullness?: number; [key: string]: unknown };
      [key: string]: unknown;
    };
    const baseLimit = Math.max(0.01, currentLimit - currentTopUp);
    life.body = {
      ...(life.body ?? {}),
      fullness: Math.max(0, Math.min(1, (limitYuan - spentYuan) / baseLimit)),
    };
    const stateTmp = statePath + ".tmp";
    writeFileSync(stateTmp, JSON.stringify(life, null, 2), "utf8");
    renameSync(stateTmp, statePath);
  } catch {
    // 状态文件写不了不影响额度
  }
  return {
    topUpYuan: Number(nextTopUp.toFixed(2)),
    limitYuan: Number(limitYuan.toFixed(2)),
    spentYuan: Number(spentYuan.toFixed(2)),
    remainingYuan: Number(Math.max(0, limitYuan - spentYuan).toFixed(2)),
    fullness: Number(Math.max(0, Math.min(1, (limitYuan - spentYuan) / Math.max(0.01, currentLimit - currentTopUp))).toFixed(3)),
  };
};

/** 网页改每日基础额度：写 allowance-config.json，并立即更新今天的额度。 */
const setDailyBase = (
  homeDir: string,
  dailyYuan: number,
): { baseYuan: number; limitYuan: number; spentYuan: number; remainingYuan: number; fullness: number } => {
  const configPath = join(homeDir, "memory", "allowance-config.json");
  const configTmp = configPath + ".tmp";
  writeFileSync(configTmp, JSON.stringify({ dailyYuan }, null, 2), "utf8");
  renameSync(configTmp, configPath);

  const allowancePath = join(homeDir, "memory", "allowance.json");
  let state: Record<string, unknown> = {};
  try {
    state = JSON.parse(readFileSync(allowancePath, "utf8")) as Record<string, unknown>;
  } catch {
    state = {};
  }
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  if (String(state["day"] ?? "") !== today) {
    state = {
      day: today,
      limitYuan: dailyYuan,
      spentYuan: 0,
      emptyAlerted: false,
      balanceYuan: state["balanceYuan"] ?? null,
      lowAlerted: false,
      topUpYuan: 0,
    };
  }
  const topUpYuan = Math.max(0, Number(state["topUpYuan"] ?? 0));
  const spentYuan = Math.max(0, Number(state["spentYuan"] ?? 0));
  const balanceYuan = typeof state["balanceYuan"] === "number" ? state["balanceYuan"] : null;
  if (balanceYuan !== null && dailyYuan + topUpYuan > balanceYuan) {
    throw new Error("账户余额不够这个每日基础额度（余额 ¥" + balanceYuan.toFixed(2) + "）");
  }
  const limitYuan = dailyYuan + topUpYuan;
  const next = {
    ...state,
    limitYuan: Number(limitYuan.toFixed(4)),
    emptyAlerted: false,
  };
  const tmp = allowancePath + ".tmp";
  writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  renameSync(tmp, allowancePath);
  try {
    const statePath = join(homeDir, "state.json");
    const life = JSON.parse(readFileSync(statePath, "utf8").replace(/^﻿/, "")) as {
      body?: { fullness?: number; [key: string]: unknown };
      [key: string]: unknown;
    };
    life.body = {
      ...(life.body ?? {}),
      fullness: Math.max(0, Math.min(1, (limitYuan - spentYuan) / Math.max(0.01, dailyYuan))),
    };
    const stateTmp = statePath + ".tmp";
    writeFileSync(stateTmp, JSON.stringify(life, null, 2), "utf8");
    renameSync(stateTmp, statePath);
  } catch {
    // 状态文件写不了不影响额度
  }
  return {
    baseYuan: Number(dailyYuan.toFixed(2)),
    limitYuan: Number(limitYuan.toFixed(2)),
    spentYuan: Number(spentYuan.toFixed(2)),
    remainingYuan: Number(Math.max(0, limitYuan - spentYuan).toFixed(2)),
    fullness: Number(Math.max(0, Math.min(1, (limitYuan - spentYuan) / Math.max(0.01, dailyYuan))).toFixed(3)),
  };
};

/** 仅读取大文件尾部 maxBytes 字节，避免每 2 秒全量同步读取几十 MB 日志。 */
const readFileTailUtf8 = (path: string, maxBytes: number): string => {
  let fd = -1;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    if (size <= 0) return "";
    const start = Math.max(0, size - maxBytes);
    const len = size - start;
    const buf = Buffer.allocUnsafe(len);
    const read = readSync(fd, buf, 0, len, start);
    const text = buf.subarray(0, read).toString("utf8");
    if (start > 0) {
      const nl = text.indexOf("\n");
      return nl >= 0 ? text.slice(nl + 1) : text;
    }
    return text;
  } catch {
    return "";
  } finally {
    if (fd >= 0) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
};

const tailEvents = (homeDir: string, limit: number): Array<Record<string, unknown>> => {
  const path = join(homeDir, "log", "host.ndjson");
  if (!existsSync(path)) return [];
  try {
    const raw = readFileTailUtf8(path, Math.max(256 * 1024, limit * 1024));
    const lines = raw.split("\n").filter(Boolean).slice(-limit);
    return lines.flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
};

let snapshotCache: { at: number; home: string; data: Record<string, unknown> } = { at: 0, home: "", data: {} };

let diarySeenDay = "";
const snapshot = (options: DashboardOptions): Record<string, unknown> => {
  const home = options.homeDir;
  if (snapshotCache.home === home && Date.now() - snapshotCache.at < 1_800 && Object.keys(snapshotCache.data).length > 0) {
    return snapshotCache.data;
  }
  const emotion = (readJson(join(home, "emotion.json")) ?? {}) as Record<string, number>;
  const state = (readJson(join(home, "state.json")) ?? {}) as {
    body?: { stamina?: number; fullness?: number; fatigue?: number };
    mood?: { labels?: string[] };
    doing?: { current?: string };
    needs?: Array<{ what?: string }>;
  };
  const collapse = (readJson(join(home, "memory", "collapse.json")) ?? {}) as {
    value?: number;
    sleepUntil?: number;
    frozenUntil?: number;
  };
  const personality = (readJson(join(home, "personality.json")) ?? {}) as {
    openness?: number;
    conscientiousness?: number;
    extraversion?: number;
    agreeableness?: number;
    neuroticism?: number;
    _derived?: Record<string, number>;
  };
  const runtime = options.runtime();
  const now = Date.now();
  let boredomNow = 0;
  try {
    for (const event of tailEvents(home, 200).reverse()) {
      if (event["event"] === "health" && typeof event["boredom"] === "number") {
        boredomNow = Number(event["boredom"]);
        break;
      }
    }
  } catch {
    boredomNow = 0;
  }

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
  let ledgerKB = 0;
  let lastLedgerAt = "";
  try {
    const ledgerPath = join(home, "memory", "events.ndjson");
    ledgerKB = Math.max(1, Math.round(statSync(ledgerPath).size / 1024));
    const raw = readFileTailUtf8(ledgerPath, 16 * 1024).trimEnd();
    const last = raw.slice(Math.max(0, raw.lastIndexOf("\n") + 1));
    lastLedgerAt = String((JSON.parse(last) as { ts?: string }).ts ?? "");
  } catch {
    // 没有账本
  }
  const diaryExists = existsSync(join(home, "memory", "diary", today + ".md")) ||
    existsSync(join(home, "room", "diary", today + ".md"));
  if (diaryExists) diarySeenDay = today;
  // 文件写入/替换的瞬间可能短暂读不到；今天已经确认写过就保持“写了”。
  const diaryToday = diaryExists || diarySeenDay === today;
  let skills = 0;
  try {
    skills = readdirSync(join(home, "skills"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).length;
  } catch {
    skills = 0;
  }
  const indexEvent = tailEvents(home, 400).reverse().find((event) => event["event"] === "memory-indexed");

  let allowance: { day: string; limitYuan: number; spentYuan: number; balanceYuan: number | null; empty: boolean; topUpYuan: number } | null = null;
  try {
    const raw = JSON.parse(readFileSync(join(home, "memory", "allowance.json"), "utf8")) as {
      day?: string;
      limitYuan?: number;
      spentYuan?: number;
      balanceYuan?: number | null;
      emptyAlerted?: boolean;
      topUpYuan?: number;
    };
    allowance = {
      day: String(raw.day ?? ""),
      limitYuan: Number(raw.limitYuan ?? 0),
      spentYuan: Number(raw.spentYuan ?? 0),
      balanceYuan: typeof raw.balanceYuan === "number" ? raw.balanceYuan : null,
      empty: raw.emptyAlerted === true,
      topUpYuan: Number(raw.topUpYuan ?? 0),
    };
  } catch {
    allowance = null;
  }

  let quotaPool: Record<string, unknown> | null = null;
  try {
    const raw = JSON.parse(readFileSync(join(home, "memory", "quota-pool.json"), "utf8").replace(/^\uFEFF/, "")) as Record<string, unknown>;
    if (raw["mode"] === "antigravity-pool") {
      quotaPool = raw;
    }
  } catch {
    quotaPool = null;
  }

  let restLeftMin: number | null = null;
  try {
    const raw = JSON.parse(readFileSync(join(home, "memory", "rest.json"), "utf8")) as { until?: unknown };
    const until = Number(raw.until);
    if (Number.isFinite(until) && until > Date.now()) restLeftMin = Math.ceil((until - Date.now()) / 60_000);
  } catch {
    restLeftMin = null;
  }

  let imagePrefs = { group: true, private: true };
  try {
    const raw = JSON.parse(readFileSync(join(home, "memory", "image-prefs.json"), "utf8")) as {
      group?: unknown;
      private?: unknown;
    };
    imagePrefs = { group: raw.group !== false, private: raw.private !== false };
  } catch {
    imagePrefs = { group: true, private: true };
  }

  let allowanceTurns: Array<{ turn: number; at: number; tokens: number; cost: number; matched: boolean }> = [];
  try {
    const raw = JSON.parse(readFileSync(join(home, "memory", "allowance-turns.json"), "utf8")) as {
      day?: string;
      turns?: Array<{ turn?: number; at?: number; tokens?: number; cost?: number; matched?: boolean }>;
    };
    if (raw.day === allowance?.day && Array.isArray(raw.turns)) {
      allowanceTurns = raw.turns
        .filter(
          (item): item is { turn: number; at: number; tokens: number; cost: number; matched: boolean } =>
            typeof item.turn === "number" &&
            typeof item.at === "number" &&
            typeof item.tokens === "number" &&
            typeof item.cost === "number" &&
            typeof item.matched === "boolean",
        )
        .map((item) => ({ ...item }));
    }
  } catch {
    allowanceTurns = [];
  }

  let backupAt = 0;
  for (const candidate of [join(home, "backups"), join(home, "backups", "conversations")]) {
    try {
      backupAt = Math.max(backupAt, statSync(candidate).mtimeMs);
    } catch {
      // 没有本地备份
    }
  }
  // 现在的备份直接传网盘，本机不留档；以 backup.ndjson 的成功记录为准。
  try {
    for (const line of readFileTailUtf8(join(home, "log", "backup.ndjson"), 64 * 1024).split("\n")) {
      if (line.trim() === "") continue;
      try {
        const entry = JSON.parse(line) as { ok?: unknown; ts?: unknown };
        if (entry.ok !== true || typeof entry.ts !== "string") continue;
        const at = Date.parse(entry.ts);
        if (Number.isFinite(at)) backupAt = Math.max(backupAt, at);
      } catch {
        // 跳过坏行
      }
    }
  } catch {
    // 还没有备份日志
  }
  let indexAt = indexEvent === undefined ? 0 : Date.parse(String(indexEvent["ts"] ?? ""));
  try {
    indexAt = Math.max(indexAt, statSync(join(home, "memory", ".index-done")).mtimeMs);
  } catch {
    // 还没建索引
  }
  let indexTotal = Number(indexEvent?.["total"] ?? 0);
  try {
    const lines = readFileSync(join(home, "memory", ".index-done"), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "").length;
    let docTotal = 0;
    try {
      const manifest = JSON.parse(readFileSync(join(home, "memory", ".doc-index.json"), "utf8")) as Record<string, unknown>;
      docTotal = Object.keys(manifest).length;
    } catch {
      docTotal = 0;
    }
    indexTotal = Math.max(indexTotal, lines + docTotal);
  } catch {
    // 没有索引清单就沿用日志里的数
  }
  let weeklyAt = 0;
  let weeklyDate = "";
  try {
    const files = readdirSync(join(home, "memory", "weekly"))
      .filter((name) => name.endsWith(".md"))
      .sort();
    const latest = files[files.length - 1];
    if (latest !== undefined) {
      weeklyDate = latest.slice(0, -3);
      weeklyAt = statSync(join(home, "memory", "weekly", latest)).mtimeMs;
    }
  } catch {
    // 还没写周记
  }

  const out: Record<string, unknown> = {
    now,
    allowance,
    quotaPool,
    allowanceTurns,
    home: {
      ledgerKB,
      lastLedgerAt,
      diaryToday,
      skills,
      indexTotal,
      backupAt,
      indexAt,
      weeklyAt,
      weeklyDate,
    },
    emotion: {
      valence: emotion["valence"] ?? 0,
      energy: emotion["energy"] ?? 0,
      anxiety: emotion["anxiety"] ?? 0,
      irritation: emotion["irritation"] ?? 0,
      loneliness: emotion["loneliness"] ?? 0,
      security: emotion["security"] ?? 0,
      boredom: boredomNow,
      baseline: emotion["baseline"] ?? null,
    },
    body: {
      stamina: state.body?.stamina ?? 0,
      fullness: state.body?.fullness ?? 0,
      fatigue: state.body?.fatigue ?? 0,
    },
    collapse: {
      value: collapse.value ?? 0,
      sleeping: (collapse.sleepUntil ?? 0) > now,
      frozenForMin: collapse.frozenUntil !== undefined && collapse.frozenUntil > now
        ? Math.round((collapse.frozenUntil - now) / 60_000)
        : 0,
    },
    mood: state.mood?.labels ?? [],
    doing: state.doing?.current ?? "",
    needs: (state.needs ?? []).map((need) => need.what ?? "").filter(Boolean),
    ocean: {
      openness: personality.openness ?? 0,
      conscientiousness: personality.conscientiousness ?? 0,
      extraversion: personality.extraversion ?? 0,
      agreeableness: personality.agreeableness ?? 0,
      neuroticism: personality.neuroticism ?? 0,
    },
    derived: personality._derived ?? {},
    runtime: {
      ...runtime,
      wakeAgeMin: runtime.lastWake > 0 ? Math.round((now - runtime.lastWake) / 60_000) : null,
      imageGroup: imagePrefs.group,
      imagePrivate: imagePrefs.private,
      restLeftMin,
      lastTalkMin: (() => {
        const raw = (state as { runtime?: { last_inbound_at?: unknown } }).runtime?.last_inbound_at;
        const at = Date.parse(String(raw ?? ""));
        return Number.isFinite(at) && at > 0 ? Math.round((now - at) / 60_000) : null;
      })(),
      lastFeelMin: (() => {
        const at = Number(readText(join(home, "memory", ".last-self-feel")));
        return Number.isFinite(at) && at > 0 ? Math.round((now - at) / 60_000) : null;
      })(),
    },
    events: tailEvents(home, 14).reverse(),
  };
  snapshotCache = { at: Date.now(), home, data: out };
  return out;
};

interface HistoryCache {
  at: number;
  data: Record<string, unknown>;
}
let historyCache: HistoryCache = { at: 0, data: {} };

const RANGES = [1, 6, 24, 72, 168] as const;
const downsample = <T>(arr: readonly T[], maxPoints: number): T[] => {
  if (arr.length <= maxPoints) return [...arr];
  const step = (arr.length - 1) / (maxPoints - 1);
  const out: T[] = [];
  for (let i = 0; i < maxPoints; i++) {
    out.push(arr[Math.round(i * step)]!);
  }
  return out;
};
const historyOf = (homeDir: string): Record<string, unknown> => {
  if (Date.now() - historyCache.at < 60_000 && historyCache.data["ranges"] !== undefined) {
    return historyCache.data;
  }
  const path = join(homeDir, "log", "host.ndjson");
  const now = Date.now();
  const cutoff7d = now - 7 * 24 * 3_600_000;
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const allSamples: Array<Record<string, number>> = [];
  const counts = { appraised: 0, talked: 0, wake: 0, group: 0, bored: 0 };

  try {
    const raw = readFileTailUtf8(path, 8 * 1024 * 1024);
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      const ts = Date.parse(String(event["ts"] ?? ""));
      if (!Number.isFinite(ts)) continue;
      if (event["event"] === "health" && ts >= cutoff7d) {
        allSamples.push({
          ts,
          valence: Number(event["valence"] ?? 0),
          energy: Number(event["energy"] ?? 0),
          anxiety: Number(event["anxiety"] ?? 0),
          irritation: Number(event["irritation"] ?? 0),
          loneliness: Number(event["loneliness"] ?? 0),
          security: Number(event["security"] ?? 0),
          boredom: Number(event["boredom"] ?? 0),
          sadness: Number(event["sadness"] ?? 0),
          collapse: Number(event["collapse"] ?? 0),
          stamina: Number(event["stamina"] ?? 0),
          fullness: Number(event["fullness"] ?? 0),
          fatigue: Number(event["fatigue"] ?? 0),
        });
      }
      if (ts >= midnight.getTime()) {
        if (event["event"] === "appraised") counts.appraised += 1;
        else if (event["event"] === "emotion-event" && event["what"] === "talked") counts.talked += 1;
        else if (event["event"] === "heartbeat-wake" && event["ok"] === true) counts.wake += 1;
        else if (event["event"] === "group-delivered") counts.group += 1;
        else if (event["event"] === "boredom-nudged") counts.bored += 1;
      }
    }
  } catch {
    // 没有日志就空着
  }

  const dims = [
    ["valence", "愉悦"],
    ["energy", "精力"],
    ["anxiety", "焦虑"],
    ["irritation", "烦躁"],
    ["loneliness", "孤独"],
    ["security", "安心"],
    ["boredom", "无聊"],
    ["sadness", "伤心"],
    ["collapse", "崩溃"],
    ["stamina", "体力"],
    ["fullness", "饱腹"],
    ["fatigue", "疲劳"],
  ] as const;

  const build = (hours: number): Record<string, unknown> => {
    const cutoff = now - hours * 3_600_000;
    const samples = allSamples.filter((sample) => (sample["ts"] ?? 0) >= cutoff);
    const stats = dims.map(([key, label]) => {
      const values = samples.map((sample) => sample[key] ?? 0);
      const first = values[0] ?? 0;
      const last = values[values.length - 1] ?? 0;
      return {
        key,
        label,
        min: values.length === 0 ? 0 : Math.min(...values),
        max: values.length === 0 ? 0 : Math.max(...values),
        avg: values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length,
        change: last - first,
        count: values.length,
      };
    });
    return { hours, samples: downsample(samples, 200), stats, counts, generatedAt: now };
  };

  const ranges: Record<string, unknown> = {};
  for (const hours of RANGES) ranges[String(hours)] = build(hours);
  const data = { ranges, counts, generatedAt: now };
  historyCache = { at: now, data };
  return data;
};


const PLUGIN_TOOL_NAMES = [
  "recall",
  "remember",
  "web_search",
  "web_fetch",
  "send_image",
  "wonder",
  "resolve_question",
  "adjust_personality",
  "look_bili",
  "observe",
  "set_image_receiving",
  "take_rest",
  "custom_event",
  "qq_reply",
  "list_stickers",
  "save_sticker",
  "send_sticker",
  "edit_profile",
  "lookup_person",
] as const;

interface ToolUsageCache {
  at: number;
  data: Record<string, unknown>;
}
let toolUsageCache: ToolUsageCache = { at: 0, data: {} };

/** 插件工具调用统计（只认 tool-call 事件；原生工具不记）。 */
const toolUsageOf = (homeDir: string): Record<string, unknown> => {
  if (Date.now() - toolUsageCache.at < 30_000 && toolUsageCache.data["tools"] !== undefined) return toolUsageCache.data;
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const stats = new Map<string, { name: string; today: number; total: number; lastAt: number }>();
  const knownTools = new Set<string>(PLUGIN_TOOL_NAMES);
  for (const name of PLUGIN_TOOL_NAMES) stats.set(name, { name, today: 0, total: 0, lastAt: 0 });
  let firstAt = 0;
  try {
    const raw = readFileSync(join(homeDir, "log", "host.ndjson"), "utf8");
    for (const line of raw.split("\n")) {
      if (!line.includes('"tool-call"')) continue;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (event["event"] !== "tool-call") continue;
      const name = String(event["name"] ?? "");
      if (name === "" || !knownTools.has(name)) continue;
      const entry = stats.get(name);
      if (entry === undefined) continue;
      entry.total += 1;
      const ts = Date.parse(String(event["ts"] ?? ""));
      if (Number.isFinite(ts)) {
        entry.lastAt = Math.max(entry.lastAt, ts);
        if (firstAt === 0 || ts < firstAt) firstAt = ts;
        if (ts >= midnight.getTime()) entry.today += 1;
      }
      stats.set(name, entry);
    }
  } catch {
    // 没有日志
  }
  const tools = [...stats.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const totals = tools.reduce(
    (acc, item) => ({ today: acc.today + item.today, total: acc.total + item.total }),
    { today: 0, total: 0 },
  );
  const data = {
    generatedAt: Date.now(),
    firstAt,
    tools,
    totals,
  };
  toolUsageCache = { at: Date.now(), data };
  return data;
};

const PAGE = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>索拉里斯 · 状态</title>
<style>
  :root { color-scheme: dark; --bg:#0e1420; --card:#16203040; --line:#2a3a55; --text:#dce7f7; --dim:#7f93b3; --blue:#5b9dff; --pink:#e17aa8; --green:#5fd08a; --yellow:#e8c25f; --orange:#e8a45f; --red:#e06c6c; --purple:#b48ce8; --sadness:#8ea2d8; }
  * { box-sizing:border-box; }
  body { margin:0; background:radial-gradient(circle at 30% 0%, #1b2a45, #0b101a 60%); color:var(--text); font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif; padding:24px; }
  h1 { font-size:20px; margin:0 0 4px; font-weight:600; letter-spacing:.5px; }
  .sub { color:var(--dim); font-size:12px; margin-bottom:18px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:14px; }
  .feed-card { margin-top:14px; }
  .glossary { margin:0 0 14px; background:var(--card); border:1px solid var(--line); border-radius:10px; padding:10px 14px; }
  .glossary summary { cursor:pointer; color:var(--text); font-size:13px; }
  .glossary .gloss-body { margin-top:10px; display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:10px 22px; font-size:12px; line-height:1.55; color:var(--dim); }
  .glossary code { color:#c7d2e4; background:#0b101a; padding:0 4px; border-radius:4px; }
  .glossary b { color:var(--text); font-weight:500; }
  .feedrow { display:flex; gap:8px; align-items:center; }
  .feedrow input { width:140px; background:#0b101a; color:var(--text); border:1px solid var(--line); border-radius:7px; padding:6px 8px; font-size:13px; }
  .feedrow button { background:#1b2b48; color:var(--text); border:1px solid #2f466b; border-radius:7px; padding:6px 14px; font-size:13px; cursor:pointer; }
  .feedrow button:hover { background:#253a5e; }
  .feed-msg { margin-top:6px; font-size:12px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; backdrop-filter:blur(6px); }
  .card h2 { font-size:12px; color:var(--dim); font-weight:500; margin:0 0 10px; letter-spacing:1px; text-transform:uppercase; }
  .bar { display:flex; align-items:center; gap:8px; margin:6px 0; }
  .bar label { width:44px; color:var(--dim); font-size:12px; }
  .track { flex:1; height:8px; border-radius:5px; background:#0a0f18; overflow:hidden; position:relative; }
  .fill { height:100%; border-radius:5px; transition:width .5s ease; }
  .val { width:44px; text-align:right; font-variant-numeric:tabular-nums; font-size:12px; color:var(--text); }
  .row { display:flex; justify-content:space-between; padding:4px 0; border-bottom:1px dashed #22314a; font-size:13px; }
  .row:last-child { border-bottom:0; }
  .k { color:var(--dim); }
  .pill { display:inline-block; padding:1px 8px; border-radius:99px; font-size:11px; border:1px solid var(--line); margin-right:6px; }
  .ok { color:var(--green); border-color:#2f5c43; }
  .warn { color:var(--yellow); border-color:#5c4f2f; }
  .bad { color:var(--red); border-color:#5c2f2f; }
  .events { font-size:12px; color:var(--dim); max-height:420px; overflow:auto; }
  .events details.ev { padding:5px 0; border-bottom:1px dashed #22314a; white-space:normal; word-break:break-word; }
  .events details.ev:last-child { border-bottom:0; }
  .events summary { cursor:pointer; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; list-style:none; }
  .events summary::-webkit-details-marker { display:none; }
  .events summary::before { content:'▸ '; color:var(--dim); }
  .events details[open] summary::before { content:'▾ '; }
  .events summary b { color:var(--text); font-weight:500; }
  .events .evp { color:var(--dim); }
  .events .evd { margin:6px 0 2px 16px; font-size:11px; line-height:1.55; }
  .events .evd .field { display:grid; grid-template-columns:130px minmax(0,1fr); gap:10px; padding:3px 0; border-bottom:1px solid #1a263b; }
  .events .evd .field:last-child { border-bottom:0; }
  .events .evd .fk { color:#7e8da8; }
  .events .evd .fv { color:#c7d2e4; white-space:pre-wrap; word-break:break-word; }
  .meter { font-size:28px; font-weight:600; }
  .muted { color:var(--dim); font-size:12px; }
  .hist .hrow { display:flex; align-items:center; gap:10px; margin:6px 0; }
  .hist .hb { width:44px; color:var(--dim); font-size:12px; }
  .hist .spark { flex:1; height:26px; }
  .hist .hstat { width:200px; text-align:right; font-size:12px; color:var(--text); font-variant-numeric:tabular-nums; }
  .hist .hcounts { margin-top:10px; color:var(--dim); font-size:12px; }
  .history-card { margin-top:14px; }
  .history-head { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:8px; }
  .history-head h2 { margin:0; }
  .history-controls { display:flex; align-items:center; gap:8px; }
  .history-controls select { background:#0a0f18; color:var(--text); border:1px solid var(--line); border-radius:8px; padding:3px 8px; font-size:12px; }
  .filters button { background:transparent; color:var(--dim); border:1px solid var(--line); border-radius:99px; padding:2px 10px; font-size:12px; cursor:pointer; }
  .filters button.active { color:var(--text); border-color:var(--blue); background:#5b9dff22; }
  .detail-head { display:flex; justify-content:space-between; align-items:flex-end; gap:16px; flex-wrap:wrap; margin-bottom:8px; }
  .detail-label { color:var(--dim); font-size:12px; margin-right:8px; }
  .detail-value { font-size:26px; font-weight:600; font-variant-numeric:tabular-nums; }
  .detail-stats { color:var(--dim); font-size:12px; font-variant-numeric:tabular-nums; }
  .detail-chart { width:100%; }
  .detail-chart svg { width:100%; height:280px; display:block; }
  .turn-card { margin-top:14px; }
  .turn-head { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; }
  .turn-head h2 { margin:0; }
  .turn-sum { color:var(--dim); font-size:12px; font-variant-numeric:tabular-nums; }
  .turns { max-height:320px; overflow:auto; }
  .turnrow { display:grid; grid-template-columns:90px 70px 100px 100px 60px; gap:10px; padding:4px 0; border-bottom:1px dashed #22314a; font-size:12px; font-variant-numeric:tabular-nums; }
  .turnrow:last-child { border-bottom:0; }
  .turnrow .t { color:var(--dim); }
  .turnrow .ok { color:var(--green); }
  .turnrow .est { color:var(--yellow); }
  .turnrow .cost { text-align:right; }
  .chart-tip { position:fixed; z-index:50; pointer-events:none; display:none; background:#0b101a; border:1px solid var(--line); border-radius:6px; padding:3px 8px; font-size:12px; color:var(--text); white-space:nowrap; box-shadow:0 4px 14px #0008; }
  .tabs { display:inline-flex; gap:4px; padding:4px; margin:4px 0 16px; background:#0b111d; border:1px solid var(--line); border-radius:12px; box-shadow:inset 0 1px 0 #ffffff0a; }
  .tabs a { display:inline-flex; align-items:center; gap:6px; color:var(--dim); text-decoration:none; border:1px solid transparent; border-radius:8px; padding:6px 16px; font-size:13px; font-weight:500; transition:all .15s ease; }
  .tabs a:hover { color:var(--text); background:#ffffff0c; }
  .tabs a.active { color:#fff; background:linear-gradient(180deg, #5b9dff38, #5b9dff1f); border-color:#5b9dff66; box-shadow:0 2px 10px #5b9dff22; }
  .topbar { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; margin:4px 0 16px; }
  .topbar .tabs { margin:0; }
  .sw-group { display:inline-flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .voice-sw { display:inline-flex; align-items:center; gap:8px; padding:6px 14px; border-radius:999px; border:1px solid var(--line); background:#0b111d; color:var(--text); font-size:12px; cursor:pointer; transition:all .15s ease; }
  .voice-sw:hover { border-color:#5b9dff88; background:#121c30; }
  .voice-sw:disabled { opacity:.6; cursor:wait; }
  .voice-sw .dot { width:8px; height:8px; border-radius:50%; background:var(--dim); }
  .voice-sw.on { border-color:#34d39966; background:#34d39914; }
  .voice-sw.on .dot { background:#34d399; box-shadow:0 0 8px #34d39988; }
  .voice-sw.busy { border-color:#fbbf2466; background:#fbbf2414; }
  .voice-sw.busy .dot { background:#fbbf24; }
</style></head>
<body>
<h1>索拉里斯</h1>
<div class="sub">本地实时状态 · 每 2 秒刷新 · <span id="clock"></span></div>
<div class="topbar">
  <div class="tabs"><a class="active" href="/">状态</a><a href="/tools">工具</a><a href="/voice">语音</a><a href="/chat">对话</a></div>
  <div class="sw-group">
    <button id="seeNowBtn" class="voice-sw" title="开启或关闭实时屏幕视觉（See Now）。开启后实时观察屏幕，关闭后立即停采且模型无法自行打开"><span class="dot"></span><span id="seeNowLabel">实时视觉：检测中…</span></button>
    <button id="voiceSvcBtn" class="voice-sw" title="开启或关闭本地语音服务（关闭后立即释放全部 GPU 显存）"><span class="dot"></span><span id="voiceSvcLabel">语音服务：检测中…</span></button>
  </div>
</div>
<details class="glossary">
  <summary>事件字段说明（点开对照）</summary>
  <div class="gloss-body">
    <div>
      <b>通用字段</b><br>
      <code>ts</code> 事件时间（ISO，UTC）<br>
      <code>event</code> 事件名<br>
      <code>ok</code> 这次动作是否真的成功；<code>false</code> 通常只是跳过/检查<br>
      <code>reason</code> 跳过或失败原因<br>
      <code>roots</code> 当时还在运行的会话列表<br>
      <code>sessionId</code> 涉及的她自己的会话<br>
      <code>chars</code> 文本/描述字数<br>
      <code>count</code> 数量<br>
      <code>name</code> 工具、表情或图片名<br>
      <code>scope</code> 工具注册范围
    </div>
    <div>
      <b>情绪/评估</b><br>
      <code>what</code> 评估出的事件类型，如 talked / praised / ignored / left-long<br>
      <code>intensity</code> 0~1，事件对她的分量<br>
      <code>why</code> 评估器给的一句话依据<br>
      <code>channel</code> 渠道，如 QQ 私聊 / 群<br>
      <code>speaker</code> 说话人<br>
      <code>image</code> 视觉模型对图片的事实描述
    </div>
    <div>
      <b>心跳 / 醒来</b><br>
      <code>heartbeat-wake</code> 心跳检查是否叫醒她<br>
      <code>ok=false reason=below-threshold</code> 没到阈值，正常跳过<br>
      <code>reason=tick</code> 每拍例行检查<br>
      <code>reason=timer-armed:60000</code> 已排下一拍<br>
      <code>reason=sent</code> 真的叫醒了她
    </div>
    <div>
      <b>图片 / 表情</b><br>
      <code>vision-caption-ok</code> 视觉描述成功，<code>text</code> 是描述内容<br>
      <code>vision-caption-failed</code> 描述失败，<code>error</code> 是原因<br>
      <code>save-sticker-attempt</code> 尝试存表情，<code>local</code> 是否用本机原图<br>
      <code>save-sticker-format</code> 实际格式，<code>animated</code> 是否动图<br>
      <code>sent-image / qq-delivered-image</code> 图片已发出/已投递
    </div>
    <div>
      <b>额度 / 假死</b><br>
      <code>quota-pool-sync / quota-pool-fullness</code> 订阅额度池与饱腹同步（5h / 周池，不可手动投喂，到点自动刷新）<br>
      <code>fullness</code> 饱腹 0~1（额度池模式下取 5h/周剩余较低值）<br>
      <code>allowance-empty</code> 额度池见底进入假死<br>
      <code>standard-*</code> 标准预设/工具挂载过程
    </div>
    <div>
      <b>其它常见</b><br>
      <code>plugin-apply</code> 插件装载<br>
      <code>tools-registered</code> 工具注册，<code>names</code> 是清单<br>
      <code>qq-bridge-start / connected / closed</code> QQ 桥接状态<br>
      <code>heartbeat-start / dashboard-started</code> 心跳与网页启动<br>
      <code>group-buffered / group-delivered</code> 群消息缓冲/投递
    </div>
  </div>
</details>
<div class="grid" id="root"></div>
<div class="card feed-card"><h2 id="quotaCardTitle">投喂 / 额度 / 唤醒</h2>
  <div id="poolBox" style="display:none">
    <div id="poolBars"></div>
    <div class="feedrow" style="margin-top:8px">
      <div id="poolMeta" class="muted" style="flex:1;font-size:12px">等待同步额度池…</div>
      <button id="refreshPoolBtn">刷新额度池</button>
    </div>
    <div id="poolMsg" class="muted feed-msg"></div>
  </div>
  <div id="rmbBox">
    <div class="feedrow"><input id="feedAmount" type="number" min="0.01" max="1000" step="0.01" placeholder="投喂金额（元）"><button id="feedBtn">投喂</button></div>
    <div id="feedMsg" class="muted feed-msg"></div>
    <div class="feedrow" style="margin-top:8px"><input id="baseAmount" type="number" min="0.01" max="1000" step="0.01" placeholder="每日基础额度（元）"><button id="baseBtn">保存基础额度</button></div>
    <div id="baseMsg" class="muted feed-msg"></div>
  </div>
  <div class="feedrow" style="margin-top:8px"><input id="wakeNote" type="text" maxlength="120" placeholder="唤醒附言（可选，不填直接叫醒）"><button id="wakeBtn">强行唤醒</button></div>
  <div id="wakeMsg" class="muted feed-msg"></div>
</div>
<div class="card">
  <h2>群白名单</h2>
  <div id="groupList" class="muted">加载中…</div>
  <div class="feedrow" style="margin-top:8px">
    <input id="groupInput" type="text" placeholder="群号，例如 700031">
    <button id="groupAdd">添加</button>
  </div>
  <div id="groupMsg" class="muted feed-msg"></div>
</div>
<div class="card history-card">
  <div class="history-head">
    <h2 id="history-title">状态变化 · 24 小时</h2>
    <div class="history-controls">
      <select id="hrange">
        <option value="1">1 小时</option>
        <option value="6">6 小时</option>
        <option value="24" selected>24 小时</option>
        <option value="72">3 天</option>
        <option value="168">7 天</option>
      </select>
      <span class="filters" id="groups">
        <button data-filter="all" class="active">全部</button>
        <button data-filter="emotion">情绪</button>
        <button data-filter="body">身体</button>
      </span>
      <select id="hdim" title="单条维度">
        <option value="">单条维度…</option>
        <optgroup label="情绪">
          <option value="valence">愉悦</option>
          <option value="energy">精力</option>
          <option value="anxiety">焦虑</option>
          <option value="irritation">烦躁</option>
          <option value="loneliness">孤独</option>
          <option value="security">安心</option>
          <option value="boredom">无聊</option>
          <option value="sadness">伤心</option>
          <option value="collapse">崩溃</option>
        </optgroup>
        <optgroup label="身体">
          <option value="stamina">体力</option>
          <option value="fullness">饱腹</option>
          <option value="fatigue">疲劳</option>
        </optgroup>
      </select>
    </div>
  </div>
  <div id="hist" class="hist">统计加载中…</div>
</div>
<div class="card turn-card">
  <div class="turn-head"><h2 id="turnTitle">今日调用明细</h2><span id="turn-sum" class="turn-sum"></span></div>
  <div id="turns" class="turns">统计加载中…</div>
</div>
<script>
const $ = (id) => document.getElementById(id);
const pct = (v) => Math.max(0, Math.min(100, Number(v) * 100));
const fixed = (v) => Number(v).toFixed(2);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const colorFor = (v) => v > .7 ? 'var(--red)' : v > .45 ? 'var(--yellow)' : 'var(--green)';

function bar(label, value, color, display) {
  const shown = display === undefined ? value : display;
  return '<div class="bar"><label>' + label + '</label><div class="track"><div class="fill" style="width:' + pct(value) + '%;background:' + color + '"></div></div><div class="val">' + fixed(shown) + '</div></div>';
}
function row(k, v) { return '<div class="row"><span class="k">' + k + '</span><span>' + v + '</span></div>'; }

function fmtTok(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k';
  return String(n);
}

function renderTurns(s) {
  const q = s.quotaPool;
  if (q && q.mode === 'antigravity-pool') {
    const titleEl = $('turnTitle');
    if (titleEl) titleEl.textContent = '会话额度与缓存统计';
    const ctxPct = q.contextSize ? ((q.contextUsed || 0) / q.contextSize * 100).toFixed(1) + '%' : '—';
    const totalIn = (q.inputTokens || 0) + (q.cachedReadTokens || 0);
    const cacheHit = totalIn > 0 ? ((q.cachedReadTokens || 0) / totalIn * 100).toFixed(1) + '%' : '—';
    $('turn-sum').textContent = (q.modelId || 'Gemini Neon') + ' · 订阅额度池（零额外计费）';
    $('turns').innerHTML = [
      row('当前上下文', fmtTok(q.contextUsed) + ' / ' + fmtTok(q.contextSize) + ' (' + ctxPct + ')'),
      row('会话累计 Token', fmtTok(q.totalTokens)),
      row('输入 / 缓存命中', fmtTok(q.inputTokens) + ' / ' + fmtTok(q.cachedReadTokens) + '（命中率 ' + cacheHit + '）'),
      row('输出 / 思考', fmtTok(q.outputTokens) + ' / ' + fmtTok(q.thinkingTokens)),
    ].join('');
    return;
  }
  const titleEl = $('turnTitle');
  if (titleEl) titleEl.textContent = '今日调用明细';
  const turns = (s.allowanceTurns || []).slice().sort((a, b) => b.at - a.at);
  const matched = turns.filter((item) => item.matched).length;
  const actual = turns.filter((item) => item.matched).reduce((sum, item) => sum + item.cost, 0);
  $('turn-sum').textContent = '实际 ' + matched + ' / 共 ' + turns.length + ' · ¥' + fixed(actual);
  if (turns.length === 0) {
    $('turns').innerHTML = '<div class="muted">还没有可配对的调用</div>';
    return;
  }
  $('turns').innerHTML = turns.map((item) => {
    const tokens = item.tokens >= 1_000_000 ? (item.tokens / 1_000_000).toFixed(2) + 'M' : Math.round(item.tokens / 1000) + 'k';
    const time = new Date(item.at).toLocaleTimeString('zh-CN', { hour12: false });
    return '<div class="turnrow"><span class="t">' + time + '</span><span>#' + item.turn + '</span>' +
      '<span>' + tokens + '</span><span class="cost">¥' + item.cost.toFixed(4) + '</span>' +
      '<span class="' + (item.matched ? 'ok' : 'est') + '">' + (item.matched ? '实际' : '估算') + '</span></div>';
  }).join('');
}

function renderQuotaCard(q) {
  const titleEl = $('quotaCardTitle');
  const poolBox = $('poolBox');
  const rmbBox = $('rmbBox');
  if (!q || q.mode !== 'antigravity-pool') {
    if (titleEl) titleEl.textContent = '投喂 / 额度 / 唤醒';
    if (poolBox) poolBox.style.display = 'none';
    if (rmbBox) rmbBox.style.display = '';
    return;
  }
  if (titleEl) titleEl.textContent = 'Antigravity 额度池 / 唤醒';
  if (poolBox) poolBox.style.display = '';
  if (rmbBox) rmbBox.style.display = 'none';
  const barColor = (p) => p <= 15 ? 'var(--red)' : p <= 40 ? 'var(--yellow)' : 'var(--green)';
  const five = typeof q.fiveHourPct === 'number' ? q.fiveHourPct : 100;
  const week = typeof q.weeklyPct === 'number' ? q.weeklyPct : 100;
  const barHtml = (label, p, reset) =>
    '<div class="bar"><label>' + label + '</label><div class="track"><div class="fill" style="width:' + Math.max(0, Math.min(100, p)) + '%;background:' + barColor(p) + '"></div></div><div class="val">' + Math.round(p) + '%</div></div>' +
    (reset ? '<div class="muted" style="font-size:11px;margin:-2px 0 6px 66px">重置：' + escapeHtml(reset) + '</div>' : '');
  const poolBars = $('poolBars');
  if (poolBars) {
    poolBars.innerHTML =
      barHtml('5小时池', five, q.fiveHourReset || '') +
      barHtml('周额度池', week, q.weeklyReset || '');
  }
  const poolMeta = $('poolMeta');
  if (poolMeta) {
    const syncText = q.updatedAt ? clockTime(q.updatedAt) + ' · ' + relativeTime(q.updatedAt) : '未知';
    poolMeta.textContent = '主池：' + (q.activePool || 'Gemini Models') + ' · 饱腹 ' + Math.round((q.effectivePct ?? 0)) + '% · 更新于 ' + syncText;
  }
}

const OPEN_EVENTS_KEY = 'solaris-open-events';
const openEventKeys = new Set();
try {
  for (const key of JSON.parse(sessionStorage.getItem(OPEN_EVENTS_KEY) || '[]')) {
    if (typeof key === 'string' && key !== '') openEventKeys.add(key);
  }
} catch {
  // 存不了就不恢复
}
const persistOpenEvents = () => {
  try { sessionStorage.setItem(OPEN_EVENTS_KEY, JSON.stringify([...openEventKeys])); } catch { /* ignore */ }
};
document.addEventListener('toggle', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLDetailsElement) || !target.classList.contains('ev')) return;
  if (target.open) openEventKeys.add(target.dataset.key || '');
  else openEventKeys.delete(target.dataset.key || '');
  persistOpenEvents();
}, true);

function render(s) {
  for (const el of document.querySelectorAll('.events details.ev[open]')) {
    const key = el.dataset.key;
    if (key) openEventKeys.add(key);
  }
  const openEvents = openEventKeys;
  const e = s.emotion, b = s.body, c = s.collapse, r = s.runtime;
  const mood = (s.mood || []).join('、') || '—';
  const status = [];
  status.push(
    r.qqConnected && r.qqLoginOk === false
      ? '<span class="pill bad">QQ 登录失效</span>'
      : '<span class="pill ' + (r.qqConnected ? 'ok' : r.qqReconnecting ? 'warn' : 'bad') + '">QQ ' +
        (r.qqConnected ? '已连接' : r.qqReconnecting ? '重连中' : '断开') +
        '</span>',
  );
  if (r.wechatConnected !== undefined) {
    status.push(
      r.wechatConnected && r.wechatLoginOk === false
        ? '<span class="pill bad">微信登录失效</span>'
        : '<span class="pill ' + (r.wechatConnected ? 'ok' : r.wechatReconnecting ? 'warn' : 'bad') + '">微信 ' +
          (r.wechatConnected ? '已连接' : r.wechatReconnecting ? '重连中' : '断开') +
          '</span>',
    );
  }
  if (c.sleeping) status.push('<span class="pill bad">晕厥中</span>');
  if (r.restLeftMin !== null) status.push('<span class="pill warn">小憩中 · 剩 ' + r.restLeftMin + ' 分</span>');
  if (s.quotaPool && s.quotaPool.mode === 'antigravity-pool') {
    if (s.quotaPool.empty) status.push('<span class="pill bad">额度池见底 · 假死</span>');
  } else if (s.allowance && s.allowance.empty) {
    status.push('<span class="pill bad">粮仓空了 · 假死</span>');
  }
  if (r.pendingFeel) status.push('<span class="pill warn">待 feel</span>');
  if (r.pendingQq > 0) status.push('<span class="pill warn">QQ 待发 ' + r.pendingQq + '</span>');
  if ((r.pendingWechat ?? 0) > 0) {
    status.push('<span class="pill warn">微信待发 ' + r.pendingWechat + '</span>');
  }

  $('root').innerHTML = [
    '<div class="card"><h2>情绪六维</h2>' +
      bar('愉悦', (e.valence + 1) / 2, 'var(--blue)', e.valence) +
      bar('精力', e.energy, 'var(--green)') +
      bar('焦虑', e.anxiety, 'var(--red)') +
      bar('烦躁', e.irritation, 'var(--red)') +
      bar('孤独', e.loneliness, 'var(--pink)') +
      bar('安心', e.security, 'var(--green)') +
      '<div class="muted" style="margin-top:8px">心情标签：' + mood + '</div></div>',

    '<div class="card"><h2>现在</h2>' +
      row('手头在做', r.observation ? '上次观察 · ' + Math.max(0, Math.round((Date.now() - r.observation.at) / 60000)) + ' 分钟前 · ' + (r.observation.note || '—') : '最近没观察') +
      row('想要', (s.needs || []).join('、') || '—') +
      row('身体', '体力 ' + fixed(b.stamina) + ' / 饱腹 ' + fixed(b.fullness) + ' / 疲劳 ' + fixed(b.fatigue)) +
      row('无聊刻度', fixed(e.boredom)) +
      row('崩溃刻度', '<span class="meter" style="color:' + colorFor(c.value) + '">' + fixed(c.value) + '</span>') +
      (c.frozenForMin ? row('冻结剩余', c.frozenForMin + ' 分钟') : '') +
      '<div style="margin-top:10px">' + status.join('') + '</div></div>',

    '<div class="card"><h2>连接与节奏</h2>' +
      row('距上次有人找她', r.lastTalkMin === null ? '—' : r.lastTalkMin + ' 分钟') +
      row('距上次主动醒来', r.wakeAgeMin === null ? '—' : r.wakeAgeMin + ' 分钟') +
      row('上次评估', r.lastFeelMin === null ? '—' : r.lastFeelMin + ' 分钟') +
      row('群缓冲', (r.groups || []).length === 0 ? '空' : r.groups.map(g => g.id + '：' + g.lines + ' 行 / ' + g.images + ' 图').join('；')) +
      row('QQ 登录', r.qqLoginOk === null || r.qqLoginOk === undefined ? '还没检测' : r.qqLoginOk ? '有效' + (r.qqLoginUserId ? ' · ' + r.qqLoginUserId : '') : '失效 · ' + (r.qqLoginReason || '未知')) +
      row('微信登录', r.wechatLoginOk === null || r.wechatLoginOk === undefined ? '还没检测' : r.wechatLoginOk ? '有效' + (r.wechatSelfId ? ' · ' + r.wechatSelfId : '') : '失效 · ' + (r.wechatLoginReason || '未知')) +
      row('微信待发队列', String(r.pendingWechat ?? 0)) +
      row('收图', '群图' + (r.imageGroup ? '开' : '关') + ' / 私聊图' + (r.imagePrivate ? '开' : '关')) +
      row('休息', r.restLeftMin === null ? '没在休息' : '小憩中 · 剩 ' + r.restLeftMin + ' 分钟') +
      '</div>',

    '<div class="card"><h2>人格刻度</h2>' +
      Object.entries(s.ocean).map(([k, v]) => row(k, fixed(v))).join('') +
      (s.derived && Object.keys(s.derived).length ? row('派生', Object.entries(s.derived).map(([k, v]) => k + ' ' + fixed(v)).join(' · ')) : '') +
      '</div>',

    '<div class="card" style="grid-column:span 2"><h2>家底</h2>' +
      row('账本', s.home.ledgerKB + ' KB' + (s.home.lastLedgerAt ? ' · 最近 ' + new Date(s.home.lastLedgerAt).toLocaleTimeString('zh-CN', { hour12: false }) : '')) +
      row('今日日记', s.home.diaryToday ? '写了' : '还没写') +
      row('技能', s.home.skills + ' 个') +
      row('记忆索引', s.home.indexTotal > 0 ? s.home.indexTotal + ' 条' : '还没建') +
      row('索引更新', s.home.indexAt ? clockTime(s.home.indexAt) + ' · ' + relativeTime(s.home.indexAt) : '还没建') +
      row('备份', s.home.backupAt ? clockTime(s.home.backupAt) + ' · ' + relativeTime(s.home.backupAt) : '还没备份') +
      row('周记', s.home.weeklyDate ? s.home.weeklyDate + ' · ' + relativeTime(s.home.weeklyAt) : '还没写') +
      (s.quotaPool && s.quotaPool.mode === 'antigravity-pool'
        ? row('计费模式', 'Antigravity 订阅额度池') +
          row('主额度池', escapeHtml(s.quotaPool.activePool || 'Gemini Models') + ' · 5h ' + (s.quotaPool.fiveHourPct ?? '?') + '% · 周 ' + (s.quotaPool.weeklyPct ?? '?') + '%') +
          row('有效饱腹', Math.round(s.quotaPool.effectivePct ?? 0) + '%' + (s.quotaPool.updatedAt ? ' · ' + clockTime(s.quotaPool.updatedAt) : '')) +
          ((Array.isArray(s.quotaPool.pools) && s.quotaPool.pools.length > 1)
            ? s.quotaPool.pools
                .filter((p) => p.name !== s.quotaPool.activePool)
                .map((p) => row('其他池', escapeHtml(p.name) + ' · 5h ' + (p.fiveHourPct ?? '?') + '% · 周 ' + (p.weeklyPct ?? '?') + '%'))
                .join('')
            : '')
        : row('基础额度', s.allowance ? '¥' + fixed(Math.max(0, s.allowance.limitYuan - s.allowance.topUpYuan)) : '还没结算') +
          row('额度', s.allowance ? '¥' + fixed(s.allowance.limitYuan) + ' · 已用 ¥' + fixed(s.allowance.spentYuan) + ' · 剩 ¥' + fixed(Math.max(0, s.allowance.limitYuan - s.allowance.spentYuan)) + (s.allowance.topUpYuan > 0 ? ' · 投喂 ¥' + fixed(s.allowance.topUpYuan) : '') : '还没结算') +
          row('账户余额', s.allowance && s.allowance.balanceYuan !== null ? '¥' + fixed(s.allowance.balanceYuan) : '未知')) +
      '</div>',

    '<div class="card" style="grid-column:span 2"><h2>最近事件</h2><div class="events">' +
      s.events.map((ev, index) => {
        const stable = JSON.stringify(Object.fromEntries(
          Object.entries(ev).filter(([name]) => name !== 'ts' && name !== 'event'),
        ));
        const key = String(ev.ts || '') + '|' + String(ev.event || '') + '|' + stable;
        const fields = Object.entries(ev)
          .filter(([name]) => name !== 'ts' && name !== 'event')
          .map(([name, value]) => '<div class="field"><span class="fk">' + escapeHtml(name) +
            '</span><span class="fv">' + escapeHtml(typeof value === 'string' ? value : JSON.stringify(value, null, 2)) +
            '</span></div>')
          .join('');
        return '<details class="ev" data-key="' + escapeHtml(key) + '"' + (openEvents.has(key) ? ' open' : '') +
          '><summary><span>' + new Date(ev.ts).toLocaleTimeString('zh-CN', { hour12: false }) +
          '</span> <b>' + (ev.event || '?') + '</b></summary><div class="evd">' +
          (fields || '<div class="field"><span class="fk">—</span><span class="fv"></span></div>') +
          '</div></details>';
      }).join('') +
      '</div></div>',

  ].join('');

  $('clock').textContent = new Date(s.now).toLocaleTimeString('zh-CN', { hour12: false });
  renderQuotaCard(s.quotaPool);
  renderTurns(s);
}

const TOKEN = new URLSearchParams(location.search).get('token');
const withToken = (path) => TOKEN ? path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(TOKEN) : path;

const refreshPoolBtn = document.getElementById('refreshPoolBtn');
const poolMsg = document.getElementById('poolMsg');
async function refreshQuotaPoolNow() {
  if (refreshPoolBtn) refreshPoolBtn.disabled = true;
  if (poolMsg) poolMsg.textContent = '正在向 Antigravity 查询实时额度池…';
  try {
    const res = await fetch(withToken('/api/chat/usage'), { method: 'POST' });
    const data = await res.json();
    if (!data.ok) {
      if (poolMsg) poolMsg.textContent = data.error || '查询失败。';
      return;
    }
    if (poolMsg) poolMsg.textContent = '额度池与饱腹值已同步。';
    void tick();
  } catch (error) {
    if (poolMsg) poolMsg.textContent = '查询失败：' + String(error).slice(0, 80);
  } finally {
    if (refreshPoolBtn) refreshPoolBtn.disabled = false;
  }
}
refreshPoolBtn?.addEventListener('click', () => void refreshQuotaPoolNow());

const feedBtn = document.getElementById('feedBtn');
const feedInput = document.getElementById('feedAmount');
const feedMsg = document.getElementById('feedMsg');
async function feedAllowance() {
  const amount = Number(feedInput && feedInput.value);
  if (!Number.isFinite(amount) || amount < 0.01 || amount > 1000) {
    if (feedMsg) feedMsg.textContent = '金额要在 0.01 到 1000 之间。';
    return;
  }
  if (feedMsg) feedMsg.textContent = '投喂中…';
  try {
    const res = await fetch(withToken('/api/feed'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount }),
    });
    const data = await res.json();
    if (!data.ok) {
      if (feedMsg) feedMsg.textContent = data.error || '投喂失败。';
      return;
    }
    if (feedMsg) feedMsg.textContent = '已投喂 ¥' + amount.toFixed(2) + '；今日额度 ¥' + data.limitYuan + '，剩 ¥' + data.remainingYuan + '，饱腹 ' + Number(data.fullness ?? 0).toFixed(2) + '。';
    if (feedInput) feedInput.value = '';
    void tick();
  } catch (error) {
    if (feedMsg) feedMsg.textContent = '投喂失败：' + String(error).slice(0, 80);
  }
}
feedBtn?.addEventListener('click', () => void feedAllowance());
feedInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void feedAllowance();
});

const baseBtn = document.getElementById('baseBtn');
const baseInput = document.getElementById('baseAmount');
const baseMsg = document.getElementById('baseMsg');
async function setBaseAllowance() {
  const dailyYuan = Number(baseInput && baseInput.value);
  if (!Number.isFinite(dailyYuan) || dailyYuan < 0.01 || dailyYuan > 1000) {
    if (baseMsg) baseMsg.textContent = '基础额度要在 0.01 到 1000 之间。';
    return;
  }
  if (baseMsg) baseMsg.textContent = '保存中…';
  try {
    const res = await fetch(withToken('/api/allowance-base'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dailyYuan }),
    });
    const data = await res.json();
    if (!data.ok) {
      if (baseMsg) baseMsg.textContent = data.error || '保存失败。';
      return;
    }
    if (baseMsg) baseMsg.textContent = '基础额度已改为 ¥' + Number(data.baseYuan).toFixed(2) + '；今日额度 ¥' + data.limitYuan + '，饱腹 ' + Number(data.fullness).toFixed(2) + '。';
    if (baseInput) baseInput.value = '';
    void tick();
  } catch (error) {
    if (baseMsg) baseMsg.textContent = '保存失败：' + String(error).slice(0, 80);
  }
}
baseBtn?.addEventListener('click', () => void setBaseAllowance());

const wakeBtn = document.getElementById('wakeBtn');
const wakeNote = document.getElementById('wakeNote');
const wakeMsg = document.getElementById('wakeMsg');
async function forceWakeHer() {
  const note = wakeNote ? String(wakeNote.value || '').trim() : '';
  if (wakeMsg) wakeMsg.textContent = '唤醒中…';
  try {
    const res = await fetch(withToken('/api/force-wake'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ note }),
    });
    const data = await res.json();
    if (!data.ok) {
      if (wakeMsg) wakeMsg.textContent = data.error || '唤醒失败。';
      return;
    }
    if (wakeMsg) wakeMsg.textContent = data.message || '已强行唤醒。';
    if (wakeNote) wakeNote.value = '';
    void tick();
  } catch (error) {
    if (wakeMsg) wakeMsg.textContent = '唤醒失败：' + String(error).slice(0, 80);
  }
}
wakeBtn?.addEventListener('click', () => void forceWakeHer());
wakeNote?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void forceWakeHer();
});
baseInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void setBaseAllowance();
});

async function tick() {
  try {
    const res = await fetch(withToken('/api/status'), { cache: 'no-store' });
    render(await res.json());
    paintHistory();
  } catch (error) {
    $('root').innerHTML = '<div class="card">连不上她家里的状态服务。</div>';
  }
}

function spark(samples, key, color, min, max) {
  if (!samples || samples.length < 2) return '<div class="muted">样本还不够</div>';
  const W = 100, H = 26, pad = 3;
  const span = max - min || 1;
  const points = samples.map((sample, i) => {
    const x = (i / (samples.length - 1)) * W;
    const value = Number(sample[key]);
    const ratio = Number.isFinite(value) ? (value - min) / span : 0;
    const y = H - pad - Math.max(0, Math.min(1, ratio)) * (H - pad * 2);
    return x.toFixed(2) + ',' + y.toFixed(2);
  }).join(' ');
  return '<svg class="spark" data-key="' + key + '" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"><polyline points="' + points + '" fill="none" stroke="' + color + '" stroke-width="1.2" vector-effect="non-scaling-stroke"/></svg>';
}

const BODY_KEYS = ['stamina', 'fullness', 'fatigue'];

function timeLabel(ts) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const date = (d.getMonth() + 1) + '/' + d.getDate();
  return (Number(historyRange) >= 72 ? date + ' ' : '') + hh + ':' + mm;
}

function relativeTime(ms) {
  if (!ms) return '—';
  const diff = Date.now() - ms;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return Math.round(diff / 60_000) + ' 分钟前';
  if (diff < 86_400_000) return Math.round(diff / 3_600_000) + ' 小时前';
  return new Date(ms).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

function clockTime(ms) {
  return ms ? new Date(ms).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' }) : '';
}

let sparkSeries = {};
let detailChartState = null;
const chartTip = document.createElement('div');
chartTip.className = 'chart-tip';
document.body.appendChild(chartTip);

function showTip(text, event) {
  chartTip.textContent = text;
  chartTip.style.display = 'block';
  const pad = 12;
  const left = Math.min(window.innerWidth - chartTip.offsetWidth - 8, event.clientX + pad);
  const top = Math.min(window.innerHeight - chartTip.offsetHeight - 8, event.clientY + pad);
  chartTip.style.left = Math.max(8, left) + 'px';
  chartTip.style.top = Math.max(8, top) + 'px';
}

function hideTip() {
  chartTip.style.display = 'none';
}

function bindSparkCharts() {
  document.querySelectorAll('svg.spark').forEach((svg) => {
    const key = svg.dataset.key;
    const series = sparkSeries[key];
    if (!series || series.samples.length < 2) return;
    svg.addEventListener('mousemove', (event) => {
      const rect = svg.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
      const index = Math.round(ratio * (series.samples.length - 1));
      const sample = series.samples[index];
      if (!sample) return;
      showTip(timeLabel(sample.ts) + ' · ' + series.label + ' ' + fixed(sample[key]), event);
    });
    svg.addEventListener('mouseleave', hideTip);
  });
}

function bindDetailChart(state) {
  const svg = document.getElementById('detail-svg');
  if (!svg || state.samples.length < 2) return;
  const guide = document.getElementById('detail-guide');
  const dot = document.getElementById('detail-dot');
  svg.addEventListener('mousemove', (event) => {
    const ctm = svg.getScreenCTM();
    let plotX = 0;
    if (ctm !== null) {
      const point = svg.createSVGPoint();
      point.x = event.clientX;
      point.y = event.clientY;
      plotX = point.matrixTransform(ctm.inverse()).x;
    } else {
      const rect = svg.getBoundingClientRect();
      plotX = ((event.clientX - rect.left) / Math.max(1, rect.width)) * state.W;
    }
    plotX = Math.max(state.L, Math.min(state.W - state.R, plotX));
    const ratio = Math.max(0, Math.min(1, (plotX - state.L) / (state.W - state.L - state.R)));
    const index = Math.round(ratio * (state.samples.length - 1));
    const sample = state.samples[index];
    if (!sample) return;
    const x = state.L + (index / (state.samples.length - 1)) * (state.W - state.L - state.R);
    const y = state.T + (1 - (Number(sample[state.key]) - state.min) / (state.max - state.min)) * (state.H - state.T - state.B);
    if (guide) {
      // 竖线贴着鼠标；圆点仍落在最近的采样点上。
      guide.setAttribute('x1', String(plotX));
      guide.setAttribute('x2', String(plotX));
      guide.setAttribute('y1', String(state.T));
      guide.setAttribute('y2', String(state.H - state.B));
      guide.setAttribute('opacity', '0.7');
    }
    if (dot) {
      dot.setAttribute('cx', String(x));
      dot.setAttribute('cy', String(y));
      dot.setAttribute('opacity', '1');
    }
    showTip(timeLabel(sample.ts) + ' · ' + state.label + ' ' + fixed(sample[state.key]), event);
  });
  svg.addEventListener('mouseleave', () => {
    hideTip();
    if (guide) guide.setAttribute('opacity', '0');
    if (dot) dot.setAttribute('opacity', '0');
  });
}

function countsLine(c) {
  return '<div class="hcounts">今天：评估 ' + (c.appraised || 0) + ' 次 · talked ' + (c.talked || 0) + ' · 叫醒 ' + (c.wake || 0) + ' 次 · 群投递 ' + (c.group || 0) + ' 批 · 无聊提示 ' + (c.bored || 0) + '</div>';
}

// 每个维度的关键阈值（和插件里的提醒/闸门对应）
const THRESHOLDS = {
  valence: [{ v: -0.1, label: '偏低提醒' }, { v: 0.6, label: '偏高提醒' }],
  energy: [{ v: 0.3, label: '低' }, { v: 0.8, label: '高' }],
  security: [{ v: 0.4, label: '低' }, { v: 0.85, label: '高' }],
  anxiety: [{ v: 0.6, label: '高提醒' }],
  irritation: [{ v: 0.7, label: '高提醒' }],
  loneliness: [{ v: 0.6, label: '高提醒' }],
  boredom: [{ v: 0.3, label: '提醒阈值' }],
  sadness: [{ v: 0.5, label: '伤心偏高' }],
  collapse: [{ v: 0.8, label: '临界' }, { v: 1, label: '晕厥' }],
  stamina: [{ v: 0.2, label: '低' }],
  fullness: [{ v: 0.2, label: '饿' }],
  fatigue: [{ v: 0.8, label: '疲惫' }],
};

function renderDetail(stat, h) {
  const W = 900, H = 280, L = 54, R = 24, T = 18, B = 40;
  const min = stat.key === 'valence' ? -1 : 0;
  const max = 1;
  const samples = h.samples || [];
  const state = { W, H, L, R, T, B, min, max, key: stat.key, label: stat.label, samples };
  if (samples.length < 2) return '<div class="muted">样本还不够</div>' + countsLine(h.counts || {});
  const n = samples.length;
  const x = (i) => L + (i / (n - 1)) * (W - L - R);
  const y = (v) => T + (1 - (Number(v) - min) / (max - min)) * (H - T - B);

  let grid = '';
  let yLabels = '';
  for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
    const value = min + (max - min) * ratio;
    const yy = y(value);
    grid += '<line x1="' + L + '" y1="' + yy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + yy.toFixed(1) + '" stroke="#2a3a55" stroke-width="1" stroke-dasharray="2 4"/>';
    yLabels += '<text x="' + (L - 8) + '" y="' + (yy + 4).toFixed(1) + '" fill="#7f93b3" font-size="11" text-anchor="end">' + fixed(value) + '</text>';
  }

  let thresholdLines = '';
  for (const threshold of THRESHOLDS[stat.key] || []) {
    if (threshold.v < min || threshold.v > max) continue;
    const yy = y(threshold.v);
    thresholdLines +=
      '<line x1="' + L + '" y1="' + yy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + yy.toFixed(1) + '" stroke="#e8c25f" stroke-width="1" stroke-dasharray="6 4" opacity="0.7"/>' +
      '<text x="' + (W - R - 4) + '" y="' + (yy - 4).toFixed(1) + '" fill="#e8c25f" font-size="11" text-anchor="end" opacity="0.9">' + threshold.label + ' ' + fixed(threshold.v) + '</text>';
  }

  let xLabels = '';
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  for (const ratio of ticks) {
    const index = Math.round(ratio * (n - 1));
    const sample = samples[index];
    if (!sample) continue;
    xLabels += '<text x="' + x(index).toFixed(1) + '" y="' + (H - 14) + '" fill="#7f93b3" font-size="11" text-anchor="middle">' + timeLabel(sample.ts) + '</text>';
  }

  const points = samples.map((sample, i) => x(i).toFixed(1) + ',' + y(sample[stat.key]).toFixed(1)).join(' ');
  const baseY = (H - B).toFixed(1);
  const area = 'M ' + x(0).toFixed(1) + ',' + baseY + ' L ' + points.replace(/ /g, ' L ') + ' L ' + x(n - 1).toFixed(1) + ',' + baseY + ' Z';
  const last = samples[n - 1][stat.key];
  const lastX = x(n - 1);
  const lastY = y(last);

  const color = { valence: 'var(--blue)', energy: 'var(--green)', anxiety: 'var(--red)', irritation: 'var(--red)', loneliness: 'var(--pink)', security: 'var(--green)', boredom: 'var(--purple)', sadness: 'var(--sadness)', collapse: 'var(--yellow)', stamina: 'var(--green)', fullness: 'var(--orange)', fatigue: 'var(--red)' }[stat.key] || 'var(--blue)';
  const change = stat.change >= 0 ? '+' + fixed(stat.change) : fixed(stat.change);

  const svg =
    '<div class="detail-chart"><svg id="detail-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet">' +
    grid + yLabels + thresholdLines + xLabels +
    '<path d="' + area + '" fill="' + color + '" opacity="0.12"/>' +
    '<polyline points="' + points + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="' + lastX.toFixed(1) + '" cy="' + lastY.toFixed(1) + '" r="4" fill="' + color + '"/>' +
    '<text x="' + (lastX - 8) + '" y="' + (lastY - 10) + '" fill="' + color + '" font-size="12" text-anchor="end">' + fixed(last) + '</text>' +
    '<line id="detail-guide" x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (H - B) + '" stroke="#7f93b3" stroke-width="1" stroke-dasharray="3 3" opacity="0"/>' +
    '<circle id="detail-dot" cx="' + lastX.toFixed(1) + '" cy="' + lastY.toFixed(1) + '" r="5" fill="' + color + '" stroke="#0e1420" stroke-width="2" opacity="0"/>' +
    '</svg></div>';

  detailChartState = state;
  return '<div class="detail-head"><div><span class="detail-label">' + stat.label + '</span><span class="detail-value">' + fixed(last) + '</span></div>' +
    '<div class="detail-stats">最低 ' + fixed(stat.min) + ' · 最高 ' + fixed(stat.max) + ' · 均值 ' + fixed(stat.avg) + ' · 变化 ' + change + '</div></div>' +
    svg + countsLine(h.counts || {});
}

function renderHistory(h) {
  const stats = h.stats || [];
  if (historyDim !== '') {
    const stat = stats.find((item) => item.key === historyDim);
    if (stat) {
      $('hist').innerHTML = renderDetail(stat, h);
      bindDetailChart(detailChartState);
      return;
    }
  }
  const colors = { valence: 'var(--blue)', energy: 'var(--green)', anxiety: 'var(--red)', irritation: 'var(--red)', loneliness: 'var(--pink)', security: 'var(--green)', boredom: 'var(--purple)', sadness: 'var(--sadness)', collapse: 'var(--yellow)', stamina: 'var(--green)', fullness: 'var(--orange)', fatigue: 'var(--red)' };
  const visible = stats.filter(x => historyDim !== '' ? x.key === historyDim : historyGroup === 'all' || (historyGroup === 'body' ? BODY_KEYS.includes(x.key) : !BODY_KEYS.includes(x.key)));
  sparkSeries = {};
  for (const item of visible) sparkSeries[item.key] = { samples: h.samples || [], label: item.label };
  const rows = visible.map(x => {
    const change = x.change >= 0 ? '+' + fixed(x.change) : fixed(x.change);
    return '<div class="hrow"><span class="hb">' + x.label + '</span>' +
      spark(h.samples, x.key, colors[x.key], x.key === 'valence' ? -1 : 0, 1) +
      '<span class="hstat">' + fixed(x.min) + '~' + fixed(x.max) + ' · 均 ' + fixed(x.avg) + ' · <span style="color:' + (x.change >= 0 ? 'var(--green)' : 'var(--red)') + '">' + change + '</span></span></div>';
  }).join('');
  $('hist').innerHTML = rows + countsLine(h.counts || {});
  bindSparkCharts();
}

const HISTORY = __HISTORY__;
const RANGE_NAMES = { '1': '1 小时', '6': '6 小时', '24': '24 小时', '72': '3 天', '168': '7 天' };
let historyRange = '24';
let historyGroup = 'all';
let historyDim = '';

function paintHistory() {
  const box = $('hist');
  if (!box) return;
  const h = (HISTORY.ranges || {})[historyRange] || { samples: [], stats: [], counts: {} };
  const title = $('history-title');
  if (title) title.textContent = '状态变化 · ' + (RANGE_NAMES[historyRange] || historyRange);
  renderHistory(h);
}

$('hrange').addEventListener('change', (event) => {
  historyRange = event.target.value;
  paintHistory();
});
document.querySelectorAll('#groups button').forEach((button) => {
  button.addEventListener('click', () => {
    historyGroup = button.dataset.filter;
    historyDim = '';
    $('hdim').value = '';
    document.querySelectorAll('#groups button').forEach((item) => item.classList.toggle('active', item === button));
    paintHistory();
  });
});
$('hdim').addEventListener('change', (event) => {
  historyDim = event.target.value;
  if (historyDim !== '') {
    document.querySelectorAll('#groups button').forEach((item) => item.classList.remove('active'));
  } else {
    document.querySelectorAll('#groups button').forEach((item) => item.classList.toggle('active', item.dataset.filter === historyGroup));
  }
  paintHistory();
});
const initialDim = new URLSearchParams(location.search).get('dim');
if (initialDim) {
  historyDim = initialDim;
  const select = document.getElementById('hdim');
  if (select) select.value = initialDim;
  document.querySelectorAll('#groups button').forEach((item) => item.classList.remove('active'));
  paintHistory();
}

let groupList = [];

function renderGroups() {
  const box = document.getElementById('groupList');
  if (!box) return;
  if (groupList.length === 0) {
    box.innerHTML = '<span class="muted">白名单是空的：群消息不会投给她。</span>';
    return;
  }
  box.innerHTML = groupList
    .map(function (id) {
      return '<div class="feedrow" style="justify-content:space-between"><span>' + id + '</span><button data-group="' + id + '">移出</button></div>';
    })
    .join('');
  box.querySelectorAll('button[data-group]').forEach(function (button) {
    button.addEventListener('click', function () {
      saveGroups(groupList.filter(function (id) { return id !== button.dataset.group; }));
    });
  });
}

async function loadGroups() {
  try {
    const response = await fetch('/api/groups');
    const data = await response.json();
    groupList = Array.isArray(data.groups) ? data.groups : [];
    renderGroups();
  } catch (error) {
    document.getElementById('groupList').textContent = '读不到白名单。';
  }
}

async function saveGroups(list) {
  const msg = document.getElementById('groupMsg');
  try {
    const response = await fetch('/api/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ groups: list }),
    });
    const data = await response.json();
    if (!data.ok) {
      msg.textContent = data.error || '没保存上。';
      return;
    }
    groupList = data.groups;
    renderGroups();
    msg.textContent = '已保存。';
  } catch (error) {
    msg.textContent = '保存失败。';
  }
}

document.getElementById('groupAdd').addEventListener('click', function () {
  const input = document.getElementById('groupInput');
  const id = input.value.trim();
  if (!/^\d{5,12}$/.test(id)) {
    document.getElementById('groupMsg').textContent = '群号要写成 5~12 位数字。';
    return;
  }
  if (groupList.includes(id)) {
    document.getElementById('groupMsg').textContent = '这个群已经在白名单里了。';
    return;
  }
  saveGroups(groupList.concat([id]));
  input.value = '';
});
loadGroups();

const voiceSvcBtn = document.getElementById('voiceSvcBtn');
const voiceSvcLabel = document.getElementById('voiceSvcLabel');
let voiceSvcRunning = false;
let voiceSvcBusy = false;
async function pollVoiceService() {
  if (!voiceSvcBtn || !voiceSvcLabel) return;
  try {
    const r = await fetch(withToken('/api/voice/service'), { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    voiceSvcRunning = Boolean(d.running);
    voiceSvcBusy = Boolean(d.starting);
    if (voiceSvcRunning) {
      voiceSvcBtn.className = 'voice-sw on';
      voiceSvcLabel.textContent = '语音服务：已启用（点此关闭释放显存）';
      voiceSvcBtn.disabled = false;
    } else if (voiceSvcBusy) {
      voiceSvcBtn.className = 'voice-sw busy';
      voiceSvcLabel.textContent = '语音服务：启动加载模型中…';
      voiceSvcBtn.disabled = true;
    } else {
      voiceSvcBtn.className = 'voice-sw';
      voiceSvcLabel.textContent = '语音服务：已关闭 · 0 显存（点此启用）';
      voiceSvcBtn.disabled = false;
    }
  } catch {}
}
if (voiceSvcBtn) {
  voiceSvcBtn.addEventListener('click', async () => {
    voiceSvcBtn.disabled = true;
    const action = voiceSvcRunning ? 'stop' : 'start';
    voiceSvcBtn.className = 'voice-sw busy';
    voiceSvcLabel.textContent = action === 'stop' ? '语音服务：正在关闭释放显存…' : '语音服务：正在启动模型…';
    try {
      await fetch(withToken('/api/voice/service'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
    } catch {}
    setTimeout(pollVoiceService, 800);
  });
  pollVoiceService();
  setInterval(pollVoiceService, 3000);
}

const seeNowBtn = document.getElementById('seeNowBtn');
const seeNowLabel = document.getElementById('seeNowLabel');
let seeNowEnabled = false;
async function pollSeeNow() {
  if (!seeNowBtn || !seeNowLabel) return;
  try {
    const r = await fetch(withToken('/api/see-now/toggle'), { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    seeNowEnabled = Boolean(d.enabled);
    const loaded = d.loaded !== false;
    if (seeNowEnabled) {
      seeNowBtn.className = 'voice-sw on';
      seeNowLabel.textContent = '实时视觉：允许按需开启（点此禁用）';
    } else {
      seeNowBtn.className = 'voice-sw';
      seeNowLabel.textContent = '实时视觉：已禁用（点此允许）';
    }
    seeNowBtn.disabled = false;
  } catch {}
}
if (seeNowBtn) {
  seeNowBtn.addEventListener('click', async () => {
    seeNowBtn.disabled = true;
    const action = seeNowEnabled ? 'off' : 'on';
    seeNowBtn.className = 'voice-sw busy';
    seeNowLabel.textContent = action === 'off' ? '实时视觉：正在关闭…' : '实时视觉：正在开启…';
    try {
      await fetch(withToken('/api/see-now/toggle'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
    } catch {}
    setTimeout(pollSeeNow, 400);
  });
  pollSeeNow();
  setInterval(pollSeeNow, 3000);
}

tick();
setInterval(tick, 2000);tick();
setInterval(tick, 2000);

</script>
</body></html>`;

const TOOLS_PAGE = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>索拉里斯 · 工具</title>
<style>
  :root { color-scheme: dark; --bg:#0e1420; --card:#16203040; --line:#2a3a55; --text:#dce7f7; --dim:#7f93b3; --blue:#5b9dff; --green:#5fd08a; --yellow:#e8c25f; --red:#e06c6c; --purple:#b48ce8; --sadness:#8ea2d8; }
  * { box-sizing:border-box; }
  body { margin:0; background:radial-gradient(circle at 30% 0%, #1b2a45, #0b101a 60%); color:var(--text); font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif; padding:24px; }
  h1 { font-size:20px; margin:0 0 4px; font-weight:600; letter-spacing:.5px; }
  .sub { color:var(--dim); font-size:12px; margin-bottom:14px; }
  .tabs { display:inline-flex; gap:4px; padding:4px; margin:4px 0 16px; background:#0b111d; border:1px solid var(--line); border-radius:12px; box-shadow:inset 0 1px 0 #ffffff0a; }
  .tabs a { display:inline-flex; align-items:center; gap:6px; color:var(--dim); text-decoration:none; border:1px solid transparent; border-radius:8px; padding:6px 16px; font-size:13px; font-weight:500; transition:all .15s ease; }
  .tabs a:hover { color:var(--text); background:#ffffff0c; }
  .tabs a.active { color:#fff; background:linear-gradient(180deg, #5b9dff38, #5b9dff1f); border-color:#5b9dff66; box-shadow:0 2px 10px #5b9dff22; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:12px; margin-bottom:14px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px 16px; }
  .card .k { color:var(--dim); font-size:12px; }
  .card .v { font-size:24px; font-weight:600; font-variant-numeric:tabular-nums; margin-top:2px; }
  .panel { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; }
  .panel-head { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:10px; }
  .panel-head h2 { font-size:12px; color:var(--dim); font-weight:500; margin:0; letter-spacing:1px; text-transform:uppercase; }
  .panel-head button { background:transparent; color:var(--dim); border:1px solid var(--line); border-radius:99px; padding:2px 10px; font-size:12px; cursor:pointer; }
  .panel-head button.active { color:var(--text); border-color:var(--blue); background:#5b9dff22; }
  .toolrow { display:grid; grid-template-columns:170px 1fr 120px 110px; gap:10px; align-items:center; padding:5px 0; border-bottom:1px dashed #22314a; font-size:13px; }
  .toolrow:last-child { border-bottom:0; }
  .tname { font-family:Consolas,monospace; color:var(--text); }
  .tname.unused { color:var(--dim); }
  .track { height:8px; border-radius:5px; background:#0a0f18; overflow:hidden; }
  .fill { height:100%; border-radius:5px; background:var(--green); }
  .num { text-align:right; font-variant-numeric:tabular-nums; color:var(--dim); }
  .num b { color:var(--text); font-weight:500; }
  .last { text-align:right; font-size:12px; color:var(--dim); }
  .tag { display:inline-block; font-size:11px; color:var(--yellow); border:1px solid #e8c25f55; border-radius:99px; padding:0 7px; margin-left:6px; }
  .foot { color:var(--dim); font-size:12px; margin-top:10px; }
</style></head>
<body>
<h1>索拉里斯 · 工具</h1>
<div class="sub" id="gen">插件工具调用统计（不含 read/write/pwsh 等原生工具）</div>
<div class="tabs"><a href="/">状态</a><a class="active" href="/tools">工具</a><a href="/voice">语音</a><a href="/chat">对话</a></div>
<div class="cards" id="summary"></div>
<div class="panel">
  <div class="panel-head"><h2>全部插件工具</h2><button id="unused">只看没用过</button></div>
  <div id="table"></div>
  <div class="foot" id="foot"></div>
</div>
<script>
const $ = (id) => document.getElementById(id);
const TOKEN = new URLSearchParams(location.search).get('token');
const withToken = (path) => TOKEN ? path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(TOKEN) : path;
const fixed = (v) => Number(v).toFixed(0);
const ago = (ms) => {
  if (!ms) return '—';
  const diff = Date.now() - ms;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return Math.round(diff / 60000) + ' 分钟前';
  if (diff < 86400000) return Math.round(diff / 3600000) + ' 小时前';
  return new Date(ms).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
};
let onlyUnused = false;

function render(data) {
  const tools = data.tools || [];
  const totals = data.totals || { today: 0, total: 0 };
  const used = tools.filter((tool) => tool.total > 0).length;
  const max = Math.max(1, ...tools.map((tool) => tool.total));
  $('summary').innerHTML =
    '<div class="card"><div class="k">今日调用</div><div class="v">' + fixed(totals.today) + '</div></div>' +
    '<div class="card"><div class="k">累计调用</div><div class="v">' + fixed(totals.total) + '</div></div>' +
    '<div class="card"><div class="k">用过的工具</div><div class="v">' + used + ' / ' + tools.length + '</div></div>' +
    '<div class="card"><div class="k">从未用过</div><div class="v">' + (tools.length - used) + '</div></div>';
  const rows = tools.filter((tool) => !onlyUnused || tool.total === 0).map((tool) => {
    const width = tool.total === 0 ? 0 : Math.max(2, (tool.total / max) * 100);
    const tag = tool.total === 0 ? '<span class="tag">未用过</span>' : '';
    return '<div class="toolrow"><span class="tname' + (tool.total === 0 ? ' unused' : '') + '">' + tool.name + tag + '</span>' +
      '<span class="track"><span class="fill" style="width:' + width.toFixed(1) + '%"></span></span>' +
      '<span class="num">今日 <b>' + fixed(tool.today) + '</b> · 共 <b>' + fixed(tool.total) + '</b></span>' +
      '<span class="last">' + ago(tool.lastAt) + '</span></div>';
  }).join('');
  $('table').innerHTML = rows || '<div style="color:var(--dim)">没有符合条件的工具</div>';
  const first = data.firstAt ? new Date(data.firstAt).toLocaleString('zh-CN', { hour12: false }) : '—';
  $('foot').textContent = '统计起点：' + first + ' · 只记录插件注册的工具调用';
  $('gen').textContent = '插件工具调用统计（不含 read/write/pwsh 等原生工具）· ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

async function tick() {
  try {
    const res = await fetch(withToken('/api/tools'), { cache: 'no-store' });
    render(await res.json());
  } catch (error) {
    $('table').innerHTML = '<div style="color:var(--red)">连不上工具统计服务</div>';
  }
}
$('unused').addEventListener('click', () => {
  onlyUnused = !onlyUnused;
  $('unused').classList.toggle('active', onlyUnused);
  tick();
});
tick();
setInterval(tick, 2000);
</script>
</body></html>`;

export function startDashboard(options: DashboardOptions): { stop: () => void; port: number } {
  const token = options.token ?? "";
  const cookieName = "solaris_dash";
  const cookiesOf = (header: string | undefined): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const part of (header ?? "").split(";")) {
      const index = part.indexOf("=");
      if (index > 0) out[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }
    return out;
  };
  const authorized = (req: { headers: Record<string, string | string[] | undefined> }, url: URL): boolean => {
    if (token === "") return true;
    if (url.searchParams.get("token") === token) return true;
    const cookie = req.headers.cookie;
    const header = Array.isArray(cookie) ? cookie.join(";") : cookie;
    return cookiesOf(header)[cookieName] === token;
  };

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (!authorized(req, url)) {
      res.writeHead(401, { "content-type": "text/plain; charset=utf-8" });
      res.end("需要 token：在地址后加 ?token=...");
      return;
    }
    if (url.searchParams.get("token") === token && token !== "") {
      res.setHeader("set-cookie", `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax`);
    }
    if (options.extraRoutes !== undefined) {
      void Promise.resolve(options.extraRoutes(req, res, url))
        .then((handled) => {
          if (!handled) continueBuiltins();
        })
        .catch((err) => {
          if (!res.headersSent) {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: String(err) }));
          }
        });
      return;
    }
    continueBuiltins();
    function continueBuiltins(): void {
    const sendCompressed = (contentType: string, text: string, status = 200): void => {
      const ae = String(req.headers["accept-encoding"] ?? "");
      if (ae.includes("gzip") && text.length >= 1024) {
        const gz = gzipSync(Buffer.from(text, "utf8"), { level: 6 });
        res.writeHead(status, {
          "content-type": contentType,
          "content-encoding": "gzip",
          "content-length": String(gz.length),
          vary: "Accept-Encoding",
          "cache-control": "no-store",
        });
        res.end(gz);
        return;
      }
      const rawBuf = Buffer.from(text, "utf8");
      res.writeHead(status, {
        "content-type": contentType,
        "content-length": String(rawBuf.length),
        "cache-control": "no-store",
      });
      res.end(rawBuf);
    };

    if (url.pathname === "/chat" || url.pathname.startsWith("/api/chat/")) {
      const upstreamPort = Number(process.env["SOLARIS_CHAT_UPSTREAM_PORT"] ?? "7798") || 7798;
      if (upstreamPort === options.port) {
        res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
        res.end("对话引擎尚未就绪");
        return;
      }
      const fwdUrl = new URL(url.pathname + url.search, `http://127.0.0.1:${upstreamPort}`);
      fwdUrl.searchParams.delete("token");
      const method = req.method ?? "GET";
      const forward = (bodyBuf: Buffer): void => {
        const fwdHeaders: Record<string, string | string[]> = {};
        if (req.headers["content-type"]) fwdHeaders["content-type"] = req.headers["content-type"];
        if (req.headers["accept"]) fwdHeaders["accept"] = req.headers["accept"];
        if (method === "POST" || method === "PUT" || method === "PATCH") {
          fwdHeaders["content-length"] = String(bodyBuf.length);
        }
        const upstream = httpRequest(
          {
            hostname: "127.0.0.1",
            port: upstreamPort,
            path: fwdUrl.pathname + fwdUrl.search,
            method,
            headers: fwdHeaders,
          },
          (upRes) => {
            const ct = String(upRes.headers["content-type"] ?? "application/octet-stream");
            const isSse = ct.includes("text/event-stream");
            if (isSse) {
              res.writeHead(upRes.statusCode ?? 200, {
                "content-type": ct,
                "cache-control": "no-cache",
                connection: "keep-alive",
                "x-accel-buffering": "no",
              });
              res.flushHeaders();
              upRes.pipe(res);
              return;
            }
            const chunks: Buffer[] = [];
            upRes.on("data", (c: Buffer) => chunks.push(c));
            upRes.on("end", () => {
              const rawText = Buffer.concat(chunks).toString("utf8");
              sendCompressed(ct, rawText, upRes.statusCode ?? 200);
            });
          },
        );
        upstream.on("error", () => {
          if (!res.headersSent) {
            res.writeHead(502, { "content-type": "text/html; charset=utf-8" });
            res.end(
              `<!doctype html><meta charset="utf-8"><body style="background:#080d16;color:#e6edf7;font:14px/1.7 sans-serif;padding:32px"><h2>Antigravity 对话引擎（端口 ${upstreamPort}）未运行</h2><p>请先启动体验版，或回到 <a style="color:#5b9dff" href="/">状态页</a>。</p></body>`,
            );
          }
        });
        res.on("close", () => {
          if (!res.writableEnded) upstream.destroy();
        });
        if (bodyBuf.length > 0) upstream.write(bodyBuf);
        upstream.end();
      };

      if (method === "POST" || method === "PUT" || method === "PATCH") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => forward(Buffer.concat(chunks)));
      } else {
        forward(Buffer.alloc(0));
      }
      return;
    }
    if (url.pathname === "/" || url.pathname === "") {
      sendCompressed("text/html; charset=utf-8", PAGE.replace("__HISTORY__", JSON.stringify(historyOf(options.homeDir))));
      return;
    }
    if (url.pathname === "/tools") {
      sendCompressed("text/html; charset=utf-8", TOOLS_PAGE);
      return;
    }
    if (url.pathname === "/voice") {
      sendCompressed("text/html; charset=utf-8", VOICE_PAGE);
      return;
    }
    if (url.pathname === "/api/voice/turn" && req.method === "POST") {
      if (options.voiceTurn === undefined) {
        res.writeHead(501, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "当前宿主未启用实时语音桥接" }));
        return;
      }
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 20_000) req.destroy();
      });
      req.on("end", () => {
        void (async () => {
          try {
            const parsed = JSON.parse(body) as { text?: unknown; speaker?: unknown; mode?: unknown };
            const text = typeof parsed.text === "string" ? parsed.text.trim() : "";
            const speaker = typeof parsed.speaker === "string" && parsed.speaker.trim() !== "" ? parsed.speaker.trim() : "爸";
            const mode = parsed.mode === "call" ? "call" : "message";
            if (text === "") {
              res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ ok: false, error: "text 不能为空" }));
              return;
            }
            const result = await options.voiceTurn!(text, speaker, mode);
            res.writeHead(result.ok ? 200 : 503, {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
            });
            res.end(JSON.stringify(result));
          } catch (error) {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: String(error instanceof Error ? error.message : error).slice(0, 160) }));
          }
        })();
      });
      return;
    }
    if (url.pathname === "/api/voice/turn-stream" && req.method === "POST") {
      if (options.voiceTurn === undefined) {
        res.writeHead(501, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "当前宿主未启用实时语音桥接" }));
        return;
      }
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 20_000) req.destroy();
      });
      req.on("end", () => {
        void (async () => {
          let parsed: { text?: unknown; speaker?: unknown; mode?: unknown };
          try {
            parsed = JSON.parse(body) as { text?: unknown; speaker?: unknown; mode?: unknown };
          } catch {
            res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "invalid json" }));
            return;
          }
          const text = typeof parsed.text === "string" ? parsed.text.trim() : "";
          const speaker = typeof parsed.speaker === "string" && parsed.speaker.trim() !== "" ? parsed.speaker.trim() : "爸";
          const mode = parsed.mode === "call" ? "call" : "message";
          if (text === "") {
            res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "text 不能为空" }));
            return;
          }
          res.writeHead(200, {
            "content-type": "application/x-ndjson; charset=utf-8",
            "cache-control": "no-store",
            "x-accel-buffering": "no",
          });
          res.flushHeaders?.();
          try {
            const result = await options.voiceTurn!(text, speaker, mode, (delta) => {
              if (!res.writableEnded && delta !== "") {
                res.write(JSON.stringify({ type: "delta", text: delta }) + "\n");
              }
            });
            if (!res.writableEnded) {
              res.write(JSON.stringify({ type: "done", ...result }) + "\n");
              res.end();
            }
          } catch (error) {
            if (!res.writableEnded) {
              res.write(
                JSON.stringify({
                  type: "done",
                  ok: false,
                  error: String(error instanceof Error ? error.message : error).slice(0, 160),
                }) + "\n",
              );
              res.end();
            }
          }
        })();
      });
      return;
    }
    if (url.pathname === "/api/voice/session" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 20_000) req.destroy();
      });
      req.on("end", () => {
        void (async () => {
          try {
            const parsed = body.trim() === "" ? {} : (JSON.parse(body) as {
              action?: unknown;
              summary?: unknown;
              durationSec?: unknown;
              endedBy?: unknown;
              peer?: unknown;
              direction?: unknown;
            });
            const action = parsed.action === "end" ? "end" : "start";
            const summary = typeof parsed.summary === "string" ? parsed.summary.slice(0, 2000) : "";
            const durationSec = typeof parsed.durationSec === "number" && Number.isFinite(parsed.durationSec) ? Math.max(0, Math.round(parsed.durationSec)) : undefined;
            const endedBy = parsed.endedBy === "solaris" ? "solaris" : "user";
            const peer = typeof parsed.peer === "string" && parsed.peer.trim() !== "" ? parsed.peer.trim().slice(0, 60) : undefined;
            const direction = parsed.direction === "outbound" ? "outbound" : "inbound";
            const result = (await options.voiceSession?.(action, summary, durationSec, endedBy, peer, direction)) ?? { ok: true };
            res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
            res.end(JSON.stringify(result));
          } catch (error) {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: String(error).slice(0, 160) }));
          }
        })();
      });
      return;
    }
    if (url.pathname === "/api/voice/incoming" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 8_000) req.destroy();
      });
      req.on("end", () => {
        void (async () => {
          try {
            const parsed = body.trim() === "" ? {} : (JSON.parse(body) as { caller?: unknown; window?: unknown });
            const caller = typeof parsed.caller === "string" && parsed.caller.trim() !== "" ? parsed.caller.trim().slice(0, 60) : "对方";
            const win = typeof parsed.window === "string" ? parsed.window.slice(0, 80) : "";
            const result = (await options.voiceIncoming?.(caller, win)) ?? { ok: true };
            res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
            res.end(JSON.stringify(result));
          } catch (error) {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: String(error).slice(0, 160) }));
          }
        })();
      });
      return;
    }
    if (url.pathname === "/api/voice/service" && (req.method === "GET" || req.method === "POST")) {
      if (req.method === "GET") {
        void (async () => {
          try {
            const result = (await options.voiceService?.("status")) ?? { ok: false, running: false };
            res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
            res.end(JSON.stringify(result));
          } catch (error) {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, running: false, error: String(error).slice(0, 160) }));
          }
        })();
        return;
      }
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 4_000) req.destroy();
      });
      req.on("end", () => {
        void (async () => {
          try {
            const parsed = body.trim() === "" ? {} : (JSON.parse(body) as { action?: unknown });
            const action = parsed.action === "stop" ? "stop" : parsed.action === "start" ? "start" : "status";
            const result = (await options.voiceService?.(action)) ?? { ok: false, running: false, error: "not configured" };
            res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
            res.end(JSON.stringify(result));
          } catch (error) {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, running: false, error: String(error).slice(0, 160) }));
          }
        })();
      });
      return;
    }
    if (url.pathname === "/api/see-now/toggle" && (req.method === "GET" || req.method === "POST")) {
      if (req.method === "GET") {
        void (async () => {
          try {
            const result = (await options.seeNowService?.("status")) ?? { ok: false, enabled: false };
            res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
            res.end(JSON.stringify(result));
          } catch (error) {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, enabled: false, error: String(error).slice(0, 160) }));
          }
        })();
        return;
      }
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 4_000) req.destroy();
      });
      req.on("end", () => {
        void (async () => {
          try {
            const parsed = body.trim() === "" ? {} : (JSON.parse(body) as { action?: unknown });
            const action = parsed.action === "off" ? "off" : parsed.action === "on" ? "on" : "status";
            const result = (await options.seeNowService?.(action)) ?? { ok: false, enabled: false, error: "not configured" };
            res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
            res.end(JSON.stringify(result));
          } catch (error) {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, enabled: false, error: String(error).slice(0, 160) }));
          }
        })();
      });
      return;
    }
    if (url.pathname.startsWith("/api/voice-sidecar/")) {
      const subPath = url.pathname.slice("/api/voice-sidecar".length);
      const targetPath = subPath === "/health" ? "/health" : `/api${subPath}`;
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 100_000) req.destroy();
      });
      req.on("end", () => {
        const payload = body.length > 0 ? Buffer.from(body, "utf8") : undefined;
        const proxyReq = httpRequest(
          {
            hostname: "127.0.0.1",
            port: 7790,
            path: targetPath,
            method: req.method ?? "GET",
            headers: payload
              ? { "content-type": "application/json", "content-length": payload.length }
              : {},
            timeout: 15_000,
          },
          (proxyRes) => {
            const chunks: Buffer[] = [];
            proxyRes.on("data", (c: Buffer) => chunks.push(c));
            proxyRes.on("end", () => {
              res.writeHead(proxyRes.statusCode ?? 502, {
                "content-type": String(proxyRes.headers["content-type"] ?? "application/json; charset=utf-8"),
                "cache-control": "no-store",
              });
              res.end(Buffer.concat(chunks));
            });
          },
        );
        proxyReq.on("timeout", () => proxyReq.destroy(new Error("timeout")));
        proxyReq.on("error", () => {
          res.writeHead(503, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          res.end(JSON.stringify({ ok: false, error: "voice-sidecar offline" }));
        });
        if (payload) proxyReq.write(payload);
        proxyReq.end();
      });
      return;
    }
    if (url.pathname === "/api/tools") {
      try {
        const body = JSON.stringify(toolUsageOf(options.homeDir));
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(body);
      } catch (error) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(error).slice(0, 200) }));
      }
      return;
    }
    if (url.pathname === "/api/feed" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 10_000) req.destroy();
      });
      req.on("end", () => {
        try {
          if (existsSync(join(options.homeDir, "memory", "quota-pool.json"))) {
            res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "当前为 Antigravity 订阅额度池模式，不支持手动投喂，需等待额度池自动刷新。" }));
            return;
          }
          const parsed = JSON.parse(body) as { amount?: unknown };
          const amount = Number(parsed.amount);
          if (!Number.isFinite(amount) || amount < 0.01 || amount > 1000) {
            res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "投喂金额要在 0.01 到 1000 之间" }));
            return;
          }
          const result = topUpAllowance(options.homeDir, Number(amount.toFixed(2)));
          res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          res.end(JSON.stringify({ ok: true, ...result }));
        } catch (error) {
          res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: String(error).slice(0, 120) }));
        }
      });
      return;
    }
    if (url.pathname === "/api/allowance-base" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 10_000) req.destroy();
      });
      req.on("end", () => {
        try {
          if (existsSync(join(options.homeDir, "memory", "quota-pool.json"))) {
            res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "当前为 Antigravity 订阅额度池模式，无需设置每日人民币基础额度。" }));
            return;
          }
          const parsed = JSON.parse(body) as { dailyYuan?: unknown };
          const dailyYuan = Number(parsed.dailyYuan);
          if (!Number.isFinite(dailyYuan) || dailyYuan < 0.01 || dailyYuan > 1000) {
            res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "每日基础额度要在 0.01 到 1000 之间" }));
            return;
          }
          const result = setDailyBase(options.homeDir, Number(dailyYuan.toFixed(2)));
          res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          res.end(JSON.stringify({ ok: true, ...result }));
        } catch (error) {
          res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: String(error instanceof Error ? error.message : error).slice(0, 160) }));
        }
      });
      return;
    }
    if (url.pathname === "/api/force-wake" && req.method === "POST") {
      if (options.forceWake === undefined) {
        res.writeHead(501, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "当前宿主未启用强行唤醒" }));
        return;
      }
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
        if (body.length > 10_000) req.destroy();
      });
      req.on("end", () => {
        void (async () => {
          try {
            const parsed = body.trim() === "" ? {} : (JSON.parse(body) as { note?: unknown });
            const note = typeof parsed.note === "string" ? parsed.note.trim().slice(0, 120) : "";
            const result = await options.forceWake!(note === "" ? undefined : note);
            res.writeHead(result.ok ? 200 : 409, {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
            });
            res.end(JSON.stringify(result));
          } catch (error) {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: String(error instanceof Error ? error.message : error).slice(0, 160) }));
          }
        })();
      });
      return;
    }
    if (url.pathname === "/api/groups") {
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify({ groups: options.groups?.() ?? [] }));
        return;
      }
      if (req.method === "POST" && options.setGroups !== undefined) {
        let body = "";
        req.on("data", (chunk) => {
          body += String(chunk);
          if (body.length > 10_000) req.destroy();
        });
        req.on("end", () => {
          try {
            const parsed = JSON.parse(body) as { groups?: unknown };
            const list = Array.isArray(parsed.groups) ? parsed.groups.map((item) => String(item).trim()) : [];
            const bad = list.find((item) => !/^\d{5,12}$/.test(item));
            if (bad !== undefined) {
              res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ ok: false, error: "群号要写成 5~12 位数字：" + bad }));
              return;
            }
            options.setGroups?.(list);
            res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
            res.end(JSON.stringify({ ok: true, groups: options.groups?.() ?? list }));
          } catch (error) {
            res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: String(error).slice(0, 120) }));
          }
        });
        return;
      }
    }
    if (url.pathname === "/api/prompt") {
      try {
        const body = JSON.stringify(options.prompt?.() ?? { persona: "", state: "" });
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(body);
      } catch (error) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(error).slice(0, 200) }));
      }
      return;
    }
    if (url.pathname === "/api/status") {
      try {
        sendCompressed("application/json; charset=utf-8", JSON.stringify(snapshot(options)));
      } catch (error) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(error).slice(0, 200) }));
      }
      return;
    }
    if (url.pathname === "/api/history") {
      try {
        sendCompressed("application/json; charset=utf-8", JSON.stringify(historyOf(options.homeDir)));
      } catch (error) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(error).slice(0, 200) }));
      }
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
    }
  });

  server.on("error", () => {
    // 端口占用就算了，不影响她
  });
  server.listen(options.port, "127.0.0.1");

  return {
    port: options.port,
    stop: () => {
      server.close();
    },
  };
}
