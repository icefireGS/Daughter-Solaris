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
  /** 有人申请加好友。 */
  onFriendRequest?: (request: {
    flag: string;
    userId: string;
    nickname: string | null;
    comment: string;
  }) => void | Promise<void>;
  /** WebSocket 连上或重连成功时回调。 */
  onConnected?: () => void | Promise<void>;
  onLog?: (entry: Record<string, unknown>) => void;
}

export interface QqBridge {
  /** 发回最近跟她说话的地方（私聊或群）。groupId 指定时发群。 */
  reply(text: string, groupId?: string): Promise<{ ok: boolean; reason?: string }>;
  /** 发一张图（base64）。 */
  replyImage(base64: string, name?: string): Promise<{ ok: boolean; reason?: string }>;
  /** 指定发给谁：群号或 QQ 号。 */
  replyTo(kind: "private" | "group", id: string, text: string): Promise<{ ok: boolean; reason?: string }>;
  /** 指定发给谁（图片）。 */
  replyImageTo(kind: "private" | "group", id: string, base64: string, name?: string): Promise<{ ok: boolean; reason?: string }>;
  /** 指定发给谁（语音条 WAV 文件路径）。 */
  replyRecordTo(kind: "private" | "group", id: string, filePath: string): Promise<{ ok: boolean; reason?: string }>;
  connected(): boolean;
  /** NapCat 的 QQ 登录态；WS 连着不代表账号登录有效。 */
  loginInfo(): Promise<{ ok: boolean; userId?: string; nickname?: string; reason?: string }>;
  /** QQ 资料（性别等）。 */ 
  strangerInfo(userId: string): Promise<{ sex?: string; nickname?: string } | null>;
  /** 通过/拒绝一个加好友请求。 */
  respondFriendRequest(flag: string, approve: boolean, remark?: string): Promise<{ ok: boolean; reason?: string }>;
  /** 这条消息 id 是不是她刚发出去的（群里回复她、但没 @ 时用）。 */
  isOwnMessageId(id: string): boolean;
  /** 最近跟她说话的人。 */
  lastUser(): string | null;
  /** 最近的对话目标：私聊就是 QQ 号，群聊就是群号。 */
  lastTarget(): { kind: "private" | "group"; id: string } | null;
  /** 用 NapCat 的 get_image 取回图片（base64 或本地路径）。 */
  imageBase64(file: string): Promise<{ ok: boolean; base64?: string; path?: string; raw?: string; error?: string }>;
  /** 用 NapCat 的 get_record 取回语音条（本地路径或 base64）。 */
  getRecord(
    file: string,
    outFormat?: string,
  ): Promise<{ ok: boolean; path?: string; base64?: string; url?: string; error?: string }>;
  /** 群名（拿不到就 null）。 */
  groupName(groupId: string): string | null;
  /** 好友列表（供断线补历史使用）。 */
  listFriends(): Promise<Array<{ userId: string; name: string }>>;
  /** 拉取某个好友最近 count 条私聊历史。 */
  friendHistory(userId: string, count?: number): Promise<unknown[]>;
  /** 标记"现在该往这里回"（投递群消息时用）。 */
  setTarget(target: { kind: "private" | "group"; id: string }): void;
  stop(): void;
}

/** 群发送失败时查一下是不是被禁言；不是就返回 null。 */
async function mutedUntil(
  client: { call(action: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> },
  groupId: number,
): Promise<string | null> {
  try {
    const login = (await client.call("get_login_info", {})) as { data?: { user_id?: number } } | null;
    const selfId = Number(login?.data?.user_id ?? 0);
    if (selfId <= 0) return null;
    const info = (await client.call("get_group_member_info", {
      group_id: groupId,
      user_id: selfId,
    })) as { data?: { shut_up_timestamp?: number } } | null;
    const until = Number(info?.data?.shut_up_timestamp ?? 0);
    if (!Number.isFinite(until) || until <= Math.floor(Date.now() / 1000)) return null;
    return new Date(until * 1000).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
  } catch {
    return null;
  }
}

export function startQqBridge(options: QqBridgeOptions): QqBridge {
  let lastUser: string | null = null;
  let target: { kind: "private" | "group"; id: string } | null = null;

  const client: ClientHandle = connect({
    url: options.url,
    ...(options.token === undefined ? {} : { token: options.token }),
    ...(options.selfId === undefined ? {} : { selfId: options.selfId }),
    onConnected: async () => {
      try {
        await options.onConnected?.();
      } catch (error) {
        options.onLog?.({ event: "qq-on-connected-failed", error: String(error).slice(0, 160) });
      }
    },
    onFriendRequest: async (request) => {
      try {
        await options.onFriendRequest?.(request);
      } catch (error) {
        options.onLog?.({ event: "friend-request-failed", error: String(error).slice(0, 160) });
      }
    },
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

  /** 群名缓存：标签里写"群「Solaris测试」里的 某某"比一串数字好认。 */
  const ownMessageIds = new Set<string>();
  const rememberOwnMessage = (id: unknown): void => {
    if (typeof id !== "string" && typeof id !== "number") return;
    ownMessageIds.add(String(id));
    if (ownMessageIds.size > 500) {
      const first = ownMessageIds.values().next().value;
      if (first !== undefined) ownMessageIds.delete(first);
    }
  };
  const groupNames = new Map<string, string>();
  let groupNamesLoadedAt = 0;
  const refreshGroupNames = (): void => {
    if (Date.now() - groupNamesLoadedAt < 60_000) return;
    groupNamesLoadedAt = Date.now();
    void client
      .call("get_group_list", {})
      .then((result) => {
        const list = (result as { data?: Array<{ group_id?: number; group_name?: string }> }).data;
        if (!Array.isArray(list)) return;
        for (const item of list) {
          if (item.group_id !== undefined && typeof item.group_name === "string") {
            groupNames.set(String(item.group_id), item.group_name);
          }
        }
        options.onLog?.({ event: "group-names-loaded", count: groupNames.size });
      })
      .catch(() => undefined);
  };
  setTimeout(refreshGroupNames, 3000);
  setInterval(refreshGroupNames, 10 * 60_000);

  const sendTextTo = async (
    kind: "private" | "group",
    id: string,
    text: string,
  ): Promise<{ ok: boolean; reason?: string }> => {
    if (kind === "group") {
      try {
        const response = (await client.call("send_group_msg", {
          group_id: Number(id),
          message: text,
        })) as {
          status?: string;
          retcode?: number;
          message?: string;
          data?: { message_id?: number | string };
        } | null;
        if (response?.status === "ok") {
          rememberOwnMessage(response.data?.message_id);
          return { ok: true };
        }
        options.onLog?.({
          event: "qq-group-send-failed",
          retcode: response?.retcode ?? null,
          message: String(response?.message ?? "").slice(0, 160),
        });
        const muted = await mutedUntil(client, Number(id));
        return {
          ok: false,
          reason:
            muted === null
              ? "群发送失败（" + String(response?.retcode ?? "?") + "）"
              : "我在这个群里被禁言到 " + muted,
        };
      } catch (error) {
        return { ok: false, reason: String(error).slice(0, 80) };
      }
    }
    return client.sendPrivateConfirmed(id, text);
  };

  const sendImageTo = async (
    kind: "private" | "group",
    id: string,
    base64: string,
    name?: string,
  ): Promise<{ ok: boolean; reason?: string }> => {
    if (kind === "group") {
      const result = await client.sendGroupImage(id, base64, name);
      if (!result.ok) {
        const muted = await mutedUntil(client, Number(id));
        return {
          ok: false,
          reason: muted === null ? (result.reason ?? "群发送失败") : "我在这个群里被禁言到 " + muted,
        };
      }
      return { ok: true };
    }
    return client.sendImage(id, base64, name) ? { ok: true } : { ok: false, reason: "QQ 没连着" };
  };

  return {
    loginInfo: async () => {
      if (!client.connected()) return { ok: false, reason: "WebSocket 没连着" };
      try {
        const status = (await client.call("get_status", {}, 8_000)) as {
          status?: string;
          data?: { online?: boolean; good?: boolean };
        } | null;
        if (status?.data?.online === false) {
          return { ok: false, reason: "QQ 账号不在线" };
        }
        const response = (await client.call("get_login_info", {}, 8_000)) as {
          status?: string;
          retcode?: number;
          message?: string;
          data?: { user_id?: number | string; nickname?: string };
        } | null;
        if (response?.status === "ok") {
          return {
            ok: true,
            ...(response.data?.user_id === undefined ? {} : { userId: String(response.data.user_id) }),
            ...(response.data?.nickname === undefined ? {} : { nickname: response.data.nickname }),
          };
        }
        return {
          ok: false,
          reason: "QQ 登录失效" + (response?.retcode === undefined ? "" : "（" + response.retcode + "）") +
            (response?.message === undefined ? "" : "：" + String(response.message).slice(0, 80)),
        };
      } catch (error) {
        return { ok: false, reason: String(error).slice(0, 100) };
      }
    },
    isOwnMessageId: (id: string) => ownMessageIds.has(id),
    imageBase64: async (file: string) => {
      try {
        const response = (await client.call("get_image", { file }, 8_000)) as {
          data?: { base64?: string; file?: string };
        };
        const data = response?.data;
        const base64 =
          typeof data?.base64 === "string"
            ? data.base64.replace(/^base64:\/\//, "")
            : typeof data?.file === "string" && data.file.startsWith("base64://")
              ? data.file.slice("base64://".length)
              : "";
        const path = typeof data?.file === "string" && !data.file.startsWith("base64://") ? data.file : undefined;
        return { ok: base64 !== "" || path !== undefined, base64, path, raw: JSON.stringify(response).slice(0, 200) };
      } catch (error) {
        return { ok: false, error: String(error).slice(0, 120) };
      }
    },
    getRecord: async (file: string, outFormat = "wav") => {
      try {
        let response = (await client.call("get_record", { file, out_format: outFormat }, 10_000)) as {
          status?: string;
          data?: { file?: string; path?: string; base64?: string; url?: string };
        } | null;
        if (response?.status !== "ok" || response?.data === undefined) {
          response = (await client.call("get_record", { file }, 10_000)) as {
            status?: string;
            data?: { file?: string; path?: string; base64?: string; url?: string };
          } | null;
        }
        const data = response?.data;
        const base64 =
          typeof data?.base64 === "string"
            ? data.base64.replace(/^base64:\/\//, "")
            : typeof data?.file === "string" && data.file.startsWith("base64://")
              ? data.file.slice("base64://".length)
              : "";
        const rawPath = typeof data?.path === "string" ? data.path : typeof data?.file === "string" && !data.file.startsWith("base64://") ? data.file : undefined;
        const url = typeof data?.url === "string" ? data.url : undefined;
        return {
          ok: base64 !== "" || rawPath !== undefined || url !== undefined,
          ...(rawPath === undefined ? {} : { path: rawPath }),
          ...(base64 === "" ? {} : { base64 }),
          ...(url === undefined ? {} : { url }),
        };
      } catch (error) {
        return { ok: false, error: String(error).slice(0, 120) };
      }
    },
    groupName: (groupId: string) => groupNames.get(groupId) ?? null,
    reply: async (text: string, groupId?: string) => {
      const where = groupId === undefined ? target : ({ kind: "group" as const, id: groupId });
      if (where === null) return { ok: false, reason: "不知道发给谁" };
      return sendTextTo(where.kind, where.id, text);
    },
    replyTo: async (kind: "private" | "group", id: string, text: string) => sendTextTo(kind, id, text),
    replyImage: async (base64: string, name?: string) => {
      if (target === null) return { ok: false, reason: "不知道发给谁" };
      return sendImageTo(target.kind, target.id, base64, name);
    },
    replyImageTo: async (kind: "private" | "group", id: string, base64: string, name?: string) =>
      sendImageTo(kind, id, base64, name),
    replyRecordTo: async (kind: "private" | "group", id: string, filePath: string) =>
      kind === "group" ? client.sendGroupRecord(id, filePath) : client.sendRecord(id, filePath),
    strangerInfo: async (userId: string) => {
      try {
        const info = (await client.call("get_stranger_info", { user_id: Number(userId) })) as {
          data?: { sex?: string; nickname?: string };
        };
        return info.data ?? null;
      } catch {
        return null;
      }
    },
    respondFriendRequest: async (flag: string, approve: boolean, remark?: string) => {
      try {
        await client.call("set_friend_add_request", {
          flag,
          approve,
          ...(remark === undefined || remark === "" ? {} : { remark }),
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: String(error).slice(0, 120) };
      }
    },
    connected: () => client.connected(),
    listFriends: () => client.listFriends(),
    friendHistory: async (userId: string, count = 20) => {
      if (!client.connected()) return [];
      try {
        const response = (await client.call("get_friend_msg_history", {
          user_id: Number(userId),
          count,
        }, 8_000)) as { data?: { messages?: unknown[] } } | null;
        return Array.isArray(response?.data?.messages) ? response.data.messages : [];
      } catch {
        return [];
      }
    },
    lastUser: () => lastUser,
    lastTarget: () => target,
    setTarget: (next: { kind: "private" | "group"; id: string }) => {
      target = next;
    },
    stop: () => client.stop(),
  };
}
