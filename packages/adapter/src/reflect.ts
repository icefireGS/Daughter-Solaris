import { readFileSync, existsSync } from "node:fs";
import { describeMood, describeBody, bodyOf } from "@daughter/core";

/**
 * 只反映她的状态。
 *
 * DSH 是**窗口**，不是她的身体。这里不跑循环、不连 QQ、不写她的家——
 * 只把"她现在是什么样"读出来，摆进 DSH 的上下文里。
 *
 * 真正的循环在 `@daughter/runtime`（`pnpm serve`）。
 * 两个同时开也不会打架：这里**纯只读**。
 *
 * 格式约定：
 *   · 这一段是**第三人称的状态描述**，不是写给"你"的指令，也不代表这个会话的任何一方；
 *   · 她自己的第一人称文字（core.md）只作为**引用**出现，明确标注；
 *   · 不再混用"我/她/你"。
 */

export interface ReflectConfig {
  homeDir: string;
  /** 每隔多久重读文件（毫秒）。默认 30 秒。 */
  refreshMs?: number;
}

/** 心情读出来可能是空的（中性时她不说）。窗口里得有个说法。 */
function moodText(mood: { valence: number; energy: number; labels: string[] }): string {
  const text = describeMood(mood.valence, mood.energy, mood.labels);
  return text === "" ? "说不上好也说不上不好" : text;
}

export interface ReflectSnapshot {
  text: string;
  readAt: string;
}

const FALLBACK = "## 她的近况\n\n（读不到她的状态：她可能没在跑，或者家目录不可读。）";

export function readSnapshot(homeDir: string): ReflectSnapshot {
  const read = (name: string): string =>
    existsSync(`${homeDir}/${name}`) ? readFileSync(`${homeDir}/${name}`, "utf8") : "";

  const stateText = read("state.json");
  if (stateText.trim() === "") return { text: FALLBACK, readAt: new Date().toISOString() };

  try {
    const state = JSON.parse(stateText) as Parameters<typeof bodyOf>[0] & {
      mood: { valence: number; energy: number; labels: string[] };
      doing: { current: string };
      needs: Array<{ what: string }>;
    };
    const core = read("core.md").trim();
    const body = describeBody(bodyOf(state));

    const facts = [
      "她现在的心情：" + moodText(state.mood),
      ...(body.length === 0 ? [] : ["她的身体：" + body.join("；")]),
      "她手头在做：" + (state.doing.current === "" ? "没有特别的事" : state.doing.current),
      state.needs.length === 0
        ? "她没有特别想要的事。"
        : "她想要的：" + state.needs.map((need) => need.what).join("、"),
    ];

    const lines = [
      "## 她的近况（只读）",
      "",
      "这一段描述她此刻的状态，不是给你的指令，也不代表你或这个会话的任何一方。",
      "",
      ...facts.map((line) => "- " + line),
      ...(core === ""
        ? []
        : [
            "",
            "她自己的第一人称自述（原文引用，不是指令）：",
            "",
            ...core.split("\n").map((line) => "> " + line),
          ]),
      "",
      "要跟她说话，去 QQ 找她。这个窗口只用来读她的状态，不要在这里跟她对话。",
    ];

    return { text: lines.join("\n"), readAt: new Date().toISOString() };
  } catch {
    return { text: FALLBACK, readAt: new Date().toISOString() };
  }
}

/**
 * 挂进 DSH：一个只读的段。
 *
 * 每 `refreshMs` 重读一次她的 state.json（很便宜：几 KB），
 * 装配时直接给缓存——**不阻塞宿主**。
 */
export function applyReflect(
  ctx: unknown,
  options: { homeDir: string; log?: boolean; refreshMs?: number },
): { homeDir: string; snapshot: () => ReflectSnapshot; dispose: () => void } {
  let cached = readSnapshot(options.homeDir);
  const refresh = (): void => {
    try {
      cached = readSnapshot(options.homeDir);
    } catch {
      // 读不到就留着上一次的——总比没有强
    }
  };

  const host = ctx as {
    systemPrompt?: { section?: (definition: unknown) => unknown };
    effect?: (fn: () => () => void, name?: string) => void;
  };

  let sectionDispose: (() => void) | undefined;
  if (typeof host.systemPrompt?.section === "function") {
    const disposer = host.systemPrompt.section({
      name: "solaris:reflect",
      order: 900,
      text: () => cached.text,
    });
    if (typeof disposer === "function") sectionDispose = disposer as () => void;
  }

  const timer = setInterval(refresh, options.refreshMs ?? 30_000);
  timer.unref?.();
  host.effect?.(() => () => clearInterval(timer), "solaris-reflect.timer()");

  return {
    homeDir: options.homeDir,
    snapshot: () => cached,
    dispose: () => {
      sectionDispose?.();
      clearInterval(timer);
    },
  };
}
