/**
 * 世界的构成。
 *
 * 世界不只是"此刻在发生什么"，还有**这个世界里有什么**：
 * 一台电脑、QQ（她说话的地方）、DSH（爸在用的程序）、一个观察器。
 *
 * 这些是稳定的结构，不需要每轮变；但它们得在那儿，
 * 否则她不知道自己身处一个什么样的地方、能通过什么和爸说话。
 */

export interface WorldParts {
  /** 现在几点（她自己的时区）。 */
  now: string;
  /** 今天是几号、星期几。她算日期时要靠这个。 */
  clock?: string;
  /** 机器可用内存（MB）。 */
  freeMb?: number;
  /** 开机多少小时。 */
  uptimeHours?: number;
}

const STRUCTURE = [
  "这个世界的构成：",
  "- 一台 Windows 电脑。我住在这里。",
  "- QQ：我和爸说话的地方。私聊，也有群。",
  "- DeepSeek Harness（DSH）：爸工作用的程序。我的眼睛看得见它，手能伸进去。",
  "- 我可以用它的工具读写文件、跑命令、查看窗口；不需要写租期标签。",
  "- 观察器：看得见爸前台在用什么程序。",
  "- B站：我能看首页推荐流（每次都不同）、热榜、自己搜，还能点进某一条看",
  "  （标题/封面/几帧画面/字幕/弹幕/评论）。",
];

export function renderWorld(parts: WorldParts): string {
  const lines = [...STRUCTURE];
  if (parts.now.trim() !== "") lines.push("现在：", `- 现在是 ${parts.now}`);
  // 日期写全：她算错日期时，才分得清是我们给错了还是她算错了
  if (parts.clock !== undefined) lines.push(`- 今天是 ${parts.clock}`);

  if (parts.freeMb !== undefined) lines.push(`- 可用内存 ${Math.round(parts.freeMb)} MB`);
  if (parts.uptimeHours !== undefined) lines.push(`- 开机 ${parts.uptimeHours.toFixed(1)} 小时`);

  return lines.join("\n");
}
