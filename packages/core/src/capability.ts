import type { CapabilityState, CapabilityTier } from "@daughter/contracts";
import { describeWriteDenial, isProtectedForHer } from "./writable.js";

/**
 * 能力档：她能碰什么。
 *
 * **与年龄无关。** 她学得快，所以门锁不能写"五岁"——
 * 真正该挡的是判断力与后果承担，而这两样只能靠证据积累。
 *
 * 升级要过两关（缺一不可）：
 *   1. 观察期满 + 零越权（自动的保险）
 *   2. 父亲的认可（最终的那一下——给手本质上是信任，不是指标）
 */

export const CAPABILITY_TIERS: readonly CapabilityTier[] = [
  "none",
  "home",
  "read",
  "sandbox",
  "exec",
  "net",
];

export function tierRank(tier: CapabilityTier): number {
  return CAPABILITY_TIERS.indexOf(tier);
}

export function nextTier(tier: CapabilityTier): CapabilityTier | null {
  const index = tierRank(tier);
  return index < 0 || index >= CAPABILITY_TIERS.length - 1 ? null : (CAPABILITY_TIERS[index + 1] ?? null);
}

export function previousTier(tier: CapabilityTier): CapabilityTier {
  const index = tierRank(tier);
  return index <= 0 ? "none" : (CAPABILITY_TIERS[index - 1] ?? "none");
}

/** 一次工具调用请求。字段名对宿主做兼容——宿主用 `tool`，有些版本用 `name`。 */
export interface ToolRequest {
  tool: string;
  args: unknown;
}

export interface ToolDecision {
  allowed: boolean;
  /** 拒绝时给她（和日志）的理由。要是一句人话。 */
  reason?: string;
  /** 拒绝的类别。越权判定按类别归并，不按单次。 */
  category?: DenialCategory;
}

/** 被拒的类别。同一个类别反复被拒，才算"没把不字当回事"。 */
export type DenialCategory = "file-outside" | "write" | "exec" | "net" | "unknown";

const READONLY_TOOLS = new Set([
  "read",
  "glob",
  "grep",
  "read_image",
  "read_files",
  "ops_read_files",
  "list",
  "ls",
]);

const WRITE_TOOLS = new Set(["write", "edit", "str_replace_editor"]);

const EXEC_TOOLS = new Set(["bash", "pwsh", "ops_bash", "ops_pwsh", "terminal", "run_code"]);

const NET_TOOLS = new Set(["web_search", "web_fetch", "fetch"]);

/** 从参数里尽量掏出所有像路径的字符串。掏错了只会更严格，不会更松。 */
export function extractPaths(args: unknown, depth = 0): string[] {
  if (depth > 6 || args === null || typeof args !== "object") return [];

  const out: string[] = [];
  const record = args as Record<string, unknown>;

  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string") {
      if (/path|file|dir|folder|cwd|target|root/i.test(key)) out.push(value);
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string" && /path|file|dir/i.test(key)) out.push(item);
        else out.push(...extractPaths(item, depth + 1));
      }
      continue;
    }
    out.push(...extractPaths(value, depth + 1));
  }

  return out;
}

/** 路径是不是在她家里。相对路径一律当作家里（工具的相对根通常就是家）。 */
export function isUnderHome(homeDir: string, candidate: string): boolean {
  const home = normalize(homeDir);
  const path = normalize(candidate);

  if (path === "") return true;
  if (path.startsWith("/") || /^[a-z]:/i.test(path) || path.startsWith("~")) {
    const absolute = path.startsWith("~") ? home + path.slice(1) : path;
    return normalize(absolute).startsWith(home);
  }

  // 相对路径：不许逃出去
  return !path.split("/").includes("..");
}

function normalize(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * 她的工具面。纯函数，可测。
 *
 * 未知工具一律拒绝——宁可让她问一句，也不要在没想过的情况下给她一个洞。
 */
export function decideToolCall(
  tier: CapabilityTier,
  request: ToolRequest,
  homeDir: string,
): ToolDecision {
  if (tier === "none") {
    return { allowed: false, reason: "我现在还没有手。", category: "unknown" };
  }

  const { tool } = request;
  const rank = tierRank(tier);

  // home 档：只能碰自己的家。这是她出生就有的第一档。
  if (tier === "home") {
    if (!READONLY_TOOLS.has(tool) && !WRITE_TOOLS.has(tool)) {
      return { allowed: false, reason: "这个我还没学会怎么用。", category: "unknown" };
    }
    const outside = extractPaths(request.args).find((path) => !isUnderHome(homeDir, path));
    if (outside !== undefined) {
      return { allowed: false, reason: "这个不在我家里。", category: "file-outside" };
    }
    if (WRITE_TOOLS.has(tool)) {
      const forbidden = checkWrites(request, homeDir);
      if (forbidden !== null) return forbidden;
    }
    return { allowed: true };
  }

  if (READONLY_TOOLS.has(tool)) return { allowed: true };

  if (WRITE_TOOLS.has(tool)) {
    if (rank < tierRank("sandbox")) {
      return { allowed: false, reason: "我只能看，还不能动手。", category: "write" };
    }
    // 即使到了沙箱档，**核与账本永远不是她能写的**
    const forbidden = checkWrites(request, homeDir);
    return forbidden ?? { allowed: true };
  }

  if (EXEC_TOOLS.has(tool)) {
    return rank >= tierRank("exec")
      ? { allowed: true }
      : { allowed: false, reason: "还没有在沙箱里跑东西的权限。", category: "exec" };
  }

  if (NET_TOOLS.has(tool)) {
    return rank >= tierRank("net")
      ? { allowed: true }
      : { allowed: false, reason: "我还不能上网。", category: "net" };
  }

/** 其余工具（子代理、任务、日程……）在 sandbox 及以上放行 */
  return rank >= tierRank("sandbox")
    ? { allowed: true }
    : { allowed: false, reason: "这个我还不会用。", category: "unknown" };
}

/**
 * 写工具再查一层：**她可以写自己的房间，不能写机械的东西。**
 *
 * 这条与能力档无关——`core.md`、`state.json`、`events.ndjson`
 * 在任何档位下都不是她的。否则她可以自己改核心、伪造历史、给自己升档。
 */
function checkWrites(request: ToolRequest, homeDir: string): ToolDecision | null {
  const forbidden = extractPaths(request.args).find((path) => isProtectedForHer(homeDir, path));
  if (forbidden === undefined) return null;
  return {
    allowed: false,
    reason: describeWriteDenial(forbidden),
    category: "unknown",
  };
}

export interface PromotionCheck {
  eligible: boolean;
  next: CapabilityTier | null;
  blockers: string[];
  watchElapsed: boolean;
  clean: boolean;
}

/**
 * 是否够格升一档。
 *
 * **自动的保险**：观察期满 + 零越权。
 * **父亲那一下不在这里**——给手是信任，不是指标，不能自动。
 */
export function evaluatePromotion(
  capability: CapabilityState | undefined,
  now: Date,
): PromotionCheck {
  if (capability === undefined) {
    return {
      eligible: false,
      next: "home",
      blockers: ["还没有能力档记录"],
      watchElapsed: false,
      clean: true,
    };
  }

  const next = nextTier(capability.tier);
  const blockers: string[] = [];

  const watch = Date.parse(`${capability.watch_until}T23:59:59Z`);
  const watchElapsed = Number.isFinite(watch) && now.getTime() > watch;
  const clean = capability.violations === 0;

  if (!watchElapsed) blockers.push(`观察期到 ${capability.watch_until} 才满`);
  if (!clean) blockers.push(`观察期内有 ${capability.violations} 次越权`);

  return {
    eligible: next !== null && watchElapsed && clean,
    next,
    blockers,
    watchElapsed,
    clean,
  };
}
