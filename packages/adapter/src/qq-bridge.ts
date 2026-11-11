/**
 * QQ 接入：把 QQ 变成她在 DSH 里的一个入口。
 *
 * 方向：
 *   QQ 来信 → 注入她那条会话（标记来源）
 *   她回答 → 调用 qq_reply 工具 → 发回最近说话的地方
 *
 * 私聊每条都投；群聊由插件那边的门控决定投不投（见 plugin.ts 的群缓冲）。
 */

import { connect, type ClientHandle, type InboundMessage } from "@daughter/port-qq";

export interface QqBridgeOptions {
  url: string;
  token?: string;
  selfId?: string;
  /** 收到一条消息：注入到她那边。返回是否收下。 */
  onInbound: (message: InboundMessage) => Promise<boolean> | boolean;
  onLog?: (entry: Record<string, unknown>) => void;
}

export interface QqBridge {
  /** 发回最近跟她说话的地方（私聊或群）。groupId 指定时发群。 */
  reply(text: string, groupId?: string): boolean;
  /** 发一张图（base64）。 */
  replyImage(base64: string): boolean;
  connected(): boolean;
  /** 最近跟她说话的人。 */
  lastUser(): string | null;
  /** 最近的对话目标：私聊就是 QQ 号，群聊就是群号。 */
  lastTarget(): { kind: "private" | "group"; id: string } | null;
  /** 标记"现在该往这里回"（投递群消息时用）。 */
  setTarget(target: { kind: "private" | "group"; id: string }): void;
  stop(): void;
}

export function startQqBridge(options: QqBridgeOptions): QqBridge {
  let lastUser: string | null = null;
  let target: { kind: "private" | "group"; id: string } | null = null;

  const client: ClientHandle = connect({
    url: options.url,
    ...(options.token === undefined ? {} : { token: options.token }),
    ...(options.selfId === undefined ? {} : { selfId: options.selfId }),
    onMessage: async (message: InboundMessage) => {
      lastUser = message.userId;
      try {
        await options.onInbound(message);
      } catch (error) {
        options.onLog?.({ event: "qq-inbound-failed", error: String(error).slice(0, 160) });
      }
      // 回复由她调工具完成，这里不自动回
      return null;
    },
    onLog: (entry) => options.onLog?.(entry),
  });

  return {
    reply: (text, groupId) => {
      const where =
        groupId === undefined ? target : ({ kind: "group" as const, id: groupId });
      if (where === null) return false;
      if (where.kind === "group") {
        void client
          .call("send_group_msg", { group_id: Number(where.id), message: text })
          .catch((error: unknown) =>
            options.onLog?.({ event: "qq-group-send-failed", error: String(error).slice(0, 120) }),
          );
        return true;
      }
      return client.sendPrivate(where.id, text);
    },
    replyImage: (base64) => {
      if (target === null) return false;
      if (target.kind === "group") {
        void client
          .call("send_group_msg", { group_id: Number(target.id), message: base64 })
          .catch((error: unknown) =>
            options.onLog?.({ event: "qq-group-image-failed", error: String(error).slice(0, 120) }),
          );
        return true;
      }
      return client.sendImage(target.id, base64);
    },
    connected: () => client.connected(),
    lastUser: () => lastUser,
    lastTarget: () => target,
    setTarget: (next) => {
      target = next;
    },
    stop: () => client.stop(),
  };
}
