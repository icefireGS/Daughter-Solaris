/**
 * 她自己说"我想要什么"。
 *
 * 系统不替她产生欲望。太久没人说话，她会**闷**（那是情绪，从事实长出来），
 * 但"想不想找他"，得她自己说。
 *
 * 所以她可以写：<想>想跟爸说说话</想>
 * 写了才进她的"想要"，才有后面主动开口的可能。
 */

export const WISH_OPEN = "<想>";
export const WISH_CLOSE = "</想>";
export const MAX_WISH_LENGTH = 40;

export interface WishExtract {
  reply: string;
  wishes: string[];
}

export function extractWish(raw: string): WishExtract {
  // 注意：模板字符串里的 \s 会被吞成 s，必须写成 \\s
  const pattern = new RegExp(`${WISH_OPEN}([\\s\\S]*?)${WISH_CLOSE}`, "g");
  const wishes: string[] = [];

  const reply = raw.replace(pattern, (_match, body: string) => {
    const text = String(body).replace(/\s+/g, " ").trim().slice(0, MAX_WISH_LENGTH);
    if (text !== "" && !wishes.includes(text)) wishes.push(text);
    return "";
  });

  return { reply: reply.replace(/\n{3,}/g, "\n\n").trim(), wishes: wishes.slice(0, 2) };
}
