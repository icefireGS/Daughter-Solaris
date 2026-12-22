/**
 * @daughter/adapter
 *
 * ★ **唯一允许碰宿主的层。**
 *
 * 它把宿主（DSH / Cordis）的能力翻译成她世界里的接口：
 * 服务注册、上下文形状、生命周期。别的地方一律不许 import `@deepseek-ai/*`（ADR-0003）。
 */
export {
  createMind,
  type CreateMindOptions,
  type Mind,
  type MindStatus,
} from "./mind.js";

export {
  MIND_SERVICE,
  registerMind,
  type HostContextLike,
  type MindHooks,
  type PromptSectionDefinition,
  type RegisterMindOptions,
} from "./register.js";

export {
  apply,
  inject,
  name,
  resolveHomeDir,
  type MindPluginConfig,
  type WakeMode,
} from "./plugin.js";

export {
  observePreStep,
  type PreStepHandler,
  type PreStepNext,
  type PreStepPayload,
} from "./observe.js";

export {
  createPluginNotice,
  deepFreeze,
  lastUserText,
  messageText,
  type HostMessage,
  type MessageRole,
  type TextBlock,
} from "./messages.js";

export {
  HostLlmPort,
  type HostChunk,
  type HostLlm,
  type HostLlmOptions,
  type ModelSelection,
} from "./llm-port.js";

export { startHeartbeat, defaultPrompt, type HeartbeatHost, type HeartbeatHandle, type HeartbeatOptions } from "./heartbeat.js";

export * from "./art-class.js";

import * as pluginModule from "./plugin.js";

export default { name: pluginModule.name, apply: pluginModule.apply, inject: pluginModule.inject };
