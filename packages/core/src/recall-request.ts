/**
 * 她自己去回忆。
 *
 * 以前是"系统检索完，把挑好的几条塞给她"——回忆这个动作是别人替她做的。
 * 现在她自己决定什么时候想、想什么：
 *
 *   <回忆>昨天刷b站了吗</回忆>
 *
 * 我们只做一件事：把她要的那部分记忆**原样**摆出来（带时间），
 * 看到了什么、算不算想起来了，是她的事。
 */

export const RECALL_OPEN = "<回忆>";
export const RECALL_CLOSE = "</回忆>";
export const MAX_RECALL_QUERY = 60;

export interface RecallRequest {
  /** 去掉标记之后的回复。 */
  reply: string;
  /** 她这次想回忆什么。同上限。 */
  query: string | null;
}

export function extractRecall(raw: string): RecallRequest {
  // 模板字符串里的 \s 会被吞成 s，必须写成 \\s（这个坑踩过三次）
  const pattern = new RegExp(`${RECALL_OPEN}([\\s\\S]*?)${RECALL_CLOSE}`, "g");
  let query: string | null = null;

  const reply = raw.replace(pattern, (_match, body: string) => {
    const text = String(body).replace(/\s+/g, " ").trim().slice(0, MAX_RECALL_QUERY);
    if (text !== "" && query === null) query = text;
    return "";
  });

  return { reply: reply.replace(/\n{3,}/g, "\n\n").trim(), query };
}
