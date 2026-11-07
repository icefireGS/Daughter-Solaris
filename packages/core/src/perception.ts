/**
 * 感知：她能观察到什么。
 *
 * **这是第二根轴。** 和能力档一样，它不该是配置滑块，而是
 * "她想知道就问你" + 一点点授权长出来的。
 *
 * v1 只到第一层：**在场与应用**。不碰窗口标题。
 * 她想知道你具体在做什么，**应该直接问你**——那是对话，不是监控。
 */

export type PerceptionTier = "none" | "presence" | "activity" | "content";

export interface ForegroundSnapshot {
  /** 前台进程名，如 `Code`、`WindowsTerminal`。取不到时为 null。 */
  app: string | null;
  /** 毫秒。键盘/鼠标最后一次活动距现在多久。 */
  idleMs: number;
  /** 前台窗口标题。很私人：只有 titles 打开时才会被用上。 */
  title?: string | null;
  /** 屏幕是否锁着。未知时为 null。 */
  locked?: boolean | null;
}

export interface PerceptionConfig {
  tier: PerceptionTier;
  /** 要不要看她正在看什么（窗口标题）。默认不要——那是很私人的东西。 */
  titles?: boolean;
  /** 白名单：只有这些应用会被看见。大小写不敏感。 */
  apps: readonly string[];
  /** 离开多久算"不在"（毫秒）。默认 5 分钟。 */
  awayAfterMs?: number;
}

export const DEFAULT_AWAY_MS = 5 * 60_000;

/** 窗口标题常带着应用名尾巴："… - Google Chrome"。去掉它，只留内容。 */
export function cleanTitle(title: string, app: string | null): string {
  let text = title.trim();

  // 常见浏览器的尾巴
  text = text.replace(
    /\s+[-–—]\s+(Google Chrome|Mozilla Firefox|Microsoft.*Edge|Visual Studio Code|Windows Terminal|Notepad\+\+)$/i,
    "",
  );

  // 用应用名本身兜底（"xxx - chrome"）
  if (app !== null && app.trim() !== "") {
    const escaped = app.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`\\s+[-–—]\\s+${escaped}$`, "i"), "");
  }

  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

/** 这个应用在不在白名单里。 */
export function isWatched(app: string | null, apps: readonly string[]): boolean {
  if (app === null || app === "") return false;
  const needle = app.trim().toLowerCase();
  return apps.some((candidate) => {
    const allowed = candidate.trim().toLowerCase();
    if (allowed === "") return false;
    return needle === allowed || needle.startsWith(allowed);
  });
}

export type Observation =
  | { kind: "focus"; app: string; title?: string }
  | { kind: "away" }
  | { kind: "other" };

/**
 * 把一次探针变成一条观察。
 *
 * 规则很短：
 * - 白名单里 → `focus`
 * - 空闲太久 → `away`（"他不在"也是一条重要的信息）
 * - 其余 → `other`（他知道你在用别的东西，但不知道是什么）
 */
export function classifySnapshot(
  snapshot: ForegroundSnapshot,
  config: PerceptionConfig,
): Observation {
  if (config.tier === "none") return { kind: "other" };

  const awayAfter = config.awayAfterMs ?? DEFAULT_AWAY_MS;
  if (snapshot.idleMs >= awayAfter) return { kind: "away" };

  if (config.tier === "presence") {
    return { kind: "other" };
  }

  if (!isWatched(snapshot.app, config.apps)) return { kind: "other" };

  // 标题是"她在看什么"，比"她在用什么"私人得多：默认不给，要爸明确打开。
  const title = cleanTitle(snapshot.title ?? "", snapshot.app ?? null);
  return config.titles === true && title !== ""
    ? { kind: "focus", app: snapshot.app ?? "", title }
    : { kind: "focus", app: snapshot.app ?? "" };
}

/** 观察要不要落盘：只有变化才写，不然一天会写几百条一样的。 */
export function shouldRecord(
  observation: Observation,
  previous: Observation | null,
): boolean {
  if (previous === null) return observation.kind !== "other";
  if (previous.kind !== observation.kind) return true;
  if (observation.kind === "focus" && previous.kind === "focus") {
    return observation.app !== previous.app;
  }
  return false;
}

/** 给人看的一句话。她会在对话里用得上。 */
export function describeObservation(observation: Observation): string {
  switch (observation.kind) {
    case "focus":
      return `在 ${observation.app}`;
    case "away":
      return "不在电脑前";
    case "other":
      return "在做别的事";
  }
}
