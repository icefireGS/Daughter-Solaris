/**
 * 从她做过的事里提炼技能（L3）。
 *
 * 依据 docs/learning.md：
 *   · 同一类事做过 ≥3 次，才值得写下来
 *   · 写出来的先是**候选**，她自己认了才算数
 *   · 我们只给"你做过 3 次"这个事实，不替她总结成功学
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

export interface SkillCandidate {
  /** 目录名。 */
  name: string;
  /** 什么时候用（一句话，从她实际场景里来）。 */
  when: string;
  /** 她实际做过几次。 */
  times: number;
  /** 每次怎么做的（原样，不是我们编的步骤）。 */
  steps: string[];
}

interface RawEvent {
  ts?: string;
  type?: string;
  data?: { role?: string; text?: string; kind?: string; what?: string };
}

/** 从她的动作标记里认出"她做过什么"。 */
function actionsOf(events: readonly RawEvent[]): Array<{ at: string; kind: string; arg: string; ok?: boolean }> {
  const out: Array<{ at: string; kind: string; arg: string; ok?: boolean }> = [];

  for (const event of events) {
    if (event.type !== "turn") continue;
    const text = event.data?.text ?? "";
    const at = event.ts ?? "";

    // <看>…</看>
    for (const matched of text.matchAll(/<看>([\s\S]*?)<\/看>/g)) {
      const arg = (matched[1] ?? "").trim();
      if (arg === "") continue;
      // 同一条回复里出现"我没搜到/没找到"，这次就是失败的
      const failed = /没搜到|没找到/.test(text);
      out.push({ at, kind: "看", arg: arg.slice(0, 30), ok: !failed });
    }

    for (const matched of text.matchAll(/<动手[^>]*>([\s\S]*?)<\/动手>/g)) {
      const arg = (matched[1] ?? "").trim();
      if (arg === "") continue;
      out.push({ at, kind: "动手", arg: arg.slice(0, 30), ok: !/失败|不行|报错/.test(text) });
    }

    for (const matched of text.matchAll(/<回忆>([\s\S]*?)<\/回忆>/g)) {
      const arg = (matched[1] ?? "").trim();
      if (arg === "") continue;
      out.push({ at, kind: "回忆", arg: arg.slice(0, 30), ok: !/没有记录/.test(text) });
    }
  }

  return out;
}

/**
 * 找出"做过 ≥3 次"的那几类，做成候选技能。
 *
 * 判定很保守：只有**同一种动作、参数里有共同词**才算一类，
 * 而且失败次数不少于成功的，就当没学会，不写。
 */
export function distillCandidates(events: readonly RawEvent[]): SkillCandidate[] {
  const actions = actionsOf(events);
  const byWord = new Map<string, Array<{ kind: string; arg: string; ok?: boolean }>>();

  for (const action of actions) {
    // 参数里的中文词当分类键（"影之刃零 攻略" → "影之刃零"）
    const word = (action.arg.match(/[\u4e00-\u9fa5a-zA-Z]{2,8}/g) ?? [])[0];
    if (word === undefined) continue;
    const key = `${action.kind}|${word}`;
    const bucket = byWord.get(key) ?? [];
    bucket.push(action);
    byWord.set(key, bucket);
  }

  const candidates: SkillCandidate[] = [];

  for (const [key, list] of byWord) {
    if (list.length < 3) continue;

    const [kind, word] = key.split("|") as [string, string];
    const okCount = list.filter((item) => item.ok !== false).length;
    if (okCount < list.length) continue; // 有失败就当没学会

    const nameByKind: Record<string, string> = {
      看: "bili-look",
      动手: "use-tools",
      回忆: "recall-ledger",
    };
    const whenByKind: Record<string, string> = {
      看: `想找「${word}」相关的视频的时候`,
      动手: `要做「${word}」这类事情的时候`,
      回忆: `想起「${word}」的时候`,
    };

    candidates.push({
      name: nameByKind[kind] ?? `skill-${kind}`,
      when: whenByKind[kind] ?? `关于「${word}」的时候`,
      times: list.length,
      steps: list.map((item) => `${kind}：${item.arg}`),
    });
  }

  // 同一个技能可能从不同关键词各冒出来一条：合并，留次数最多的说明
  const merged = new Map<string, SkillCandidate>();
  for (const candidate of candidates) {
    const existing = merged.get(candidate.name);
    if (existing === undefined) {
      merged.set(candidate.name, candidate);
      continue;
    }
    if (candidate.times > existing.times) {
      merged.set(candidate.name, {
        ...candidate,
        steps: [...candidate.steps, ...existing.steps].slice(0, 8),
      });
    } else {
      existing.steps = [...new Set([...existing.steps, ...candidate.steps])].slice(0, 8);
    }
  }

  return [...merged.values()];
}

/** 写成候选技能文件（status: candidate，她自己认了才转正）。 */
export async function writeSkillCandidates(
  fs: FileSystemPort,
  homeDir: string,
  candidates: readonly SkillCandidate[],
): Promise<string[]> {
  const written: string[] = [];

  for (const candidate of candidates) {
    const path = homePath(homeDir, `skills/${candidate.name}/SKILL.md`);
    const name = candidate.name;

    const body = [
      "---",
      `name: ${name}`,
      `when: ${candidate.when}`,
      "status: candidate",
      "---",
      "",
      `我做过 ${candidate.times} 次，都是这么做的：`,
      ...candidate.steps.map((step) => `- ${step}`),
      "",
      "（这是我自己看出来的做法。要是不对，我就不用了。）",
    ].join("\n");

    await fs.mkdirp(homePath(homeDir, `skills/${name}`));
    await fs.writeFile(path, `${body}\n`);
    written.push(name);
  }

  return written;
}
