/**
 * 事件评估：一句话落在她身上，算哪一类事、有多重。
 *
 * 这是 openfeelz 的 agent_end 钩子——每轮结束让 LLM 判一次，
 * 但它**只给标签和强度，不给情绪数值**。数值仍由状态机的表算。
 *
 * 四层护栏：
 *   ① 白名单：只能返回 EFFECTS 里的事件
 *   ② 幅度：0..1，超范围丢弃
 *   ③ 方向：跟事件本身的语义对着来的（被骂却愉悦+）由表兜住
 *   ④ 缓存：同一句话不重复问
 */
import type { FileSystemPort } from "@daughter/state";
import { EFFECTS, type EmotionEvent } from "@daughter/core";
import { homePath } from "./layout.js";

export interface Appraisal {
  event: EmotionEvent | null;
  intensity: number;
  why: string;
  /** 群聊专属：这批消息的一句话背景（谁在跟谁说什么）。 */
  summary?: string;
}

const CACHE_FILE = "memory/appraise-cache.json";
const MAX_CACHE = 500;

/** 让 LLM 判断这件事属于哪一类。给不出类别就返回 null。 */
export const APPRAISE_PROMPT = [
  "你在给一句对话做事件分类。只输出 JSON，不要解释。",
  "",
  "可选事件（只能选一个，或 null）：",
  ...Object.keys(EFFECTS)
    .filter((key) => key !== "answered" && key !== "reunited" && key !== "answered-late")
    .map((key) => `- ${key}`),
  "",
  "字段：",
  '  "event": 上面某一个，或 null（判断不了就 null）',
  '  "intensity": 0..1，这件事对「她」有多重（0.1 轻描淡写，1.0 天塌了）',
  '  "why": 一句不超过 20 字的依据',
  "",
  "注意：判断的是**最后一条消息对收信人的冲击**，不是字面情绪。",
  "",
  "scolded 的门槛要高：只有**直接羞辱、贬低、命令式责骂，或明确纠正她本人**，",
  "且语气带敌意/否定时，才算 scolded。",
  "以下都不算 scolded，优先按 talked / withheld / null：",
  "- 关心式追问、调侃、玩笑、撒娇、吐槽第三方或事情本身",
  "- 只是在说“烦/累/嫌弃”这些词，但没有攻击她本人",
  "- 关系亲近的人用嫌弃表情/玩笑语气逗她",
  "",
  "例子：",
  "「你为什么又烦了」→ 关心式追问，talked",
  "「机器人还内耗，真是没人了哈哈哈哈」→ 玩笑/调侃，talked",
  "「你真是个废物」→ scolded",
  "「明天出差三天」→ left-long；「我在」→ talked",
  "",
  "你看到的是短句，可能没有完整语气；不确定时不要勉强判 scolded，",
  "宁可给 talked 或 null。判断为 scolded 时，intensity 要写清为什么构成直接攻击。",
  "",
  "你会看到事件上下文（渠道、说话人、距上次说话、最近几条对话）。",
  "先读上下文再判断最后一条；结合前后语气，不要只看单个负面词。",
].join("\n");

/** 评估她自己的动作：做成了 / 没做成。 */
export const ACTION_APPRAISE_PROMPT = [
  "你在评估她自己的一个动作。只输出 JSON，不要解释。",
  "",
  "可选事件（只能选一个，或 null）：",
  "- acted：做成了她本来想做的事（把表情发出去、把没说出口的话说出去）",
  "- action-failed：没做成，或者结果不好（图没存下来、QQ 没发出去、办砸了）",
  "- null：这个动作对她没什么分量（routine）",
  "",
  "字段：",
  '  "event": 上面某一个，或 null',
  '  "intensity": 0..1，这件事对她有多重',
  '  "why": 一句不超过 20 字的依据',
  "",
  "注意：只判断这个动作本身的分量，不要评价她做得对不对。",
].join("\n");

/** 把模型输出解析成评估结果，顺便把不合格的丢掉。 */
export function parseAppraisal(text: string): Appraisal | null {
  const matched = /\{[\s\S]*\}/.exec(text);
  if (matched === null) return null;

  try {
    const raw = JSON.parse(matched[0]) as {
      event?: unknown;
      intensity?: unknown;
      why?: unknown;
      summary?: unknown;
    };

    const event = typeof raw.event === "string" && raw.event in EFFECTS
      ? (raw.event as EmotionEvent)
      : null;

    const intensity = typeof raw.intensity === "number" && Number.isFinite(raw.intensity)
      ? raw.intensity
      : null;

    // 强度不合格就整条丢弃——坏数据不凑
    if (intensity === null || intensity <= 0 || intensity > 1) return null;
    const summary =
      typeof raw.summary === "string" && raw.summary.trim() !== ""
        ? raw.summary.trim().slice(0, 120)
        : "";
    const extra = summary === "" ? {} : { summary };
    if (event === null) return { event: null, intensity, why: String(raw.why ?? ""), ...extra };

    return { event, intensity, why: String(raw.why ?? "").slice(0, 40), ...extra };
  } catch {
    return null;
  }
}

/** 指纹缓存：同一句话只问一次。 */
export async function readAppraiseCache(
  fs: FileSystemPort,
  homeDir: string,
): Promise<Record<string, Appraisal>> {
  const path = homePath(homeDir, CACHE_FILE);
  if (!(await fs.exists(path))) return {};
  try {
    return JSON.parse(await fs.readFile(path)) as Record<string, Appraisal>;
  } catch {
    return {};
  }
}

export async function writeAppraiseCache(
  fs: FileSystemPort,
  homeDir: string,
  cache: Record<string, Appraisal>,
): Promise<void> {
  const entries = Object.entries(cache).slice(-MAX_CACHE);
  await fs.writeFile(homePath(homeDir, CACHE_FILE), `${JSON.stringify(Object.fromEntries(entries))}\n`);
}

/** 文本指纹：取前 60 字，够区分日常句子。 */
export function fingerprint(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 60);
}
