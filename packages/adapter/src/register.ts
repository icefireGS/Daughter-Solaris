import { createMind, type Mind } from "./mind.js";

/**
 * 宿主上下文的**结构类型**，不是 import 进来的类。
 *
 * 这样 adapter 不必依赖 Cordis 就能表达"我需要什么样的宿主"，
 * 而真实宿主（DSH）恰好满足这个形状。这也是"可搬迁边界"能成立的原因：
 * 换宿主时改的是这里，不是她。
 */
export interface HostContextLike {
  provide(name: string, value: unknown): unknown;
  /**
   * 返回什么不重要（Cordis 会接住它）。这里刻意写 `unknown`，
   * 这样真实的 `Context` 才能赋值进来——写死 `void | (() => void)` 会被拒。
   */
  effect?(execute: () => unknown, label?: string): unknown;
  /** Cordis 的事件订阅。宿主级监听器会收到**所有** agent 的事件。 */
  on?(name: string, listener: (...args: unknown[]) => unknown): unknown;
  /** 系统提示注册表。宿主每次装配都会调用 `text(context)`。 */
  systemPrompt?: {
    section(definition: PromptSectionDefinition): unknown;
  };
  /**
   * 工具注册表（DSH 的 `ctx.tools.register`）。
   * 定义用 `defineTool({ name, description, parameters, output, execute })`。
   */
  tools?: {
    register(definition: unknown): unknown;
  };
  /** 活着的 agent（心跳要用）。 */
  agents?: {
    roots(): Array<{ session: unknown; followup(message: unknown): void }>;
  };
  /** 会话持久化（心跳投递后确认）。 */
  sessions?: {
    flush(session: unknown): Promise<boolean>;
  };
  /** 会话标题（用来找她的专属会话）。名字可能不同，插件里会兜底。 */
  sessionTitles?: {
    titleOf(session: unknown): string | undefined;
  };
}

/** 装配上下文里能拿到的身份（见 `dsh-agent` 的 `assembleContextFor`）。 */
export interface AssemblyContext {
  agent?: { id?: string };
  scope?: { id?: string };
}

/**
 * 一个提示段。
 *
 * `text` 是**同步**求值的——每回合都会调一次，里面不能读文件。
 * 这正是我们把人格缓存在内存里的原因。
 */
export interface PromptSectionDefinition {
  name: string;
  order: number;
  text: (context?: AssemblyContext) => string;
}

/** 服务名。别的插件通过 `ctx.get("solarisMind")` 拿到她。 */
export const MIND_SERVICE = "solarisMind";

export interface MindHooks {
  onStart?(mind: Mind): void;
  onDispose?(mind: Mind): void;
}

export interface RegisterMindOptions extends MindHooks {
  homeDir: string;
  now?: () => number;
  instanceId?: string;
}

/**
 * 把一个 Mind 注册成宿主级服务。
 *
 * **这一步决定了 A11**：写在宿主作用域，她就跨会话共享；
 * 写在会话作用域，她就会随对话生灭、碎成 N 份。
 */
export function registerMind(ctx: HostContextLike, options: RegisterMindOptions): Mind {
  if (typeof ctx.provide !== "function") {
    throw new Error(
      "宿主 ctx 没有 provide()：插件可能被装到了非 Cordis 上下文里。",
    );
  }

  const mind = createMind({
    homeDir: options.homeDir,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.instanceId === undefined ? {} : { instanceId: options.instanceId }),
  });

  ctx.provide(MIND_SERVICE, mind);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    options.onDispose?.(mind);
  };

  options.onStart?.(mind);

  // 拆除必须挂在 effect 上：Cordis 没有 dispose 事件（见 docs/dsh-api-notes §1.6）。
  if (typeof ctx.effect === "function") {
    ctx.effect(() => () => dispose(), "solaris-mind.dispose()");
  }

  return mind;
}
