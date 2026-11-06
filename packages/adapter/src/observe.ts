import type { HostContextLike } from "./register.js";

/**
 * 观察 `agent/pre-step`。
 *
 * **这是全项目最危险的一个函数。** Cordis 的 waterfall 里，
 * 监听器不调用 `next()` 就等于否决整条链——包括宿主的默认行为，
 * 结果是**她那个会话直接打不开**（见 docs/wake.md）。
 *
 * 所以这里用三层保证：
 * 1. 拿不到 `next` 就什么也不做；
 * 2. 处理器抛错时，只要还没调过 `next`，补调一次；
 * 3. 处理器**必须**通过我们给的 `next` 继续，不能自己吞掉。
 */

export interface PreStepPayload {
  messages?: unknown[];
  turn?: number;
  step?: number;
  agent?: unknown;
  signal?: unknown;
  [key: string]: unknown;
}

export type PreStepNext = () => unknown;

/** 返回值会被当成"改写后的决定"；原样返回 `next()` 的结果就是纯观察。 */
export type PreStepHandler = (payload: PreStepPayload, next: PreStepNext) => unknown;

export function observePreStep(ctx: HostContextLike, handler: PreStepHandler): boolean {
  if (typeof ctx.on !== "function") return false;

  ctx.on("agent/pre-step", (rawPayload: unknown, rawNext: unknown) => {
    if (typeof rawNext !== "function") return undefined;

    let continued = false;
    const next: PreStepNext = () => {
      continued = true;
      return (rawNext as PreStepNext)();
    };

    try {
      return handler((rawPayload ?? {}) as PreStepPayload, next);
    } catch {
      // 我们的错不该让她的回合坏掉
      return continued ? undefined : next();
    }
  });

  return true;
}
