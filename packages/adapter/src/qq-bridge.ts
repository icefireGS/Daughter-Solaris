/**
 * QQ 接入：把 QQ 变成她在 DSH 里的一个入口。
 *
 * 方向：
 *   QQ 来信 → 注入她那条会话（标记来源 qq，她知道这话是从 QQ 来的）
 *   她回答 → 调用 qq_reply 工具 → 发回那个会话
 *
 * 为什么回复用工具而不是自动转发：
 *   自动转发要读她的回合输出，得跟 session 的事件序号打交道；
 *   工具更直接——她决定说什么，由她自己发。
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
  /** 发回最近跟她说话的那个人；没人说过话就发不出去。 */
  reply(text: string, userId?: string): boolean;
  /** 现在连着没有。 */
  connected(): boolean;
  /** 最近跟她在 QQ 上说话的人。 */
  lastUser(): string | null;
  stop(): void;
}

export function startQqBridge(options: QqBridgeOptions): QqBridge {
  let lastUser: string | null = null;

  const client: ClientHandle = connect({
    url: options.url,
    ...(options.token === undefined ? {} : { token: options.token }),
    ...(options.selfId === undefined ? {} : { selfId: options.selfId }),
    // 收进来的消息一律先注入；回复由她调工具完成（这里返回 null 不自动回）
    onMessage: async (message: InboundMessage) => {
      lastUser = message.userId;
      try {
        await options.onInbound(message);
      } catch (error) {
        options.onLog?.({ event: "qq-inbound-failed", error: String(error).slice(0, 160) });
      }
      return null;
    },
    onLog: (entry) => options.onLog?.(entry),
  });

  return {
    reply: (text, userId) => {
      const target = userId ?? lastUser;
      if (target === null) return false;
      return client.sendPrivate(target, text);
    },
    connected: () => client.connected(),
    lastUser: () => lastUser,
    stop: () => client.stop(),
  };
}
