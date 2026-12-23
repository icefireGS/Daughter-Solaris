import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import {
  ART_CLASS_MAX_MINUTES,
  ART_CLASS_MAX_TURNS,
  ART_TEACHER_MODEL,
  archiveActiveLesson,
  buildArtTeacherPrompt,
  canStartLesson,
  cancelActiveLesson,
  createLessonRecord,
  elapsedMinutes,
  extractArtErrorMessage,
  formatArtClassStatus,
  formatStudentToTeacher,
  formatTeacherToStudent,
  isLessonPaused,
  isLessonTimedOut,
  pauseActiveLesson,
  readArtClassState,
  remainingMinutes,
  resumeActiveLesson,
  saveArtClassState,
  type ArtClassEndReason,
  type ArtClassPendingTurn,
  type ArtClassState,
} from "@daughter/adapter";

export interface StandaloneArtTeacherConfig {
  homeDir: string;
  /** OpenAI 兼容端点根地址（例如 https://api.apinebula.com/v1）。 */
  baseUrl: string;
  /** ApiNebula / OpenAI API Key。 */
  apiKey: string;
  /** 老师模型名，默认 `gpt-6.2-sol`。 */
  model?: string;
  /** 请求超时（毫秒），默认 120 秒。 */
  timeoutMs?: number;
  /** 自定义 fetch（测试注入用）。 */
  fetchImpl?: typeof fetch;
  /** 当前时间提供函数（测试注入用）。 */
  now?: () => Date;
  /** 日志回调。 */
  onLog?: (event: string, detail: Record<string, unknown>) => void;
}

export interface ArtClassInput {
  action: "status" | "start" | "say" | "resume" | "end";
  topic?: string;
  message?: string;
  images?: string[];
}

interface TeacherChatMessage {
  role: "user" | "assistant";
  text: string;
  ts: string;
}

interface TeacherHistoryFile {
  messages: TeacherChatMessage[];
}

const MAX_HISTORY_MESSAGES = 40;

function historyPath(homeDir: string): string {
  return join(homeDir, "memory", "art-class-history.json");
}

function readTeacherHistory(homeDir: string): TeacherChatMessage[] {
  const path = historyPath(homeDir);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) as Partial<TeacherHistoryFile>;
    if (!Array.isArray(raw.messages)) return [];
    return raw.messages.filter(
      (m): m is TeacherChatMessage =>
        m !== null &&
        typeof m === "object" &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.text === "string",
    );
  } catch {
    return [];
  }
}

async function saveTeacherHistory(homeDir: string, messages: TeacherChatMessage[]): Promise<void> {
  const path = historyPath(homeDir);
  await mkdir(dirname(path), { recursive: true });
  const trimmed = messages.slice(-MAX_HISTORY_MESSAGES);
  await writeFile(path, JSON.stringify({ messages: trimmed }, null, 2) + "\n", "utf8");
}

function guessMime(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/png";
}

async function loadImageParts(homeDir: string, lessonDir: string, imagePaths: readonly string[]): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const raw of imagePaths.slice(0, 3)) {
    const clean = raw.trim();
    if (clean === "") continue;
    const candidates = isAbsolute(clean)
      ? [clean]
      : [resolve(lessonDir, clean), resolve(homeDir, "room", clean), resolve(homeDir, clean)];
    let found: string | null = null;
    for (const c of candidates) {
      if (existsSync(c)) {
        found = c;
        break;
      }
    }
    if (found === null) continue;
    try {
      const st = await stat(found);
      if (st.size > 10 * 1024 * 1024) continue;
      const bytes = await readFile(found);
      const mime = guessMime(found);
      out.push({
        type: "image_url",
        image_url: { url: `data:${mime};base64,${bytes.toString("base64")}` },
      });
    } catch {
      // 读图失败不阻断本轮
    }
  }
  return out;
}

async function listDirSnapshot(dir: string): Promise<Map<string, number>> {
  const snap = new Map<string, number>();
  try {
    const entries = await readdir(dir);
    for (const name of entries) {
      try {
        const s = await stat(join(dir, name));
        if (s.isFile()) snap.set(name, s.mtimeMs);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return snap;
}

/**
 * 独立的绘画私教老师客户端（直接请求 ApiNebula OpenAI 兼容接口，默认 `gpt-6.2-sol`）。
 * 彻底脱离宿主多会话机制：不消耗 Antigravity 订阅额度，不会因宿主会话 UUID 克隆或重启而错乱。
 */
export function createStandaloneArtTeacher(config: StandaloneArtTeacherConfig): (input: ArtClassInput) => Promise<string> {
  const { homeDir } = config;
  const model = config.model ?? ART_TEACHER_MODEL;
  const timeoutMs = config.timeoutMs ?? 120_000;
  const fetchFn = config.fetchImpl ?? fetch;
  const nowFn = config.now ?? (() => new Date());

  const callTeacherApi = async (
    systemPrompt: string,
    history: readonly TeacherChatMessage[],
    userText: string,
    imageParts: readonly Record<string, unknown>[],
  ): Promise<string> => {
    if (config.apiKey.trim() === "" || config.baseUrl.trim() === "") {
      throw new Error("未配置绘画私教老师的 ApiNebula API Key 或 baseUrl。");
    }
    const base = config.baseUrl.replace(/\/+$/, "");
    const endpoint = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;

    const userContent =
      imageParts.length > 0
        ? [{ type: "text", text: userText }, ...imageParts]
        : userText;

    const messages: Array<Record<string, unknown>> = [
      { role: "system", content: systemPrompt },
      ...history.slice(-24).map((m) => ({ role: m.role, content: m.text })),
      { role: "user", content: userContent },
    ];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiKey.trim()}`,
        },
        body: JSON.stringify({ model, messages }),
        signal: controller.signal,
      });

      const bodyText = await resp.text();
      if (!resp.ok) {
        let detail = bodyText.slice(0, 240);
        try {
          const parsed = JSON.parse(bodyText) as unknown;
          detail = extractArtErrorMessage(parsed, detail);
        } catch {
          // keep raw snippet
        }
        throw new Error(`HTTP ${resp.status}: ${detail}`);
      }

      const parsed = JSON.parse(bodyText) as {
        choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
      };
      const rawContent = parsed.choices?.[0]?.message?.content;
      if (typeof rawContent === "string") return rawContent.trim();
      if (Array.isArray(rawContent)) {
        return rawContent
          .map((p) => (typeof p?.text === "string" ? p.text : ""))
          .join("")
          .trim();
      }
      return "";
    } finally {
      clearTimeout(timer);
    }
  };

  const executeTeacherTurn = async (turn: ArtClassPendingTurn): Promise<string> => {
    const now = nowFn();
    const state = readArtClassState(homeDir);
    if (state.active === null) {
      return "当前没有进行中的绘画私教课。";
    }
    const lesson = state.active;
    await mkdir(lesson.dir, { recursive: true });
    const beforeFiles = await listDirSnapshot(lesson.dir);

    const studentPrompt = formatStudentToTeacher({
      lesson,
      kind: turn.kind,
      message: turn.message,
      imagePaths: turn.images,
      now,
      wrappingUp: turn.wrappingUp,
      ...(turn.wrapReason === undefined ? {} : { wrapReason: turn.wrapReason }),
    });
    const imageParts = await loadImageParts(homeDir, lesson.dir, turn.images);
    const systemPrompt = buildArtTeacherPrompt(state, homeDir, now);
    const history = readTeacherHistory(homeDir);

    try {
      const teacherReply = await callTeacherApi(systemPrompt, history, studentPrompt, imageParts);
      const afterNow = nowFn();
      const afterFiles = await listDirSnapshot(lesson.dir);
      const newFiles: string[] = [];
      for (const [name, mtime] of afterFiles) {
        if (!beforeFiles.has(name) || (beforeFiles.get(name) ?? 0) < mtime) {
          newFiles.push(name);
        }
      }

      const updatedHistory: TeacherChatMessage[] = [
        ...history,
        { role: "user", text: studentPrompt, ts: now.toISOString() },
        { role: "assistant", text: teacherReply, ts: afterNow.toISOString() },
      ];
      await saveTeacherHistory(homeDir, updatedHistory);

      const latest = readArtClassState(homeDir);
      if (latest.active === null) {
        return teacherReply;
      }
      const nextLesson = { ...latest.active, turns: latest.active.turns + 1 };
      let nextState: ArtClassState = { ...latest, active: nextLesson };
      let endedReason: ArtClassEndReason | undefined;

      if (turn.wrappingUp || nextLesson.turns >= ART_CLASS_MAX_TURNS || isLessonTimedOut(nextLesson, afterNow)) {
        endedReason =
          turn.endReason ??
          (nextLesson.turns >= ART_CLASS_MAX_TURNS
            ? "turn-limit"
            : isLessonTimedOut(nextLesson, afterNow)
              ? "time-limit"
              : "student");
        nextState = archiveActiveLesson(nextState, endedReason, afterNow).state;
      }
      saveArtClassState(homeDir, nextState);
      config.onLog?.("art-class-turn-ok", {
        lessonId: nextLesson.lessonId,
        turns: nextLesson.turns,
        endedReason: endedReason ?? null,
      });

      return formatTeacherToStudent({
        lesson: nextLesson,
        teacherText: teacherReply,
        newFiles,
        now: afterNow,
        ...(endedReason === undefined ? {} : { endedReason }),
      });
    } catch (err) {
      const errNow = nowFn();
      const reason = extractArtErrorMessage(err, "绘画老师模型调用失败");
      const latest = readArtClassState(homeDir);
      config.onLog?.("art-class-turn-error", {
        lessonId: latest.active?.lessonId ?? null,
        turns: latest.active?.turns ?? 0,
        reason,
      });

      // 0 轮刚开课即失败：取消课次，绝不扣本周配额
      if (latest.active !== null && latest.active.turns === 0 && turn.kind === "start") {
        const { state: cancelledState } = cancelActiveLesson(latest);
        saveArtClassState(homeDir, cancelledState);
        return `开课失败，绘画老师模型暂时不可用（${reason}）。本次未计入本周上课次数，稍后可以重新开课。`;
      }

      // 课中失败：暂停计时并保存待续发轮次
      if (latest.active !== null) {
        const pausedState = pauseActiveLesson(latest, reason, turn, errNow);
        saveArtClassState(homeDir, pausedState);
        return (
          `绘画老师模型调用失败（${reason}）。当前课堂进度已保存并暂停计时（第 ${latest.active.turns}/${ART_CLASS_MAX_TURNS} 轮，已进行 ${elapsedMinutes(latest.active, errNow)}/${ART_CLASS_MAX_MINUTES} 分钟）。` +
          `等恢复后调用 art_class(action="resume") 即可接着上，或调用 art_class(action="end") 结束本节。`
        );
      }
      return `绘画老师调用失败：${reason}`;
    }
  };

  return async (input: ArtClassInput): Promise<string> => {
    const now = nowFn();
    const state = readArtClassState(homeDir);

    if (input.action === "status") {
      return formatArtClassStatus(state, now);
    }

    if (input.action === "start") {
      const check = canStartLesson(state, now);
      if (!check.ok) return check.reason;
      const lesson = createLessonRecord(homeDir, state, input.topic ?? "", now);
      await mkdir(lesson.dir, { recursive: true });
      saveArtClassState(homeDir, { ...state, active: lesson });
      return await executeTeacherTurn({
        kind: "start",
        message: input.message ?? "",
        images: input.images ?? [],
        wrappingUp: false,
      });
    }

    if (input.action === "resume") {
      if (!isLessonPaused(state.active)) {
        return '当前没有可恢复的绘画私教课。需要新开课请调用 art_class(action="start")。';
      }
      const { state: resumedState, resumed, pendingTurn } = resumeActiveLesson(state, now);
      if (resumed === null) {
        return "当前没有可恢复的绘画私教课。";
      }
      saveArtClassState(homeDir, resumedState);
      const turnToRun: ArtClassPendingTurn = pendingTurn ?? {
        kind: "say",
        message: input.message ?? "老师，我们恢复继续上课吧。",
        images: input.images ?? [],
        wrappingUp: false,
      };
      return await executeTeacherTurn(turnToRun);
    }

    if (input.action === "say") {
      if (state.active === null) {
        return '现在没有进行中的绘画私教课。需要开课请调用 art_class(action="start")。';
      }
      if (isLessonPaused(state.active)) {
        return '当前绘画私教课处于暂停状态，请先调用 art_class(action="resume") 恢复，或调用 art_class(action="end") 结束。';
      }
      const msg = (input.message ?? "").trim();
      if (msg === "" && (input.images ?? []).length === 0) {
        return "发送给老师的消息不能为空。message（文字）和 images（图片）至少需要一项。";
      }
      const timedOut = isLessonTimedOut(state.active, now);
      const upcomingTurn = state.active.turns + 1;
      const reachedTurnLimit = upcomingTurn >= ART_CLASS_MAX_TURNS;
      const wrappingUp = timedOut || reachedTurnLimit;
      return await executeTeacherTurn({
        kind: "say",
        message: msg,
        images: input.images ?? [],
        wrappingUp,
        ...(timedOut ? { endReason: "time-limit" as const, wrapReason: `本节已满 ${ART_CLASS_MAX_MINUTES} 分钟上限` } : {}),
        ...(!timedOut && reachedTurnLimit
          ? { endReason: "turn-limit" as const, wrapReason: `本轮为老师第 ${ART_CLASS_MAX_TURNS} 轮回复（已达上限）` }
          : {}),
      });
    }

    if (input.action === "end") {
      if (state.active === null) {
        return "现在没有进行中的绘画私教课。";
      }
      // 暂停态直接归档或取消（0 轮不扣次数）
      if (isLessonPaused(state.active)) {
        if (state.active.turns === 0) {
          saveArtClassState(homeDir, cancelActiveLesson(state).state);
          return "已取消这节尚未成功开聊的绘画私教课，不计入本周次数。";
        }
        const { state: archived, ended } = archiveActiveLesson(state, "student", now);
        saveArtClassState(homeDir, archived);
        return `已结束绘画私教课（${ended?.lessonId}，共 ${ended?.turns ?? 0} 轮）。所有脚本和图画保留在 ${ended?.dir}。`;
      }
      return await executeTeacherTurn({
        kind: "end",
        message: input.message ?? "老师，这节课先到这里，谢谢老师！",
        images: input.images ?? [],
        wrappingUp: true,
        endReason: "student",
        wrapReason: `学生申请提前下课（剩余约 ${remainingMinutes(state.active, now)} 分钟）`,
      });
    }

    return "未知 action，请使用 status / start / say / resume / end。";
  };
}
