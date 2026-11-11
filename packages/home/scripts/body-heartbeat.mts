/**
 * 她的身体：真的时钟。
 *
 * 插件里跑定时器在这个宿主里不工作（实测：setInterval / ctx.interval 都不触发），
 * 但文件写入是正常的。所以把"何时醒"这件事交给这个独立进程：
 *
 *   每 60 秒：推进情绪衰减 → 写 ~/daughter/beat.json
 *   到阈值：  beat.json 里带 wake: true
 *
 * DSH 插件用 fs.watch 监听这个文件（事件驱动，不需要时钟），
 * 收到就 inject 一轮心跳。她在 DSH 里思考，时钟在这里走。
 */
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "@daughter/state";
import { readEmotion, tickEmotion } from "@daughter/home";
import { wakeThreshold } from "@daughter/core";

const homeDir = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
const beatPath = join(homeDir, "beat.json");
const intervalMs = Number(process.env.SOLARIS_TICK_MS ?? "60000");

const beat = async (): Promise<void> => {
  const now = new Date();
  await mkdir(homeDir, { recursive: true });

  let emotion: Record<string, number> | null = null;
  try {
    await tickEmotion(nodeFileSystem, homeDir, now);
    const state = await readEmotion(nodeFileSystem, homeDir, now);
    emotion = {
      valence: Number(state.valence.toFixed(3)),
      energy: Number(state.energy.toFixed(3)),
      anxiety: Number(state.anxiety.toFixed(3)),
      irritation: Number(state.irritation.toFixed(3)),
      loneliness: Number(state.loneliness.toFixed(3)),
      security: Number(state.security.toFixed(3)),
    };
    var wake = wakeThreshold(state).wake;
  } catch (error) {
    console.error("tick failed:", String(error).slice(0, 120));
    return;
  }

  await writeFile(
    beatPath,
    `${JSON.stringify({ at: now.toISOString(), wake, emotion })}\n`,
    "utf8",
  );
  console.log(`${now.toLocaleTimeString("zh-CN")} beat${wake ? " · 该醒了" : ""}`);
};

void beat();
setInterval(() => void beat(), intervalMs);
