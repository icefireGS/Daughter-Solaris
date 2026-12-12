import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ART_CLASS_MAX_MINUTES,
  ART_CLASS_MAX_PER_WEEK,
  ART_CLASS_MAX_TURNS,
  ART_TEACHER_MAX_RETRIES,
  archiveActiveLesson,
  buildArtTeacherPrompt,
  canStartLesson,
  cancelActiveLesson,
  countLessonsInWeek,
  createLessonRecord,
  elapsedMinutes,
  emptyArtClassState,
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
  weekKeyShanghai,
  type ArtClassState,
} from "../src/art-class.js";

const temps: string[] = [];
afterEach(async () => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("绘画私教课状态机与配额", () => {
  it("按 Asia/Shanghai 自然周（周一到周日）计算周键", () => {
    // 2026-11-29 23:30+08:00 是周日，2026-11-30 00:30+08:00 是下周一
    const sunNight = new Date("2026-11-29T15:30:00Z");
    const monMorning = new Date("2026-11-29T16:30:00Z");
    expect(weekKeyShanghai(sunNight)).not.toBe(weekKeyShanghai(monMorning));
  });

  it("一周最多两次成功开课，下周一自动重置", () => {
    const home = "D:/fake-home";
    const thu = new Date("2026-11-26T10:00:00+08:00");
    let state = emptyArtClassState();

    // 第 1 次开课
    expect(canStartLesson(state, thu).ok).toBe(true);
    const l1 = createLessonRecord(home, state, "画一只猫", thu);
    expect(l1.lessonId).toBe("2026-11-26-lesson-1");
    state = { ...state, active: l1 };
    // 上课中不能重复开课
    expect(canStartLesson(state, thu).ok).toBe(false);
    expect(countLessonsInWeek(state, l1.weekKey)).toBe(1);

    // 结束第 1 次
    state = archiveActiveLesson(state, "student", new Date(thu.getTime() + 10 * 60_000)).state;
    expect(canStartLesson(state, thu).ok).toBe(true);

    // 第 2 次开课（同一天序号递增）
    const l2 = createLessonRecord(home, state, "色彩练习", thu);
    expect(l2.lessonId).toBe("2026-11-26-lesson-2");
    state = { ...state, active: l2 };
    state = archiveActiveLesson(state, "turn-limit", new Date(thu.getTime() + 25 * 60_000)).state;
    expect(countLessonsInWeek(state, l2.weekKey)).toBe(ART_CLASS_MAX_PER_WEEK);

    // 本周第 3 次被拒绝
    const third = canStartLesson(state, thu);
    expect(third.ok).toBe(false);

    // 下周一可以重新开课
    const nextMon = new Date("2026-11-30T09:00:00+08:00");
    expect(canStartLesson(state, nextMon).ok).toBe(true);
  });

  it("30 分钟超时判定准确", () => {
    const start = new Date("2026-11-26T10:00:00+08:00");
    const lesson = createLessonRecord("D:/fake-home", emptyArtClassState(), "素描", start);
    expect(isLessonTimedOut(lesson, new Date(start.getTime() + 29 * 60_000))).toBe(false);
    expect(remainingMinutes(lesson, new Date(start.getTime() + 29 * 60_000))).toBe(1);
    expect(isLessonTimedOut(lesson, new Date(start.getTime() + ART_CLASS_MAX_MINUTES * 60_000))).toBe(true);
    expect(remainingMinutes(lesson, new Date(start.getTime() + 35 * 60_000))).toBe(0);
  });

  it("状态读写落盘一致", async () => {
    const dir = await mkdtemp(join(tmpdir(), "art-class-"));
    temps.push(dir);
    const now = new Date("2026-11-26T18:00:00+08:00");
    const lesson = createLessonRecord(dir, emptyArtClassState(), "水彩树", now);
    saveArtClassState(dir, {
      teacherSessionId: "session-teacher-1",
      active: lesson,
      history: [],
    });
    const loaded = readArtClassState(dir);
    expect(loaded.teacherSessionId).toBe("session-teacher-1");
    expect(loaded.active?.lessonId).toBe(lesson.lessonId);
    expect(loaded.active?.dir).toBe(lesson.dir);
  });

  it("老师系统提示词与师生消息格式包含关键事实信息", () => {
    const now = new Date("2026-11-26T18:00:00+08:00");
    const lesson = createLessonRecord("D:/fake-home", emptyArtClassState(), "星空", now);
    const prompt = buildArtTeacherPrompt({ active: lesson, history: [] }, "D:/fake-home", now);
    expect(lesson.turns).toBe(0);
    expect(prompt).toContain("绘画私教老师");
    expect(prompt).toContain(lesson.dir);
    expect(prompt).toContain(`老师已回话 0 / ${ART_CLASS_MAX_TURNS} 轮`);

    const toTeacher = formatStudentToTeacher({
      lesson: { ...lesson, turns: ART_CLASS_MAX_TURNS },
      kind: "say",
      message: "我改好了星星的颜色",
      imagePaths: [join(lesson.dir, "star.png")],
      now,
      wrappingUp: true,
      wrapReason: "已达 15 轮上限",
    });
    expect(toTeacher).toContain("已达 15 轮上限");
    expect(toTeacher).toContain("star.png");

    const toStudent = formatTeacherToStudent({
      lesson,
      teacherText: "这次亮部层次更清楚了。",
      newFiles: [join(lesson.dir, "demo.png")],
      now,
      endedReason: "turn-limit",
    });
    expect(toStudent).toContain("绘画老师说：");
    expect(toStudent).toContain("demo.png");
    expect(toStudent).toContain("本节绘画私教课已结束");
  });

  it("模型失败暂停后冻结计时、保留待续发内容，恢复后不消耗额外周配额", async () => {
    expect(ART_TEACHER_MAX_RETRIES).toBe(1);
    const dir = await mkdtemp(join(tmpdir(), "art-class-pause-"));
    temps.push(dir);
    const t0 = new Date("2026-11-26T10:00:00+08:00");
    const lesson = createLessonRecord(dir, emptyArtClassState(), "水彩", t0);
    let state: ArtClassState = { teacherSessionId: "session-t1", active: { ...lesson, turns: 3 }, history: [] };

    // 10 分钟后因老师模型失败暂停
    const tPause = new Date(t0.getTime() + 10 * 60_000);
    state = pauseActiveLesson(
      state,
      "502 Bad Gateway",
      { kind: "say", message: "我改好了背景", images: [], wrappingUp: false },
      tPause,
    );
    saveArtClassState(dir, state);
    const reloaded = readArtClassState(dir);
    expect(isLessonPaused(reloaded.active)).toBe(true);

    // 暂停 2 小时后仍不会超时，已进行时间冻结在 10 分钟
    const tLater = new Date(tPause.getTime() + 120 * 60_000);
    expect(isLessonTimedOut(reloaded.active!, tLater)).toBe(false);
    expect(elapsedMinutes(reloaded.active!, tLater)).toBe(10);
    expect(remainingMinutes(reloaded.active!, tLater)).toBe(20);
    expect(formatArtClassStatus(reloaded, tLater)).toContain("已暂停");

    // 恢复后继续上课：暂停的 2 小时被扣除，周配额仍为 1
    const { state: resumedState, resumed, pendingTurn } = resumeActiveLesson(reloaded, tLater);
    expect(isLessonPaused(resumedState.active)).toBe(false);
    expect(resumed?.turns).toBe(3);
    expect(pendingTurn?.message).toBe("我改好了背景");
    expect(elapsedMinutes(resumed!, new Date(tLater.getTime() + 5 * 60_000))).toBe(15);
    expect(countLessonsInWeek(resumedState, lesson.weekKey)).toBe(1);
  });

  it("0 轮失败课取消时不写入 history、不占用本周配额", () => {
    const t0 = new Date("2026-12-12T19:00:00+08:00");
    let state = emptyArtClassState();
    const l1 = createLessonRecord("D:/fake-home", state, "侧脸头发", t0);
    state = { ...state, active: l1 };
    state = pauseActiveLesson(
      state,
      "Request timed out. (TIMEOUT)",
      { kind: "start", message: "", images: [], wrappingUp: false },
      new Date(t0.getTime() + 60_000),
    );
    expect(countLessonsInWeek(state, l1.weekKey)).toBe(1);

    const { state: next, cancelled } = cancelActiveLesson(state);
    expect(cancelled?.lessonId).toBe(l1.lessonId);
    expect(next.active).toBeNull();
    expect(next.history).toHaveLength(0);
    expect(countLessonsInWeek(next, l1.weekKey)).toBe(0);
    expect(canStartLesson(next, t0).ok).toBe(true);
  });

  it("嵌套错误对象解析出可读文案，不再出现 [object Object]", () => {
    expect(
      extractArtErrorMessage({
        kind: "error",
        error: { message: "Request timed out.", code: "TIMEOUT" },
      }),
    ).toBe("Request timed out. (TIMEOUT)");
    expect(extractArtErrorMessage({ kind: "error", message: "502 Bad Gateway" })).toBe("502 Bad Gateway");
    expect(extractArtErrorMessage(new Error("ECONNRESET"))).toBe("ECONNRESET");
    expect(extractArtErrorMessage({}, "未知错误")).toBe("未知错误");
  });
});
