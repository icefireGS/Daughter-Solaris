/**
 * 她自己的手。
 *
 * 她是一个完整的人，但**手是借的**：真正碰电脑的是 DSH 的工具窗口。
 * 需要动手的时候她说一声：
 *
 *   <动手>看看 D:\ 里有什么</动手>
 *
 * 这一句不发给别人看——我们把它取出来，交给工具窗口去做，
 * 再把结果带回给她。做了什么、做没做成，她都得知道。
 */

export const HANDS_OPEN = "<动手>";
export const HANDS_CLOSE = "</动手>";
export const MAX_TASKS = 2;
export const MAX_TASK_LENGTH = 200;

export interface HandsExtract {
  reply: string;
  tasks: string[];
}

export function extractHands(raw: string): HandsExtract {
  const pattern = new RegExp(`${HANDS_OPEN}([\\s\\S]*?)${HANDS_CLOSE}`, "g");
  const tasks: string[] = [];

  const reply = raw.replace(pattern, (_match, body: string) => {
    const task = String(body).replace(/\s+/g, " ").trim().slice(0, MAX_TASK_LENGTH);
    if (task !== "" && !tasks.includes(task)) tasks.push(task);
    return "";
  });

  return { reply: reply.replace(/\n{3,}/g, "\n\n").trim(), tasks: tasks.slice(0, MAX_TASKS) };
}
