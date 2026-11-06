import { randomUUID } from "node:crypto";

/**
 * Mind —— 她的自我。
 *
 * M0.5 阶段它只做一件事：**证明自己是单例**。
 * 真正的状态机（核、状态、记忆）在 M0.6 之后装进来。
 *
 * 这个类**不 import 任何宿主包**：它是她世界里的东西。
 */

export interface MindStatus {
  homeDir: string;
  instanceId: string;
  startedAt: string;
  pid: number;
  uptimeMs: number;
}

export interface Mind {
  readonly homeDir: string;
  readonly instanceId: string;
  readonly startedAtMs: number;
  status(): MindStatus;
}

export interface CreateMindOptions {
  homeDir: string;
  /** 注入时钟，测试用。 */
  now?: () => number;
  instanceId?: string;
}

export function createMind(options: CreateMindOptions): Mind {
  const now = options.now ?? Date.now;
  const startedAtMs = now();
  const instanceId = options.instanceId ?? randomUUID();

  return {
    homeDir: options.homeDir,
    instanceId,
    startedAtMs,
    status: () => ({
      homeDir: options.homeDir,
      instanceId,
      startedAt: new Date(startedAtMs).toISOString(),
      pid: process.pid,
      uptimeMs: now() - startedAtMs,
    }),
  };
}
