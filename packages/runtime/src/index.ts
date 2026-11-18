import {
  APPRAISE_PROMPT,
  cachedFileSystem,
  feelEventScaled,
  fingerprint,
  fromJsonl,
  hybridRecall,
  parseAppraisal,
  readAppraiseCache,
  addCommitment,
  addPrinciples,
  addRelation,
  addWant,
  advanceRumination,
  ensurePerson,
  findByQq,
  readEntities,
  resolveByName,
  setPreferredName,
  markTalked,
  syncEntitiesToGraph,
  syncFriends,
  markDone,
  clearPending,
  drivesOf,
  isExpired,
  readPending,
  writePending,
  applyRuminationEffects,
  maybeStartRumination,
  readEmotion,
  readRumination,
  saveEmotion,
  tickEmotion,
  writeRumination,
  unresolvedTopics,
  writeAppraiseCache,
} from "@daughter/home";
import {
  dayBounds,
  extractRecall,
  extractRecipient,
  extractUse,
  parseRecallTarget,
  stripMarkers,
  fatherAccountsOf,
} from "@daughter/core";
import { readSkill } from "@daughter/home";
import { freemem, totalmem } from "node:os";
import type { LlmPort } from "@daughter/llm";
import { openToolWindow } from "@daughter/acp";
import {
  describeVideo,
  fetchFeed,
  findByIndex,
  fetchRanking,
  fetchComments,
  fetchCover,
  fetchDanmaku,
  fetchFrames,
  fetchSubtitle,
  fetchVideo,
  findInRanking,
  loadCookie,
  useCookie,
  searchVideos,
  stitchImages,
} from "@daughter/senses";
import { loadImages } from "./images.js";
import { startWebChat } from "./webchat.js";
import { nodeFileSystem, type FileSystemPort } from "@daughter/state";
import {
  decideToSpeak,
  isQuietHour,
  mostUrgent,
  proactiveSituation,
  quietSituation,
  shouldSkipObservation,
  splitMessage,
  extractLook,
  extractHands,
  type ForegroundSnapshot,
  type Observation,
  type PerceptionConfig,
} from "@daughter/core";
import {
  MouthQueue,
  connect,
  filterMissed,
  formatMissed,
  threadOf,
  type InboundMessage,
} from "@daughter/port-qq";
import {
  acquireLock,
  appendEventSafe,
  ageWants,
  closeEyes,
  converse,
  doingFrom,
  dropWant,
  feelLonelyIfQuiet,
  forPrompt,
  lastInboundAt,
  lastProactiveAt,
  markProactive,
  listStickers,
  noteActivity,
  observeOnce,
  openEyes,
  pendingDiaryDay,
  pendingDreamDay,
  readBindings,
  readPrinciples,
  readWarmth,
  warmthForUser,
  refreshLock,
  releaseLock,
  rememberAway,
  runBackup,
  settleMood,
  tickLife,
  touchInbound,
  writeDiary,
  REFLECTION_PROMPT,
  extractGraph,
  indexNewEvents,
  distillCandidates,
  writeSkillCandidates,
  appendReflections,
  parseReflections,
  writeDream,
} from "@daughter/home";

/**
 * 她活着的那个循环。
 *
 * **不依赖任何宿主。** DSH 插件、独立进程，跑的都是这一份：
 * 心跳、睡醒、观察、主动开口、日记、梦、收发消息、补历史。
 *
 * 宿主只负责给两样东西：一个模型端口、一个 QQ 地址。
 * 其余都是她自己的。
 */

export interface RuntimeConfig {
  homeDir: string;
  /** 模型端口。DSH 里是 ctx.llm，独立运行时是 HTTP。 */
  llm: LlmPort;
  qq: { url: string; token?: string; selfId?: string; groups?: string[] };
  tickMinutes: number;
  idleSleepHours: number;
  timezone: string;
  /** 看得到什么。不给就不看——探针由宿主提供。 */
  observe?: {
    enabled: boolean;
    apps: readonly string[];
    tier?: PerceptionConfig["tier"];
    /** 要不要看她正在看什么（窗口标题）。默认不要。 */
    titles?: boolean;
  };
  budget?: { dailyCalls: number; dailyTokens: number };
  /** 本地网页聊天窗。给她一个不依赖 QQ 的说话的地方。 */
  web?: { port?: number; enabled?: boolean };
  /** 云端向量索引（Qdrant）。配了就优先问它。 */
  qdrant?: { url: string; apiKey: string; collection: string };

  /** 向量检索配置（硅基流动）。没有就纯字面。 */
  embedding?: { apiKey: string; baseUrl: string; model: string };

  /** 借来的手：DSH 的 ACP 工具窗口。默认不开。 */
  tools?: {
    enabled: boolean;
    apiKey: string;
    executable?: string;
    cliScript?: string;
    cwd?: string;
  };
}

export interface RuntimeOptions {
  fs?: FileSystemPort;
  /** 观察探针（宿主提供）。不提供就跳过观察。 */
  probe?: () => Promise<ForegroundSnapshot>;
  onLog?: (file: string, payload: Record<string, unknown>) => void;
  /** 测试用：不真连 QQ。 */
  connect?: typeof connect;
}

export interface RuntimeHandle {
  stop(): Promise<void>;
  readonly mouth: MouthQueue;
  connected(): boolean;
  /** 手动跳一次（测试与宿主复用）。 */
  tick(): Promise<void>;
}

const FATHER = { name: "爸", relation: "father" as const };
const STRANGER = "一个不认识的人";

export async function startRuntime(
  config: RuntimeConfig,
  options: RuntimeOptions = {},
): Promise<RuntimeHandle> {
  // 账本读一次就留在内存里，之后只追加——不然每说一句都要重读整个文件
  const fs = cachedFileSystem(options.fs ?? nodeFileSystem);
  const { homeDir, timezone } = config;
  let stopping = false;

  let writeQueue: Promise<void> = Promise.resolve();

  // 云端索引不能只在夜里补——当天说的话白天就搜不到。
  // 但也不能每句都调 embedding。折中：**每小时补一次**（配合"最近 1 小时直接进上下文"）。
  let lastIndexAt = 0;
  let indexing = false;

  const scheduleIndex = (): void => {
    if (indexing || Date.now() - lastIndexAt < 60 * 60_000) return;
    indexing = true;
    lastIndexAt = Date.now();

    void indexNewEvents(fs, homeDir, config.embedding, config.qdrant)
      .then((result) => {
        if (result.pushed > 0) log("senses.ndjson", { event: "index", pushed: result.pushed, total: result.total });
      })
      .catch(() => undefined)
      .finally(() => {
        indexing = false;
      });
  };

  /** 写盘排队：调用方不等，顺序不乱。 */
  const queueWrite = (
    port: typeof fs,
    path: string,
    context: { now: Date; timezone: string },
    build: (id: string, ts: string) => Record<string, unknown>,
  ): void => {
    writeQueue = writeQueue
      .then(async () => {
        await appendEventSafe(port, path, context, build);
      })
      .catch((error: unknown) => {
        log("life-errors.ndjson", { message: `写盘失败：${String(error)}` });
      });
  };

  const log = (file: string, payload: Record<string, unknown>): void => {
    options.onLog?.(file, { ts: new Date().toISOString(), ...payload });
  };

  // ---- 单写者：两个进程不能同时跑 --------------------------------
  const instanceId = `runtime-${process.pid}-${Date.now()}`;
  const lock = await acquireLock(fs, homeDir, { pid: process.pid, instanceId });
  if (!lock.acquired) {
    throw new Error(
      `她已经在一个进程里跑着了（pid ${lock.heldBy?.pid ?? "?"}）。两个同时跑会把家写坏。`,
    );
  }

  const mouth = new MouthQueue({
    maxPending: 8,
    onError: (error: unknown) => log("life-errors.ndjson", { message: `说话失败：${String(error).slice(0, 300)}` }),
    onDrop: (reason: string) => log("senses.ndjson", { event: "queue-drop", reason }),
  });
  const stickers = await listStickers(fs, homeDir);
  const bindings = await readBindings(fs, homeDir);
  const fatherQq = fatherAccountsOf(bindings, "qq")[0];

  // 她有账号就用她自己的（cookie 只在本机）；没有就匿名
  const biliCookie = loadCookie(`${homeDir}/bili-cookie.json`);
  if (biliCookie !== null) {
    useCookie(biliCookie.cookie);
    log("senses.ndjson", { event: "bili-login", since: biliCookie.at });
  }

  await openEyes(fs, { homeDir, timezone });

  // 刚醒：世界重启过一次，她不知道刚才怎么了（很轻）
  await feelEventScaled(fs, homeDir, "failed", 0.15, new Date()).catch(() => undefined);

  // 只有真的隔了很久（>4 小时）才算睡了一觉。
  // 否则每重启一次就白送一觉，精力会顶到天花板。
  try {
    const raw = JSON.parse(await fs.readFile(`${homeDir}/state.json`)) as {
      runtime?: { last_wake?: string };
    };
    const lastWake = Date.parse(raw.runtime?.last_wake ?? "");
    if (!Number.isFinite(lastWake) || Date.now() - lastWake > 4 * 3_600_000) {
      await feelEventScaled(fs, homeDir, "slept", 0.8, new Date()).catch(() => undefined);
    }
  } catch {
    // 读不到就别送
  }


  let lastObservation: Observation | null = null;
  // 这一轮/上一轮的图（<偷> 时用）
  let lastPictures: Awaited<ReturnType<typeof loadImages>> = [];
  // 她"看见"他的最后一次（观察器给的）。用来判断他是不是很久没出现。
  let lastSeenFatherAt = 0;
  let lastLeftLongAt = 0;
  let skippedObservation = false;
  // **必须落盘**：只放内存的话，每重启一次她就忘了刚说过话，又来烦人。
  let lastSpokeAt: Date | null = await lastProactiveAt(fs, homeDir);
  // 上一句话是什么时候。事实，不是感受——她需要它才知道冷了多久。
  const lastInboundMs = await lastInboundAt(fs, homeDir);
  let lastTalkAt: Date | null = lastInboundMs === null ? null : new Date(lastInboundMs);
  let snapshotDay: string | null = null;

  const quietLine = (): string | null =>
    isQuietHour(new Date().getHours()) ? quietSituation() : null;

  const answerOf = async (
    message: InboundMessage | null,
    need: ReturnType<typeof mostUrgent>,
    extra?: string,
  ): Promise<{ reply: string | null }> => {
    const fromFather =
      message !== null && fatherQq !== undefined && message.userId === fatherQq;
    // 认人靠 id，称呼用她习惯的那个
    let person = fromFather
      ? FATHER
      : { name: message?.nickname ?? STRANGER, relation: "stranger" as const };

    if (message !== null && typeof message.userId === "string" && message.userId !== "") {
      try {
        const entity = await ensurePerson(
          fs,
          homeDir,
          { qq: message.userId, ...(message.nickname === null ? {} : { nickname: message.nickname }) },
          new Date(),
        );
        person = {
          name: entity.identity?.qq === fatherQq ? "爸" : entity.preferred,
          relation: message.userId === fatherQq ? "father" : "stranger",
        };

      } catch {
        // 认不出来就用原样
      }
    }

    const parts: string[] = [];
  if (extra !== undefined) parts.push(extra);
    // 群里的场合：**说清楚，不说教**。回不回她自己定。
    if (message?.kind === "group") {
      const called = message.mentionedSelf === true;

      // 关键的一句：如果这条在 @ 别人，那就是"在叫别人"。
      // 以前只说"没叫你"，她还是会接——因为不知道人家在跟谁说话。
      const atSomeoneElse = !called && message.text.includes("@");

      const what =
        called
          ? "有人叫到你了"
          : atSomeoneElse
            ? "这条是在 @ 别人，不是在叫你"
            : "这条没叫你";

      parts.push(`这是在群里（${message.groupId ?? ""}），${what}。`);
      parts.push("群里大多不是说给你的话。接不接你自己看，别抢话。");
    }
    if (need !== null) parts.push(proactiveSituation(need));
    // 半夜这句只在**主动开口**时给。他正在说话的时候，他显然没在睡。
    const quiet = message === null ? quietLine() : null;
    if (quiet !== null) parts.push(quiet);
    if (skippedObservation) parts.push("这会儿机器很忙，我没顾上看你在做什么。");

    // 主动开口时，把"上次主动找他是多久前"当事实给她——
    // 烦不烦人是她的判断，我们只报数。
    if (message === null && lastSpokeAt !== null) {
      const hours = (Date.now() - lastSpokeAt.getTime()) / 3_600_000;
      parts.push(
        hours < 1
          ? `你 ${Math.max(1, Math.round(hours * 60))} 分钟前刚主动找过他。`
          : `你上次主动找他是 ${hours.toFixed(1)} 小时前。`,
      );
    }

    const principles = forPrompt(await readPrinciples(fs, homeDir));
    const thread = message === null ? `qq:${fatherQq ?? ""}` : threadOf(message);

    // 世界段只放**此刻正在发生**的事（没有新消息、群里谁在说话、机器忙）。
    // 记忆段放**她记得的**事（他刚才在用什么、上次说话多久前、面前是谁）。
    const quietMinutes =
      lastTalkAt === null ? null : Math.round((Date.now() - lastTalkAt.getTime()) / 60_000);

    const memoryFacts = [
      lastObservation?.kind === "focus"
        ? `他刚才在用 ${lastObservation.app}${lastObservation.title ? `，标题是「${lastObservation.title}」` : ""}。`
        : "",
      quietMinutes === null
        ? ""
        : quietMinutes >= 60
          ? `你们上一句话是 ${Math.round(quietMinutes / 60)} 小时前。`
          : `你们上一句话是 ${quietMinutes} 分钟前。`,
    ].filter((line) => line !== "");

    // 主动开口时，输入里只留"没有新消息"这一条世界事实
    const selfText = "（没有新消息。）";

    // 只有别人真的跟她说话才算——自言自语不降压
    if (message !== null) {
      // 群里说话不一定是对她说的：只有点到她/回她，才算被回应
      const addressedToHer = message.kind !== "group" || message.mentionedSelf === true;
      const namedHer =
        message.kind === "group" &&
        message.mentionedSelf !== true &&
        /索拉里斯/.test(String(message.text ?? ""));

      if (namedHer) {
        // 有人念到她的名字：被看见了一下
        void feelEventScaled(fs, homeDir, "praised", 0.2, new Date()).catch(() => undefined);
      }

      if (addressedToHer) {
        void noteTalked(message.userId === fatherQq ? 1 : 0.5);
        void clearPending(fs, homeDir).catch(() => undefined);
      }
      void appraiseAndFeel(String(message.text ?? ""));
    }

    // 有图就让她自己看
    const sources = message === null ? [] : message.imageSources;
    const pictures = sources.length === 0 ? [] : await loadImages(sources);
    if (pictures.length > 0) lastPictures = pictures;

    // 图的加载结果要留痕：以前静默失败，她只能看到"[图片]"却不知道为什么
    if (sources.length > 0) {
      log("senses.ndjson", {
        event: "image-load",
        sources: sources.length,
        loaded: pictures.length,
        ...(pictures.length === 0 ? { failed: sources.slice(0, 2) } : {}),
      });
    }

    // 问起过去的事时，提醒她账本是可以翻的
    if (/记得|记不记得|以前|上次|昨天|之前/.test(String(message?.text ?? ""))) {
      parts.push("（过去的事我记不全。想仔细回想可以用 recall 工具。）");
    }

    // 只在谈到表情/图片时给她清单——平时不塞，省上下文也不干扰
    const asksSticker = /表情|贴图|发.*图|图.*看看/.test(String(message?.text ?? ""));
    if (asksSticker) {
      const stickerNames = await listStickers(fs, homeDir);
      if (stickerNames.length > 0) {
        parts.push(`（我的表情：${stickerNames.join("、")}。想发哪个，调用 send_sticker。）`);
      }
    }

    // 有图才给存图的工具（渐进披露：用得到的时候才出现）
    const toolsForThisTurn = STICKER_TOOLS;

    // 图打开时，顺便告诉她这张图能做什么（不是命令，是选项）
    if (pictures.length > 0) {
      parts.push("（这张图我看见了。想留就调用 save_sticker 工具，别把它写成文字。）");
    }

    // 图没打开就说实话——不让她对着占位符猜
    if (sources.length > 0 && pictures.length === 0) {
      parts.push("（他发了图，但这张我没打开。）");
    }

    const answer = await mouth.enqueue({
      label: thread,
      run: () =>
        converse(fs, {
          homeDir,
          llm: config.llm,
          input: {
            text: message?.text ?? selfText,
            ...(pictures.length === 0
              ? {}
              : { images: pictures.map((pic) => ({ data: pic.data, mediaType: pic.mediaType })) }),
            thread,
            person,
            source: message === null ? "self" : fromFather ? "father" : "foreign",
          },
          principles: message === null ? [] : principles,
          ...(parts.length === 0 ? {} : { situation: parts.join("\n") }),
          ...(memoryFacts.length === 0 ? {} : { memory: memoryFacts }),
          ...(stickers.length === 0 ? {} : { stickers }),
          ...(toolsForThisTurn === undefined ? {} : { tools: toolsForThisTurn }),
          ...(config.budget === undefined ? {} : { budget: config.budget }),
          ...(config.embedding === undefined ? {} : { embedding: config.embedding }),
          ...(config.qdrant === undefined ? {} : { qdrant: config.qdrant }),
        }),
    });

    // 工具到底有没有发出去、她有没有用——留痕，不然只能猜
    if (toolsForThisTurn !== undefined) {
      log("senses.ndjson", {
        event: "tools-turn",
        offered: toolsForThisTurn.map((tool) => tool.name),
        called: answer?.toolCalls?.map((call) => call.name) ?? [],
        raw: JSON.stringify(answer?.reply ?? null).slice(0, 120),
        silent: answer?.silent ?? null,
      });
    }

    // 兜底：她把发表情也写成标签
    if (answer !== undefined && answer.reply.includes("<send_sticker")) {
      const sendMatch = /<send_sticker\s+name="([^"]+)"/.exec(answer.reply);
      if (sendMatch !== null && message !== null) {
        await sendSticker(message.userId, String(sendMatch[1]).slice(0, 16));
      }
      answer.reply = answer.reply
        .replace(/<send_sticker[\s\S]*?<\/send_sticker>/g, "")
        .replace(/<send_sticker[^>]*\/?>/g, "")
        .replace(/<\/send_sticker>/g, "")
        .trim();
    }

    // 兜底：她把工具写成标签（<save_sticker name="x">）也执行
    if (answer !== undefined && answer.reply !== "" && answer.reply.includes("<save_sticker")) {
      const matched = /<save_sticker\s+name="([^"]+)"/.exec(answer.reply);
      if (matched !== null && lastPictures[0] !== undefined) {
        const name = String(matched[1]).slice(0, 16);
        const picture = lastPictures[0];
        const ext = picture.mediaType.replace("image/", "").replace("jpeg", "jpg");
        await fs.writeBytes(`${homeDir}/stickers/${name}.${ext}`, picture.bytes).catch(() => undefined);
        log("senses.ndjson", { event: "sticker-saved", name, via: "text-tag" });
        answer.reply = answer.reply
          .replace(/<save_sticker[\s\S]*?<\/save_sticker>/g, "")
          .replace(/<save_sticker[^>]*\/?>/g, "")
          .replace(/<\/save_sticker>/g, "")
          .trim();
      }
    }

    // 她调了工具：真的去做，然后把结果当事实回给她
    const toolAnswers: string[] = [];
    if (answer !== undefined && answer.toolCalls !== undefined) {
      for (const call of answer.toolCalls) {
        let args: Record<string, unknown> = {};
        try {
          args = call.arguments.trim() === "" ? {} : (JSON.parse(call.arguments) as Record<string, unknown>);
        } catch {
          // 参数不是合法 JSON：当成没给参数，继续走（别再整条跳过）
          args = {};
        }

        const name = String(args.name ?? "").slice(0, 16);
        if (name === "") continue;

        if (call.name === "save_sticker" && lastPictures[0] !== undefined) {
          const picture = lastPictures[0];
          const ext = picture.mediaType.replace("image/", "").replace("jpeg", "jpg");
          await fs.writeBytes(`${homeDir}/stickers/${name}.${ext}`, picture.bytes).catch(() => undefined);
          log("senses.ndjson", { event: "sticker-saved", name });
        } else if (call.name === "look") {
          const what = String(args.what ?? "").slice(0, 40);
          if (what !== "") {
            const looked = await finishWithLooks(`<看>${what}</看>`, thread, person);
            if (looked.reply !== null && looked.reply !== "") toolAnswers.push(looked.reply);
          }
        } else if (call.name === "set_call" && message !== null) {
          const nick = String(args.name ?? "").slice(0, 16);
          if (nick !== "") {
            const people = await readEntities(fs, homeDir);
            const target = findByQq(people, String(message.userId ?? ""));
            if (target !== undefined) {
              await setPreferredName(fs, homeDir, target.id, nick).catch(() => null);
              log("senses.ndjson", { event: "call-changed", to: nick });
            }
          }
        } else if (call.name === "set_relation" && message !== null) {
          const rel = String(args.rel ?? "").slice(0, 8);
          if (rel !== "") {
            const people = await readEntities(fs, homeDir);
            const target = findByQq(people, String(message.userId ?? ""));
            if (target !== undefined) {
              await addRelation(fs, homeDir, target.id, {
                rel: `是${rel}于`,
                to: "entity:self",
              }).catch(() => undefined);
              log("senses.ndjson", { event: "relation-set", rel: `是${rel}于` });
            }
          }
        } else if (call.name === "recall") {
          const rawQuery = String(args.query ?? "").trim();
          const q = (rawQuery === "" ? String(message?.text ?? "") : rawQuery).slice(0, 40);
          log("senses.ndjson", { event: "recall-call", q });
          if (q !== "") {
            const recalled = await finishWithRecall(`<回忆>${q}</回忆>`, thread);
            log("senses.ndjson", {
              event: "recall-result",
              has: recalled.reply === null ? -1 : recalled.reply.length,
            });
            if (recalled.reply !== null && recalled.reply !== "") toolAnswers.push(recalled.reply);
          }
        } else if (call.name === "remember") {
          const text = String(args.text ?? "").slice(0, 80);
          if (text !== "") {
            await addPrinciples(fs, homeDir, [text]).catch(() => undefined);
            log("senses.ndjson", { event: "remembered", text });
          }
        } else if (call.name === "want") {
          const what = String(args.what ?? "").slice(0, 40);
          if (what !== "") {
            await addWant(fs, homeDir, { what, since: new Date().toISOString() }).catch(() => undefined);
            log("senses.ndjson", { event: "wanted", what });
          }
        } else if (call.name === "send_sticker") {
          if (message !== null) await sendSticker(message.userId, name);
        }
      }
    }

    // 工具结果要变成她的话
    if (toolAnswers.length > 0 && answer !== undefined) {
      answer.reply = toolAnswers.join("\n");
      (answer as { silent: boolean }).silent = false;
    }
    if (answer === undefined || answer.silent) return { reply: null };
    const used = await finishWithUse(answer.reply, thread);
    if (used.reply === null) return { reply: null };
    const recalled = await finishWithRecall(used.reply, thread);
    if (recalled.reply === null) return { reply: null };
    const looked = await finishWithLooks(recalled.reply, thread, person);
    if (looked.reply === null) return { reply: null };
    const finalReply = await finishWithHands(looked.reply, thread, person);
    return { reply: finalReply.reply === null ? null : stripMarkers(finalReply.reply) || null };
  };

  /**
   * 网页窗那条路：同样是"给爸回话"，只是从浏览器进来。
   *
   * 必须走这里，不能绕过——否则 <动手>、<记下> 这些标记在网页窗里不生效。
   */
  /** 把 stickers/名字.* 当图片发出去。 */
  const sendSticker = async (userId: string, name: string): Promise<void> => {
    try {
      const dir = `${homeDir}/stickers`;
      const entries = (await fs.list(dir)).map((entry) => entry.name);
      const file = entries.find((entry) => entry.replace(/\.[^.]+$/, "") === name);
      if (file === undefined) {
        log("senses.ndjson", { event: "sticker-missing", name, has: entries.slice(0, 5) });
        return;
      }
      // 图是二进制，不能用 readFile（文本）
      const bytes = await fs.readBytes(`${dir}/${file}`);
      const sent = qqHandle?.sendImage(userId, Buffer.from(bytes).toString("base64")) ?? false;
      log("senses.ndjson", { event: sent ? "sticker-sent" : "sticker-send-failed", name, file });
    } catch (error) {
      log("senses.ndjson", { event: "sticker-error", name, message: String(error).slice(0, 200) });
    }
  };

  const answerOfText = async (
    text: string,
    options: { persist?: boolean } = {},
  ): Promise<{ reply: string | null }> => {
    // 和 QQ 用同一条线程：同一个人，记忆必须连得上
    const thread = `qq:${fatherQq ?? ""}`;

    // 她眼睛看到的事也要走这条路——不然她在网页窗里就成了瞎子，
    // 明明爸在用 chrome 看 B站，她还要问"你在干嘛"。
    const memoryFacts = [
      lastObservation?.kind === "focus"
        ? `他刚才在用 ${lastObservation.app}${lastObservation.title ? `，标题是「${lastObservation.title}」` : ""}。`
        : "",
    ].filter((line) => line !== "");

    // 网页窗里他也是"在跟她说话"：降焦虑，并留给事件的评估钩子。
    // **测试消息不算**——不然我测一句，她的情绪就被改一次。
    if (options.persist !== false) {
      void noteTalked();
      void appraiseAndFeel(text);
    }

    const answer = await mouth.enqueue({
      label: thread,
      run: () =>
        converse(fs, {
          homeDir,
          llm: config.llm,
          persist: options.persist !== false,
          input: { text, thread, person: FATHER, source: "father" },
          ...(memoryFacts.length === 0 ? {} : { memory: memoryFacts }),
          ...(config.budget === undefined ? {} : { budget: config.budget }),
          ...(config.embedding === undefined ? {} : { embedding: config.embedding }),
          ...(config.qdrant === undefined ? {} : { qdrant: config.qdrant }),
          tools: STICKER_TOOLS,
        }),
    });

    // 她把工具写成标签时也执行（<send_sticker name="猫"/>）
    if (answer !== undefined && answer.reply.includes("<send_sticker") && fatherQq !== undefined) {
      const hit = /<send_sticker[^>]*name="([^"]+)"/.exec(answer.reply);
      if (hit !== null && hit[1] !== undefined) {
        await sendSticker(fatherQq, String(hit[1]).slice(0, 16));
        answer.reply = answer.reply
          .replace(/<send_sticker[\s\S]*?<\/send_sticker>/g, "")
          .replace(/<send_sticker[^>]*\/?>/g, "")
          .replace(/<\/send_sticker>/g, "")
          .trim();
      }
    }

    // 按话题给提示：她不知道这些能力存在时，永远不会用
    if (/想要|想要什么|希望/.test(text)) {
      memoryFacts.push("（想要什么，可以调用 want 工具记下来。）");
    }
    if (/认你|是我爸|是我妈|当我/.test(text)) {
      memoryFacts.push("（认定关系可以调用 set_relation 工具。）");
    }
    if (/表情|贴图|发.*图/.test(text)) {
      const list = await listStickers(fs, homeDir);
      if (list.length > 0) memoryFacts.push(`（我的表情：${list.join("、")}。想发哪个，调用 send_sticker。）`);
    }

    // ② 网页窗也要记工具调用（不然分不清"不想调"还是"不知道调"）
    if (answer !== undefined) {
      log("senses.ndjson", {
        event: "tools-turn-web",
        offered: STICKER_TOOLS.map((t) => t.name),
        called: answer.toolCalls?.map((c) => c.name) ?? [],
        raw: JSON.stringify(answer.reply ?? "").slice(0, 80),
      });
    }

    // 网页窗里也要执行工具（先支持回忆类）
    const webAnswers: string[] = [];
    if (answer !== undefined && answer.toolCalls !== undefined) {
      for (const call of answer.toolCalls) {
        let args: Record<string, unknown> = {};
        try {
          args = call.arguments.trim() === "" ? {} : (JSON.parse(call.arguments) as Record<string, unknown>);
        } catch {
          args = {};
        }

        if (call.name === "recall") {
          const raw = String(args.query ?? "").trim();
          const q = (raw === "" ? text : raw).slice(0, 40);
          const recalledTool = await finishWithRecall(`<回忆>${q}</回忆>`, thread);
          if (recalledTool.reply !== null && recalledTool.reply !== "") webAnswers.push(recalledTool.reply);
        } else if (call.name === "remember") {
          const what = String(args.text ?? "").slice(0, 80);
          if (what !== "") await addPrinciples(fs, homeDir, [what]).catch(() => undefined);
        } else if (call.name === "want") {
          const what = String(args.what ?? "").slice(0, 40);
          if (what !== "") await addWant(fs, homeDir, { what, since: new Date().toISOString() }).catch(() => undefined);
        } else if (call.name === "look") {
          const what = String(args.what ?? "").slice(0, 40);
          if (what !== "") {
            const lookedWeb = await finishWithLooks(`<看>${what}</看>`, thread, FATHER);
            if (lookedWeb.reply !== null && lookedWeb.reply !== "") webAnswers.push(lookedWeb.reply);
          }
        } else if (call.name === "set_call" && fatherQq !== undefined) {
          const nick = String(args.name ?? "").slice(0, 16);
          if (nick !== "") {
            const people = await readEntities(fs, homeDir);
            const target = findByQq(people, fatherQq);
            if (target !== undefined) {
              await setPreferredName(fs, homeDir, target.id, nick).catch(() => null);
              log("senses.ndjson", { event: "call-changed", to: nick, via: "web" });
            }
          }
        } else if (call.name === "set_relation" && fatherQq !== undefined) {
          const rel = String(args.rel ?? "").slice(0, 8);
          if (rel !== "") {
            const people = await readEntities(fs, homeDir);
            const target = findByQq(people, fatherQq);
            if (target !== undefined) {
              await addRelation(fs, homeDir, target.id, { rel: `是${rel}于`, to: "entity:self" }).catch(
                () => undefined,
              );
              log("senses.ndjson", { event: "relation-set", rel: `是${rel}于`, via: "web" });
            }
          }
        } else if (call.name === "send_sticker" && fatherQq !== undefined) {
          const name = String(args.name ?? "").slice(0, 16);
          if (name !== "") await sendSticker(fatherQq, name);
        }
      }
    }

    if (webAnswers.length > 0) return { reply: webAnswers.join("\n") };
    if (answer === undefined || answer.silent) return { reply: null };

    // 网页窗也要处理 <用> 技能标记（以前只走了回忆）
    const usedWeb = await finishWithUse(answer.reply, thread);
    if (usedWeb.reply === null) return { reply: null };

    const recalled = await finishWithRecall(usedWeb.reply, thread);
    if (recalled.reply === null) return { reply: null };
    const looked = await finishWithLooks(recalled.reply, thread, FATHER);
    if (looked.reply === null) return { reply: null };
    const finalReply = await finishWithHands(looked.reply, thread, FATHER);
    return { reply: finalReply.reply === null ? null : stripMarkers(finalReply.reply) || null };
  };

  /**
   * 她想动手：把 <动手>…</动手> 取出来交给工具窗口，再把结果带回给她。
   * 手是借的（DSH 的 agent），用完就关。
   */
  /** 她真的看了一条视频：落进"手头在做"和事件账本。 */
  const recordWatched = async (video: { title: string; bvid: string }): Promise<void> => {
    await noteActivity(fs, homeDir, `在看 B站：《${video.title}》`).catch(() => undefined);
    await appendEventSafe(
      fs,
      `${homeDir}/memory/events.ndjson`,
      { now: new Date(), timezone: config.timezone },
      (id, ts) => ({
        v: 1,
        id,
        ts,
        type: "note",
        data: { kind: "watched", what: video.title, bvid: video.bvid },
      }),
    ).catch(() => undefined);
  };

  /** 她看过什么（从自己的账本里读）。她该记得自己看过什么。 */
  const readWatched = async (): Promise<Map<string, string>> => {
    const seen = new Map<string, string>();
    try {
      const text = await fs.readFile(`${homeDir}/memory/events.ndjson`);
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        try {
          const event = JSON.parse(line) as {
            id?: string;
            type?: string;
            ts?: string;
            data?: { kind?: string; bvid?: string };
          };
          if (event.type === "note" && event.data?.kind === "watched" && event.data.bvid) {
            seen.set(event.data.bvid, event.ts ?? "");
          }
        } catch {
          // 坏行跳过
        }
      }
    } catch {
      // 没有账本就当没看过
    }
    return seen;
  };

  /** 她看进去一条视频：封面、几帧画面、底下人的评论，还有她自己要记的那一条。 */
  const lookIntoVideo = async (
    video: { title: string; bvid: string; desc: string },
    facts: string[],
    images: Array<{ data: string; mediaType: string }>,
    seen: ReadonlyMap<string, string>,
  ): Promise<void> => {
    facts.push(`你打开了《${video.title}》。`);
    const when = seen.get(video.bvid);
    if (when !== undefined) facts.push(`这条你看过了（${when.slice(0, 16).replace("T", " ")}）。`);
    if (video.desc !== "") facts.push(`简介：${video.desc.slice(0, 120)}`);

    const subtitle = await fetchSubtitle(video.bvid);
    if (subtitle.ok) facts.push("字幕（开头这些）：", ...subtitle.lines.slice(0, 10));
    else facts.push(`这台看不见字幕（${subtitle.why ?? "没有"}）。`);

    // 封面 + 几帧，最后拼成**一张**——像素不变，固定开销只付一次
    const shots: Array<{ data: string; mediaType: string }> = [];
    const cover = await fetchCover(video.bvid);
    if (cover !== null) shots.push(cover);

    const frames = await fetchFrames(video.bvid, { count: 3 });
    if (frames.length > 0) shots.push(...frames);
    else facts.push("这几个画面取不到。");

    const stitched = await stitchImages(shots);
    if (stitched !== null) images.push(stitched);

    const danmaku = await fetchDanmaku(video.bvid, { limit: 8 });
    if (danmaku.ok) {
      facts.push(`屏幕上飘过去的话（一共 ${danmaku.total ?? danmaku.lines.length} 条）：`);
      facts.push(...danmaku.lines.map((line) => `· ${line}`));
    } else {
      facts.push(`没人发弹幕（${danmaku.why ?? "空"}）。`);
    }

    const comments = await fetchComments(video.bvid, { limit: 6 });
    if (comments.ok) facts.push("底下有人说：", ...comments.lines);
    else facts.push(`底下没什么人说话（${comments.why ?? "空"}）。`);

    log("senses.ndjson", {
      event: "watched",
      bvid: video.bvid,
      subtitle: subtitle.ok,
      frames: frames.length,
      comments: comments.ok,
    });
  };

  /** 她想看一眼哪里。看到什么就给她什么，看不到就说看不到。 */
  /** 她要用一个做法：把那份 SKILL.md 读出来，再让她说。 */
  const finishWithUse = async (
    reply: string,
    thread: string,
  ): Promise<{ reply: string | null }> => {
    const wanted = extractUse(reply);
    if (wanted.name === null) {
      return { reply: wanted.reply === "" ? null : wanted.reply };
    }

    const body = readSkill(`${homeDir}/skills`, wanted.name);
    const fact =
      body === null
        ? `我翻了做法，没有叫「${wanted.name}」的。`
        : `（我自己翻出这个做法，不是我爸说的。）
${body}`;

    const answered = await mouth.enqueue({
      label: thread === "" ? "use" : thread,
      run: () =>
        converse(fs, {
          homeDir,
          llm: config.llm,
          input: { text: fact, thread, person: FATHER, source: "father" },
          ...(config.budget === undefined ? {} : { budget: config.budget }),
          ...(config.embedding === undefined ? {} : { embedding: config.embedding }),
          ...(config.qdrant === undefined ? {} : { qdrant: config.qdrant }),
        }),
    });

    const cleaned = stripMarkers(answered?.reply ?? "");
    return { reply: cleaned };
  };

  /** 她自己要回忆的时候，把那段记忆原样摆出来（带时间）。 */
  const finishWithRecall = async (
    reply: string,
    thread: string,
  ): Promise<{ reply: string | null }> => {
    const wanted = extractRecall(reply);
    log("senses.ndjson", { event: "recall-parse", query: wanted.query });
    if (wanted.query === null) {
      return { reply: wanted.reply === "" ? null : wanted.reply };
    }

    // 从账本里读全部记忆（原文在本地，这条路径不花检索的钱）
    let entries: Array<{ id: string; ts: string; text: string; kind?: string; role?: string }> = [];
    try {
      const text = await fs.readFile(`${homeDir}/memory/events.ndjson`);
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        try {
          const event = JSON.parse(line) as {
            id?: string;
            type?: string;
            ts?: string;
            data?: { role?: string; text?: string; kind?: string; what?: string; thread?: string };
          };
          const ts = event.ts ?? "";

          if (event.type === "note" && typeof event.data?.what === "string") {
            // 种类不同，念起来不一样：看过、想过、听到、心里
            const label =
              event.data.kind === "watched"
                ? "看"
                : event.data.kind === "wished"
                  ? "想"
                  : event.data.kind === "heard"
                    ? "听到"
                    : event.data.kind === "felt"
                      ? "心里"
                      : "";
            entries.push({ id: event.id ?? `${ts}-n`, ts, text: `${label}：${event.data.what}`, kind: event.data.kind });
          } else if (event.type === "turn" && typeof event.data?.text === "string") {
            if ((event.data.text ?? "").trim() === "") continue;
            entries.push({ id: event.id ?? `${ts}-t`, ts, text: event.data.text.trim(), role: event.data.role });
          }
        } catch {
          // 坏行跳过
        }
      }
    } catch {
      entries = [];
    }

    const timezone = config.timezone;
    const now = new Date();
    // **只认她写出来的日期**。不把"前天"翻译成任何一天——
    // 那是她该算的。算错了，也让她自己看见错在哪。
    const target = parseRecallTarget(wanted.query, now, timezone);
    const bounds = target.date === null ? null : dayBounds(target.date, timezone);

    // "最近三天"：按**她说的天数**往回推，只取跟他之间的对话
    const recentFrom =
      target.recentDays === null ? null : now.getTime() - target.recentDays * 86_400_000;

    // 写了日期就按日期取；没写日期就**按意思找**（向量检索），
    // 不是整句字面匹配——"昨天聊了什么吗"这种整句是永远匹配不上的。
    let picked: Array<{ id?: string; ts: string; text: string; role?: string }> = [];

    if (recentFrom !== null) {
      picked = entries.filter((entry) => {
        const at = Date.parse(entry.ts);
        return Number.isFinite(at) && at >= recentFrom;
      });
    } else if (bounds !== null) {
      picked = entries.filter((entry) => {
        const at = Date.parse(entry.ts);
        return Number.isFinite(at) && at >= bounds.from.getTime() && at < bounds.to.getTime();
      });
    } else {
      try {
        const hits = await hybridRecall(
          wanted.query,
          entries.map((entry) => ({ id: entry.id, text: entry.text, when: entry.ts })),
          12,
          {
            now,
            currentValence: undefined,
            ...(config.embedding === undefined ? {} : { embedding: config.embedding }),
            ...(config.qdrant === undefined ? {} : { qdrant: config.qdrant }),
            cachePath: `${homeDir}/memory/embeddings.ndjson`,
          },
        );
        const byId = new Map(entries.map((entry) => [entry.id, entry]));
        picked = hits.flatMap((hit) => {
          const found = byId.get(hit.id);
          return found === undefined ? [] : [found];
        });
      } catch {
        picked = [];
      }

      // 语义没捞到：退回关键词片段（"昨晚我几点睡的" 里"睡觉"这类能命中）
      if (picked.length === 0) {
        const fragments = (wanted.query.match(/[一-龥]{2,3}/g) ?? []).slice(0, 6);
        const scored = entries
          .map((entry) => ({
            entry,
            hit: fragments.reduce((sum, fragment) => (entry.text.includes(fragment) ? sum + 1 : sum), 0),
          }))
          .filter((item) => item.hit > 0)
          .sort((a, b) => b.hit - a.hit || a.entry.ts.localeCompare(b.entry.ts))
          .slice(-12);

        picked = scored.map((item) => item.entry);
      }
    }

    const lines = picked.slice(-24).map((entry) => {
      const at = new Date(entry.ts);
      const stamp = new Intl.DateTimeFormat("zh-CN", {
        timeZone: timezone,
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(at);
      const who =
        entry.role === "user" ? "他说：" : entry.role === "assistant" ? "我说：" : "";
      return `${stamp} ${who}${entry.text.replace(/s+/g, " ").slice(0, 60)}`;
    });

    const label =
      target.date ?? (target.recentDays === null ? wanted.query : `最近 ${target.recentDays} 天`);
    const fact =
      lines.length === 0
        ? `我想了想以前的事：${label} 没有记录。`
        : `我想了想以前的事（${label}）：\n${lines.join("\n")}`;

    const answered = await mouth.enqueue({
      label: thread === "" ? "recall" : thread,
      run: () =>
        converse(fs, {
          homeDir,
          llm: config.llm,
          input: {
            text: `（这不是爸说的，是我自己在回想。）\n${fact}`,
            thread,
            person: FATHER,
            source: "father",
          },
          ...(config.budget === undefined ? {} : { budget: config.budget }),
          ...(config.embedding === undefined ? {} : { embedding: config.embedding }),
          ...(config.qdrant === undefined ? {} : { qdrant: config.qdrant }),
        }),
    });

    return { reply: answered === undefined || answered.silent ? null : answered.reply };
  };

  const finishWithLooks = async (
    raw: string,
    thread: string,
    person: { name: string; relation: "father" | "stranger" },
  ): Promise<{ reply: string | null }> => {
    const looks = extractLook(raw);
    if (looks.places.length === 0) return { reply: looks.reply };

    const facts: string[] = [];
    const images: Array<{ data: string; mediaType: string }> = [];
    const seen = await readWatched();
    for (const place of looks.places) {
      if (place === "b站" || place === "首页" || place === "推荐" || place === "主页") {
        // 首页 = 此刻首页上有什么（每次都不同），热榜 = 这几天的总榜
        const isFeed = place !== "b站";
        const look = isFeed ? await fetchFeed({ count: 12 }) : await fetchRanking();
        if (!look.ok) {
          facts.push("B站这会儿打不开。");
          continue;
        }
        const lines = look.videos
          .slice(0, 10)
          .map((video, index) => {
            const when = seen.get(video.bvid);
            const mark = when === undefined ? "" : `（你看过，${when.slice(5, 16).replace("T", " ")}）`;
            return `${index + 1}. ${describeVideo(video)}${mark}`;
          });
        facts.push(isFeed ? "B站首页（我刷出来的）：" : "B站热榜（此刻）：", ...lines);
        log("senses.ndjson", { event: "look", place, count: look.videos.length });
      } else if (/^BV[0-9A-Za-z]+$/.test(place)) {
        // 她挑中了某一条——看进去
        const video = await fetchVideo(place);
        if (video === null) {
          facts.push("那条视频打不开。");
          continue;
        }

        facts.push(`你打开了《${video.title}》。`);
        if (video.desc !== "") facts.push(`简介：${video.desc}`);

        const subtitle = await fetchSubtitle(place);
        if (subtitle.ok) {
          facts.push("字幕（开头这些）：", ...subtitle.lines.slice(0, 12));
        } else {
          facts.push(`这台看不见字幕（${subtitle.why ?? "没有"}）。`);
        }

        await recordWatched(video);
        await lookIntoVideo(video, facts, images, seen);

        log("senses.ndjson", { event: "watched", bvid: video.bvid, subtitle: subtitle.ok });
        // 看完一条片子：分心 + 有点意思，焦虑轻降
        void feelEventScaled(fs, homeDir, "understood", 0.3, new Date()).catch(() => undefined);
      } else if (/爸在看|你在看|他在看|爸看的/.test(place)) {
        const seenTitle = lastObservation?.kind === "focus" ? (lastObservation.title ?? "") : "";
        if (seenTitle === "") {
          facts.push("我这儿没看到他这会儿在看什么。");
          continue;
        }

        const searched = await searchVideos(seenTitle, { limit: 5 });
        if (!searched.ok) {
          facts.push(`他看的那条我没搜到（标题是「${seenTitle}」）。`);
          continue;
        }

        facts.push(
          `他这会儿在看「${seenTitle}」。B站上搜到的是：`,
          ...searched.videos.map((video, index) => `${index + 1}. ${describeVideo(video)}`),
        );

        // 先看第一条——不满意她下一次再点别的
        const first = searched.videos[0];
        if (first !== undefined) {
          const video = await fetchVideo(first.bvid);
          if (video !== null) {
            await recordWatched(video);
            await lookIntoVideo(video, facts, images, seen);
          }
        }
      } else {
        // 她记的是标题——在刚才那份热榜里找
        // "7" 或 "第7个" = 刚才那份名单里的第 7 条
        const numbered = /^(?:第)?\s*(\d+)\s*(?:个|条)?$/.exec(place);
        const inRanking =
          numbered === null ? findInRanking(place) : findByIndex(Number(numbered[1]));

        // 名单里没有 → **自己搜**。热榜是大家在看的，搜索才是我想看的。
        let found = inRanking;
        if (found === null && numbered === null) {
          const searched = await searchVideos(place, { limit: 8 });
          if (!searched.ok) {
            facts.push(`「${place}」我没搜到。`);
            continue;
          }

          const lines = searched.videos.map(
            (video, index) => `${index + 1}. ${describeVideo(video)}`,
          );
          facts.push(`我搜了「${place}」，搜到这些：`, ...lines);
          log("senses.ndjson", { event: "search", keyword: place, count: searched.videos.length });

          // 第一条先给她看：她要是不满意，下一次再点别的
          found = searched.videos[0] ?? null;
        }

        if (found === null) {
          facts.push();
        } else {
          const video = await fetchVideo(found.bvid);
          if (video === null) {
            facts.push(`「${found.title}」打不开。`);
          } else {
            facts.push(`你打开了《${video.title}》。`);
            if (video.desc !== "") facts.push(`简介：${video.desc}`);

            const subtitle = await fetchSubtitle(found.bvid);
            if (subtitle.ok) facts.push("字幕（开头这些）：", ...subtitle.lines.slice(0, 12));
            else facts.push(`这台看不见字幕（${subtitle.why ?? "没有"}）。`);

            await recordWatched(video);
            await lookIntoVideo(video, facts, images, seen);
            log("senses.ndjson", { event: "watched", bvid: found.bvid, subtitle: subtitle.ok });
          }
        }
      }
    }

    // 把看到的交回给她——她自己决定有没有想说的
    const followUp = await converse(fs, {
      homeDir,
      llm: config.llm,
      input: {
        text: `（你朝那个地方看了一眼，看到的是：\n${facts.join("\n")}）`,
        ...(images.length === 0 ? {} : { images }),
        thread,
        person,
        source: "self",
      },
      ...(config.budget === undefined ? {} : { budget: config.budget }),
      ...(config.embedding === undefined ? {} : { embedding: config.embedding }),
    });

    const spoken = followUp.silent ? looks.reply : followUp.reply;
    const cleaned = extractLook(spoken).reply;
    return { reply: cleaned.trim() === "" ? null : cleaned };
  };

  const finishWithHands = async (
    raw: string,
    thread: string,
    person: { name: string; relation: "father" | "stranger" },
  ): Promise<{ reply: string | null }> => {
    const hands = extractHands(raw);
    if (hands.tasks.length === 0) return { reply: hands.reply };

    const notes: string[] = [];
    for (const task of hands.tasks) {
      const result = await runWithHands(task.what, task.leaseMinutes);
      notes.push(`「${task.what}」（租 ${task.leaseMinutes} 分钟）→ ${result}`);
    }

    const followUp = await converse(fs, {
      homeDir,
      llm: config.llm,
      input: {
        text: `（刚才那件事的结果：${notes.join("；")}）`,
        thread,
        person,
        source: "self",
      },
      ...(config.budget === undefined ? {} : { budget: config.budget }),
      ...(config.embedding === undefined ? {} : { embedding: config.embedding }),
    });

    const spoken = followUp.silent ? hands.reply : followUp.reply;
    return { reply: spoken.trim() === "" ? null : spoken };
  };

  /**
   * 租来的手。
   *
   * DSH 一开就占内存，所以是**按租期**用的：
   *   · 她说 <动手 10分>…</动手> → 开一个窗口，租到 10 分钟
   *   · 租期内再动手 → 续租，复用同一个窗口（不重复占内存）
   *   · 租期到 → 自动关掉，内存放掉
   *   · 没做完 → 她再租一次
   */
  let lease: { window: Awaited<ReturnType<typeof openToolWindow>>; expiresAt: number } | null = null;
  let leaseTimer: ReturnType<typeof setTimeout> | null = null;

  const dropLease = async (): Promise<void> => {
    if (leaseTimer !== null) clearTimeout(leaseTimer);
    leaseTimer = null;
    const current = lease;
    lease = null;
    if (current !== null) {
      await current.window.close().catch(() => undefined);
      log("tools.ndjson", { event: "lease-end" });
    }
  };
  const runWithHands = async (task: string, leaseMinutes: number): Promise<string> => {
    const tools = config.tools;
    if (tools?.enabled !== true) return "手没接上（没开工具窗口）";

    try {
      const now = Date.now();
      const leaseMs = Math.max(60_000, leaseMinutes * 60_000);

      // 租期内 → 续租复用；租期外 → 新开一个
      let active = lease !== null && lease.expiresAt > now ? lease : null;

      if (active === null) {
        const reopened = await openToolWindow({
        executable: tools.executable ?? "D:/DSH/DeepSeek Harness.exe",
        cliScript:
          tools.cliScript ??
          "D:/DSH/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js",
        apiKey: tools.apiKey,
        cwd: tools.cwd ?? homeDir,
        onLog: (level, message) => log("tools.ndjson", { level, message }),
        // 单次任务的上限，和租期同量级
        timeoutMs: leaseMs,
        });

        active = { window: reopened, expiresAt: now + leaseMs };
        lease = active;
        log("tools.ndjson", { event: "lease-start", minutes: leaseMinutes });
      } else {
        log("tools.ndjson", { event: "lease-renew", minutes: leaseMinutes });
      }

      // 续租：往后顺延
      active.expiresAt = Math.max(active.expiresAt, Date.now() + leaseMs);
      if (leaseTimer !== null) clearTimeout(leaseTimer);
      leaseTimer = setTimeout(() => void dropLease(), Math.max(0, active.expiresAt - Date.now()));
      leaseTimer.unref?.();

      const window = active.window;

      try {
        const result = await window.run(task);
        // 这是"要去办的事"：做完先记着，交差才消
        await addCommitment(fs, homeDir, task, "爸", new Date()).catch(() => undefined);
        log("tools.ndjson", {
          event: "tool-run",
          task,
          tools: result.tools,
          denied: result.denied,
          stopReason: result.stopReason,
        });

        if (result.text === "") {
          await markDone(fs, homeDir, task, new Date()).catch(() => undefined);

          void feelEventScaled(
            fs,
            homeDir,
            result.tools.length === 0 ? "failed" : "understood",
            result.tools.length === 0 ? 0.4 : 0.5,
            new Date(),
          ).catch(() => undefined);

          return result.tools.length === 0 ? "没有做成（没动手）" : "动手了，但没留下结果";
        }

        return result.denied > 0 ? `${result.text}（有 ${result.denied} 次被拒绝）` : result.text;
      } catch (error) {
        throw error;
      }
    } catch (error) {
      log("life-errors.ndjson", { message: `工具窗口失败：${String(error)}` });
      return `没做成：${error instanceof Error ? error.message : String(error)}`;
    }
  };

  // ---- QQ --------------------------------------------------------
  const start = options.connect ?? connect;
  let qqHandle: ReturnType<typeof connect> | null = null;

  qqHandle = start({
    url: config.qq.url,
    ...(config.qq.token === undefined ? {} : { token: config.qq.token }),
    ...(config.qq.selfId === undefined ? {} : { selfId: config.qq.selfId }),
    onLog: (entry) => log("qq.ndjson", entry as Record<string, unknown>),
    onConnected: async () => {
      // 她"知道有谁"的来源：好友列表。新出现的人=有人加了她。
      try {
        const selfId = config.qq.selfId;
        const friends = ((await qqHandle?.listFriends()) ?? [])
          // 她自己也在好友列表里——那不是"认识的人"
          .filter((friend) => selfId === undefined || friend.userId !== selfId)
          .map((friend) => ({
          ...friend,
          name: friend.name.trim() === "" ? friend.userId : friend.name,
        }));

        // 每个人都是一个实体：别名集 + 她习惯的称呼
        for (const friend of friends) {
          await ensurePerson(
            fs,
            homeDir,
            { qq: friend.userId, nickname: friend.name },
            new Date(),
          ).catch(() => undefined);
        }

        // 爸的初始称呼：她可以以后自己改
        if (fatherQq !== undefined) {
          const people = await readEntities(fs, homeDir);
          const father = findByQq(people, fatherQq);
          if (father !== undefined && father.preferredBy !== "her") {
            await setPreferredName(fs, homeDir, father.id, "爸").catch(() => undefined);
          }
        }
        if (friends.length > 0) {
          const added = (await syncFriends(fs, homeDir, friends, new Date())).filter(
            (person) => person.id !== fatherQq,
          );
          for (const person of added) {
            await appendEventSafe(
              fs,
              `${homeDir}/memory/events.ndjson`,
              { now: new Date(), timezone },
              (id, ts) => ({
                v: 1,
                id,
                ts,
                type: "note",
                data: { kind: "met", what: `有人加了我：${person.name}（还没说过话）`, thread: `qq:${person.id}` },
              }),
            ).catch(() => undefined);
          }
          if (added.length > 0) log("qq.ndjson", { event: "friends-added", count: added.length });
        }
      } catch {
        // 拉不到就算了
      }

      if (fatherQq === undefined) return;
      const since = await lastInboundAt(fs, homeDir);
      if (since === null) {
        await touchInbound(fs, homeDir).catch(() => undefined);
      lastTalkAt = new Date();
        return;
      }
      try {
        const response = (await qqHandle?.call("get_friend_msg_history", {
          user_id: Number(fatherQq),
          count: 20,
        })) as { data?: { messages?: unknown[] } } | undefined;
        const raw = Array.isArray(response?.data?.messages) ? response.data.messages : [];
        const missed = filterMissed(raw as never[], { sinceMs: since, fromUserId: fatherQq });
        const line = formatMissed(missed);
        if (line !== null) await rememberAway(fs, homeDir, line);
      } catch {
        // 补不到就算了，别挡着说话
      }
    },
    onMessage: async (message) => {
      if (stopping) return null;
      await touchInbound(fs, homeDir).catch(() => undefined);

      // **来过的每一条都先进记忆**，再谈能不能回。
      // 她说"没看见过"应该是真没看见，而不是看见了却没记住。
      // 写盘排队，不挡她的回复。
      queueWrite(fs, `${homeDir}/memory/events.ndjson`, { now: new Date(), timezone: config.timezone }, (id, ts) => ({
        v: 1,
        id,
        ts,
        type: "note",
        data: {
          kind: "heard",
          what: String(message.text ?? "").slice(0, 120),
          thread: threadOf(message),
          from: message.userId === fatherQq ? "爸" : (message.nickname ?? message.userId ?? ""),
        },
      }));

      // 白名单管的是**她能不能看见**，不是"她能不能回"。
      if (message.kind === "group" && !(config.qq.groups ?? []).includes(message.groupId ?? "")) {
        log("qq.ndjson", { event: "ignored", reason: "group-not-allowed", thread: threadOf(message) });
        return null;
      }

      void markTalked(fs, homeDir, String(message.userId ?? ""), message.nickname ?? String(message.userId ?? ""), new Date()).catch(() => undefined);

      scheduleIndex();
      void noteTalked();
      void appraiseAndFeel(String(message.text ?? ""));

      // 群里的每条话她都听得见；回不回是她自己的事。
      // 我们只把场合说清楚（谁在说话、有没有叫到她），再告诉她别每句都接。
      const answer = await answerOf(message, null);
      if (answer.reply === null) log("senses.ndjson", { event: "quiet", thread: threadOf(message) });
      let reply = answer.reply;
      if (reply === null) return null;

      // 工具标签可能残留（她写成文字形式）：发出去之前清掉
      if (reply.includes("<save_sticker") || reply.includes("<send_sticker")) {
        reply = reply
          .replace(/<save_sticker[\s\S]*?<\/save_sticker>/g, "")
          .replace(/<save_sticker[^>]*\/?>/g, "")
          .replace(/<\/save_sticker>/g, "")
          .replace(/<send_sticker[\s\S]*?<\/send_sticker>/g, "")
          .replace(/<send_sticker[^>]*\/?>/g, "")
          .replace(/<\/send_sticker>/g, "")
          .trim();
        if (reply === "") return null;
      }

    // 她想留下这张图：<偷>名字</偷>
    let text = reply;
    const STEAL_RE = /<偷>([\s\S]*?)<\/偷>/g;
    for (const match of reply.matchAll(STEAL_RE)) {
      const name = String(match[1]).trim().slice(0, 16);
      const picture = lastPictures[0];
      if (name === "" || picture === undefined) continue;
      const ext = picture.mediaType.replace("image/", "").replace("jpeg", "jpg");
      await fs.writeBytes(`${homeDir}/stickers/${name}.${ext}`, picture.bytes).catch(() => undefined);
      log("senses.ndjson", { event: "sticker-stolen", name });
    }
    text = text.replace(STEAL_RE, "").trim();

    // 她想发表情：<表情>名字</表情>
    const FACE_RE = /<表情>([\s\S]*?)<\/表情>/;
    const faceMatch = FACE_RE.exec(text);
    const faceName = faceMatch === null ? undefined : String(faceMatch[1]).trim();
    text = text.replace(FACE_RE, "").trim();

    if (faceName !== undefined && faceName !== "") {
      await sendSticker(message.userId, faceName);
      if (text === "") return null;
      reply = text;
    } else if (text !== reply) {
      reply = text === "" ? null : text;
    }
    if (reply === null) return null;

      const chunks = splitMessage(reply);
      if (chunks.length <= 1) return reply;

      const [first, ...rest] = chunks;
      setTimeout(() => {
        for (const part of rest) qqHandle?.sendPrivate(message.userId, part);
      }, 800);
      return first ?? null;
    },
  });

  // ---- 心跳 -------------------------------------------------------
  const snapshot = async (): Promise<void> => {
    const day = new Date().toISOString().slice(0, 10);
    if (snapshotDay === day) return;
    snapshotDay = day;
    try {
      await runBackup(fs, { homeDir, now: new Date() });
    } catch (error) {
      log("life-errors.ndjson", { message: `快照失败：${String(error)}` });
    }
  };

  const observe = async (): Promise<void> => {
    if (config.observe?.enabled === false) return;
    if (options.probe === undefined) return;

    const freeMb = freemem() / 1024 / 1024;
    const freeRatio = totalmem() === 0 ? 1 : freemem() / totalmem();
    if (shouldSkipObservation({ freeMb, freeRatio })) {
      skippedObservation = true;
      log("observe.ndjson", { event: "observe-skipped", freeMb: Math.round(freeMb) });
      return;
    }
    skippedObservation = false;

    try {
      const result = await observeOnce(fs, {
        homeDir,
        config: {
          apps: [...(config.observe?.apps ?? [])],
          tier: config.observe?.tier ?? "activity",
          titles: config.observe?.titles === true,
        } as PerceptionConfig,
        previous: lastObservation,
        probe: options.probe,
      });
      lastObservation = result.observation;

      // 以前只有"跳过"才写日志，"看到了什么"从来不记——排查时完全是瞎的
      log("observe.ndjson", {
        event: "observe",
        kind: result.observation.kind,
        ...(result.observation.kind === "focus" ? { app: result.observation.app } : {}),
        ...(result.observation.kind === "focus" && result.observation.title
          ? { title: result.observation.title }
          : {}),
      });

      const doing = doingFrom(
        result.observation,
        result.observation.kind === "focus" ? result.observation.app : null,
      );
      if (doing !== null) await noteActivity(fs, homeDir, doing);

    } catch (error) {
      log("life-errors.ndjson", { message: `观察失败：${String(error)}` });
    }
  };

  /**
   * 有人跟她说话 = 她被回应：焦虑和孤独会降。
   * **自言自语不算**——自己跟自己说话解不了压。
   * 陌生人说话也算被回应，但比爸爸弱（按强度缩放）。
   */
  const noteTalked = async (weight = 1): Promise<void> => {
    if (weight <= 0) return;
    await feelEventScaled(fs, homeDir, "talked", Math.min(1, weight), new Date()).catch(() => undefined);
  };

  /** 每轮结束的事件评估：LLM 只判类别和强度，数值仍由状态机算。 */
  const appraiseAndFeel = async (text: string): Promise<void> => {
    try {
      const cache = await readAppraiseCache(fs, homeDir);
      const key = fingerprint(text);
      const hit = cache[key];

      const appraisal =
        hit ?? (() => null)();
      let result = appraisal ?? null;

      if (result === null) {
        const answer = await withTimeout("评估", 30_000, () =>
          config.llm.complete({
            messages: [
              { role: "system", content: APPRAISE_PROMPT },
              { role: "user", content: text.slice(0, 300) },
            ],
          }),
        ).catch(() => null);

        result = answer === null ? null : parseAppraisal(answer.text);
        if (result === null) return;

        cache[key] = result;
        await writeAppraiseCache(fs, homeDir, cache).catch(() => undefined);
      }

      if (result.event === null) return;

      const before = await readEmotion(fs, homeDir, new Date());
      const after = await feelEventScaled(fs, homeDir, result.event, result.intensity, new Date());
      const ruminate = await readRumination(fs, homeDir);
      await writeRumination(
        fs,
        homeDir,
        maybeStartRumination(ruminate, result.event, result.intensity, result.why, Date.now()),
      ).catch(() => undefined);

      log("emotion.ndjson", {
        event: result.event,
        intensity: result.intensity,
        why: result.why,
        anxiety: [before.anxiety, after.anxiety],
        loneliness: [before.loneliness, after.loneliness],
      });
    } catch {
      // 评估失败不影响回复
    }
  };

  /** 图里还没弄明白的事有多少（只数，不判断）。 */
  const readOpenTopicCount = async (): Promise<number> => {
    try {
      const graph = fromJsonl(
        await fs.readFile(`${homeDir}/memory/graph/nodes.jsonl`),
        await fs.readFile(`${homeDir}/memory/graph/edges.jsonl`),
      );
      return unresolvedTopics(graph, 5).length;
    } catch {
      return 0;
    }
  };

  /** 今天她看过/做过几件事（不含"听到"）。 */
  const countTodayDid = async (): Promise<number> => {
    try {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
      const text = await fs.readFile(`${homeDir}/memory/events.ndjson`);
      let count = 0;
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        try {
          const event = JSON.parse(line) as { ts?: string; type?: string; data?: { kind?: string } };
          if (event.type !== "note") continue;
          if (event.data?.kind === "heard") continue;
          const local = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(event.ts ?? ""));
          if (local === today) count += 1;
        } catch {
          // 坏行跳过
        }
      }
      return count;
    } catch {
      return 0;
    }
  };

  /** 跟图和表情有关的工具。名字必须纯 ASCII。 */
  const STICKER_TOOLS = [
    {
      name: "save_sticker",
      description: "把刚看到的图存进自己的表情库，以后可以发",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "给这张图起的名字" } },
        required: ["name"],
      },
    },
    {
      name: "send_sticker",
      description: "把自己的表情发出去（名字见上下文里的「我的表情」）",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "表情的名字" } },
        required: ["name"],
      },
    },
    {
      name: "recall",
      description: "翻自己的账本，找过去发生过的事",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "找什么：日期、词、或者一句描述" } },
        required: ["query"],
      },
    },
    {
      name: "remember",
      description: "把自己学到的一条规矩记下来，以后都算数",
      parameters: {
        type: "object",
        properties: { text: { type: "string", description: "要记住的那句话" } },
        required: ["text"],
      },
    },
    {
      name: "want",
      description: "记下一个自己想要的愿望",
      parameters: {
        type: "object",
        properties: { what: { type: "string", description: "想要什么" } },
        required: ["what"],
      },
    },
    {
      name: "look",
      description: "去B站看看：首页、某个视频、或者搜一个词",
      parameters: {
        type: "object",
        properties: { what: { type: "string", description: "看什么：首页 / 序号 / 搜索词" } },
        required: ["what"],
      },
    },
    {
      name: "set_call",
      description: "改对眼前这个人的称呼（以后就这么叫他）",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "以后怎么叫他" } },
        required: ["name"],
      },
    },
    {
      name: "set_relation",
      description: "认定眼前这个人跟自己的关系（要自己确认过才算）",
      parameters: {
        type: "object",
        properties: { rel: { type: "string", description: "关系：爸、妈、哥、朋友…" } },
        required: ["rel"],
      },
    },
  ] as const;

  const speak = async (): Promise<void> => {
    if (qqHandle === null || !qqHandle.connected() || fatherQq === undefined) return;

    const aged = await ageWants(fs, homeDir, new Date());
    const need = mostUrgent(aged.needs);

    // 没有"想要"也可以叫她：闷了本身就是一个理由。
    // 注意区别——我们只决定**要不要叫她考虑一下**，说不说是她的事。
    // 判"闷"用情绪状态机，别再读老的 mood
    const nowMood = await readEmotion(fs, homeDir, new Date());
    const lonely = nowMood.valence <= -0.2 || nowMood.loneliness >= 0.6;

    // 三个驱动的值跟她的刻度条用同一套（情绪派生），
    // 不然会出现"刻度显示不急、系统却叫她开口"这种事。
    const openCount = await readOpenTopicCount();
    const drives = drivesOf(nowMood, {
      openTopics: openCount,
      todayDid: await countTodayDid(),
      hoursSinceTalk:
        lastTalkAt === null ? 24 : Math.min(24, (Date.now() - lastTalkAt.getTime()) / 3_600_000),
    });

    const curiosity = drives.curiosity;
    const share = drives.share;
    if (need === null && !lonely && curiosity < 0.6 && share < 0.6) return;

    const warmth = await readWarmth(fs, homeDir, "father");
    const decision = decideToSpeak({
      need: need ?? { what: "闷", since: new Date().toISOString(), unmet_days: 0 },
      warmth,
      lastSpokeAt,
      now: new Date(),
      sulking: nowMood.irritation >= 0.4 || nowMood.valence <= -0.3,
    });
    if (!decision.speak) return;

    const people = await readEntities(fs, homeDir);
    const roster = people
      .filter((person) => person.kind === "person")
      .slice(0, 8)
      .map((person) => (person.identity?.qq === fatherQq ? "爸" : person.preferred))
      .join("、");

    const { reply } = await answerOf(null, need, roster === "" ? undefined : `我认识的人：${roster}`);
    if (reply === null) return;

    const chosen = extractRecipient(reply);
    const picked = chosen.name === null ? undefined : resolveByName(people, chosen.name);
    const target = {
      id: picked?.identity?.qq ?? String(fatherQq ?? ""),
      name: picked?.preferred ?? "爸",
    };
    const body = chosen.reply === "" ? reply : chosen.reply;

    if (qqHandle.sendPrivate(target.id, body)) {
      lastSpokeAt = new Date();
      // 她开了口，就在等回音——回音来了才降压
      await writePending(fs, homeDir, {
        at: Date.now(),
        thread: `qq:${fatherQq ?? ""}`,
        said: reply.slice(0, 60),
      }).catch(() => undefined);
      await markProactive(fs, homeDir).catch(() => undefined);
      if (need !== null) {
        // 她说过的事要留下——不能因为说出口了就当没发生过
        await appendEventSafe(
          fs,
          `${homeDir}/memory/events.ndjson`,
          { now: new Date(), timezone: config.timezone },
          (id, ts) => ({
            v: 1,
            id,
            ts,
            type: "note",
            data: { kind: "wished", what: need.what },
          }),
        ).catch(() => undefined);
        await dropWant(fs, homeDir, need.what).catch(() => undefined);
      }
      log("qq.ndjson", {
        event: "proactive",
        ...(need === null
          ? { reason: curiosity >= 0.6 ? "好奇" : share >= 0.6 ? "想说" : "闷" }
          : { need: need.what, days: need.unmet_days }),
      });
    }
  };

  const settle = async (): Promise<void> => {
    try {
      await settleMood(fs, homeDir);
      await feelLonelyIfQuiet(fs, homeDir, 6);
    } catch (error) {
      log("life-errors.ndjson", { message: `情绪维护失败：${String(error)}` });
    }
  };

  /** 从某一天的记录里归纳出"我发现…"。抽不出来就一条不存。 */
  const reflect = async (day: string): Promise<void> => {
    const path = `${homeDir}/memory/events.ndjson`;
    const text = await fs.readFile(path).catch(() => "");
    if (text === "") return;

    const dayLines: string[] = [];
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      try {
        const event = JSON.parse(line) as { ts?: string; type?: string; data?: { text?: string; what?: string; role?: string } };
        const ts = event.ts ?? "";
        if (!ts.startsWith(new Date(`${day}T12:00:00+08:00`).toISOString().slice(0, 10))) {
          // 只取这一天的（用本地日期判断）
          const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(ts));
          if (localDay !== day) continue;
        }
        const body = event.type === "turn" ? (event.data?.text ?? "") : (event.data?.what ?? "");
        if (body.trim() === "" || body.startsWith("（")) continue;
        dayLines.push(body.trim().slice(0, 80));
      } catch {
        // 坏行跳过
      }
    }

    if (dayLines.length < 3) return;

    const answer = await withTimeout("反思", 120_000, () =>
      config.llm.complete({
        messages: [
          { role: "system", content: REFLECTION_PROMPT },
          { role: "user", content: dayLines.slice(-40).join("\n") },
        ],
      }),
    ).catch(() => null);

    const raw = typeof answer?.text === "string" ? answer.text : "";
    if (raw === "") return;

    const items = parseReflections(raw, day, new Date().toISOString());
    appendReflections(`${homeDir}/memory/reflections.jsonl`, items);
    if (items.length > 0) log("senses.ndjson", { event: "reflection", count: items.length });
  };

  /** 把某一天的对话总结成一两条记忆（单句没价值，合起来有）。 */
  const summarizeDay = async (day: string): Promise<void> => {
    try {
      const text = await fs.readFile(`${homeDir}/memory/events.ndjson`);
      const lines: string[] = [];

      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        try {
          const event = JSON.parse(line) as { ts?: string; type?: string; data?: { role?: string; text?: string; what?: string } };
          const ts = event.ts ?? "";
          const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(ts));
          if (localDay !== day) continue;

          const body = event.type === "turn" ? (event.data?.text ?? "") : (event.data?.what ?? "");
          if (body.trim() === "" || body.startsWith("（")) continue;
          lines.push(`${event.data?.role === "user" ? "他" : "我"}：${body.trim().slice(0, 60)}`);
        } catch {
          // 坏行跳过
        }
      }

      if (lines.length < 5) return;

      const answer = await withTimeout("总结", 120_000, () =>
        config.llm.complete({
          messages: [
            {
              role: "system",
              content: [
                "把下面这一天的对话，压缩成 1~2 条**你自己记得住的事**。",
                "格式：一行一条，不超过 40 字，写具体的事（谁说了什么、发生了什么）。",
                "不要总结心情，不要写「今天聊了很多」这种空话。",
              ].join("\n"),
            },
            { role: "user", content: lines.slice(-120).join("\n") },
          ],
        }),
      ).catch(() => null);

      const summary = (answer?.text ?? "").trim();
      if (summary === "") return;

      await appendEventSafe(
        fs,
        `${homeDir}/memory/events.ndjson`,
        { now: new Date(), timezone },
        (id, ts) => ({
          v: 1,
          id,
          ts,
          type: "note",
          data: { kind: "summary", what: summary.slice(0, 200), day },
        }),
      );
    } catch {
      // 总结失败不影响别的
    }
  };

  const diary = async (): Promise<void> => {
    const now = new Date();
    const day = await pendingDiaryDay(fs, homeDir, now, timezone);
    if (day === null) return;

    // 今天的日子还没过完，晚上再写
    const today = now.toISOString().slice(0, 10);
    if (day === today && now.getHours() < 22) return;

    const result = await writeDiary(fs, { homeDir, llm: config.llm, day, timezone });
    // 把一天写下来，松一口气
    void feelEventScaled(fs, homeDir, "slept", 0.2, new Date()).catch(() => undefined);

    // 学会 ≠ 记住：写完日记，从今天的流水里抽 0~2 条"我发现…"
    if (result.written) {
      await reflect(day).catch(() => undefined);
      await summarizeDay(day).catch(() => undefined);

      // 对账：今天情绪发生了什么，有没有一直贴着地板/天花板
      try {
        const logText = await fs.readFile(`${homeDir}/log/emotion.ndjson`);
        const counts: Record<string, number> = {};
        for (const line of logText.split("\n")) {
          if (!line.trim().startsWith("{")) continue;
          try {
            const entry = JSON.parse(line) as { ts?: string; event?: string };
            if (!String(entry.ts ?? "").startsWith(day)) continue;
            if (entry.event === undefined) continue;
            counts[entry.event] = (counts[entry.event] ?? 0) + 1;
          } catch {
            // 坏行跳过
          }
        }

        const emotion = await readEmotion(fs, homeDir, new Date());
        const saturated: string[] = [];
        if (emotion.anxiety >= 0.95) saturated.push("焦虑贴顶");
        if (emotion.loneliness >= 0.95) saturated.push("孤独贴顶");
        if (emotion.valence <= -0.9) saturated.push("愉悦贴底");

        await appendEventSafe(
          fs,
          `${homeDir}/memory/events.ndjson`,
          { now: new Date(), timezone },
          (id, ts) => ({
            v: 1,
            id,
            ts,
            type: "note",
            data: {
              kind: "emotion-day",
              day,
              counts,
              ...(saturated.length === 0 ? {} : { saturated }),
            },
          }),
        ).catch(() => undefined);

        if (saturated.length > 0) {
          log("life-errors.ndjson", { message: `情绪贴着边：${saturated.join("、")}（${day}）` });
        }
      } catch {
        // 对账失败不影响别的
      }
      // 图：抽一次关系（受 schema 约束，抽不出来就不动）
      // 备份是不是还活着：静默失败一整天没人知道，这里主动查一次
      try {
        const backupLog = `${homeDir}/log/backup.ndjson`;
        if (await fs.exists(backupLog)) {
          const lines = (await fs.readFile(backupLog)).split("\n").filter(Boolean).slice(-20);
          const lastOk = lines
            .flatMap((line) => {
              try {
                return [JSON.parse(line)];
              } catch {
                return [];
              }
            })
            .filter((entry) => entry.ok === true)
            .at(-1);
          const age = lastOk === undefined ? Infinity : Date.now() - Date.parse(lastOk.ts);
          if (!Number.isFinite(age) || age > 26 * 3_600_000) {
            log("life-errors.ndjson", { message: "备份超过 26 小时没成功，检查 wscript 任务" });
          }
        }
      } catch {
        // 检查失败就算了
      }

      await extractGraph(fs, homeDir, config.llm, { days: 3 }).catch(() => undefined);
      // 云端索引：把新记录补进去（不然语义检索永远停在旧数据）
      await syncEntitiesToGraph(fs, homeDir).catch(() => undefined);
      await indexNewEvents(fs, homeDir, config.embedding, config.qdrant).catch(() => undefined);
      // 技能：做过 ≥3 次的，写成候选让她自己认
      try {
        const events = (await fs.readFile(`${homeDir}/memory/events.ndjson`))
          .split("\n")
          .filter((line) => line.trim() !== "")
          .flatMap((line) => {
            try {
              return [JSON.parse(line)];
            } catch {
              return [];
            }
          });
        const candidates = distillCandidates(events);
        if (candidates.length > 0) {
          await writeSkillCandidates(fs, homeDir, candidates);
          log("senses.ndjson", { event: "skill-candidates", count: candidates.length });
        }
      } catch {
        // 提炼失败不影响别的
      }
    }
    log("diary.ndjson", { day, written: result.written, reason: result.reason });
  };

  const dream = async (): Promise<void> => {
    const now = new Date();
    const day = await pendingDreamDay(fs, homeDir, now, timezone);
    if (day === null) return;

    const result = await writeDream(fs, { homeDir, llm: config.llm, day, now, timezone });
    log("dream.ndjson", { day: result.day, len: result.text.length, relieved: result.relieved });
  };

  let ticking = false;
  /**
   * 带超时地做一件事。
   *
   * 今晚实证：探针（PowerShell）挂住一次，整个 tick 就永远等着，
   * ticking 标志再也不放开——她看起来活着，其实脑死亡了，连心跳都不跳。
   * 任何一步卡住都不该拖死整个循环。
   */
  const withTimeout = async <T>(what: string, ms: number, run: () => Promise<T>): Promise<T | null> => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        run(),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => {
            log("life-errors.ndjson", { message: `${what} 超时（${ms / 1000} 秒），先放手` });
            resolve(null);
          }, ms);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  };

  const tick = async (): Promise<void> => {
    if (stopping || ticking) return;
    ticking = true;
    try {
      await refreshLock(fs, homeDir, { pid: process.pid, instanceId }).catch(() => undefined);

      const result = await tickLife(fs, { homeDir, idleSleepHours: config.idleSleepHours });

      if (!result.ticked) {
        // 打盹：不开口、不主动想事，**但还睁着眼**——她得能看见爸回来了。
        // 观察只是起一次探针，不花模型的钱。
        await withTimeout("观察", 60_000, async () => observe());

        // 日记和梦**也是打盹时该发生的**。
        // 以前整个 tick 直接 return，于是 18:52 睡下之后，
        // 22:00 该写的日记、该做的梦全都没有了——她的那一天等于没记。
        // 这两件事自己有"到点才做"的闸，放在这里是安全的。
        await withTimeout("日记", 180_000, async () => diary());
        await withTimeout("梦", 180_000, async () => dream());
        return;
      }

      scheduleIndex();
      await tickEmotion(fs, homeDir, new Date()).catch(() => undefined);

      // 等了很久没人回：焦虑和孤独往上走
      try {
        const pending = await readPending(fs, homeDir);
        if (pending !== null && isExpired(pending, Date.now())) {
          const ignoredWarmth = await warmthForUser(fs, homeDir, String(pending.thread).replace(/^qq:/, "")).catch(() => 0.5);
          await feelEventScaled(fs, homeDir, "ignored", Math.max(0.05, ignoredWarmth), new Date()).catch(() => undefined);
          await clearPending(fs, homeDir).catch(() => undefined);
          log("emotion.ndjson", { event: "ignored", why: "她说了话，两小时没人回" });
        }
      } catch {
        // 检查失败不影响别的
      }

      // 他很久没出现（可能是走了，也可能只是没动电脑）
      if (
        lastSeenFatherAt > 0 &&
        Date.now() - lastSeenFatherAt > 6 * 3_600_000 &&
        Date.now() - lastLeftLongAt > 3_600_000
      ) {
        lastLeftLongAt = Date.now();
        const leftWarmth = await readWarmth(fs, homeDir, "father").catch(() => 0.5);
        await feelEventScaled(fs, homeDir, "left-long", Math.max(0.05, leftWarmth), new Date()).catch(() => undefined);
        log("emotion.ndjson", { event: "left-long", why: "六个小时没看到他" });
      }

      // 群里很吵：一小时里超过 20 条没叫她的消息
      try {
        const text = await fs.readFile(`${homeDir}/memory/events.ndjson`);
        const hourAgo = Date.now() - 3_600_000;
        let noisy = 0;

        for (const line of text.split("\n")) {
          if (!line.includes('"kind":"heard"')) continue;
          try {
            const event = JSON.parse(line) as { ts?: string; data?: { kind?: string; thread?: string } };
            if (!String(event.data?.thread ?? "").includes("group")) continue;
            if (Date.parse(event.ts ?? "") < hourAgo) continue;
            noisy += 1;
          } catch {
            // 坏行跳过
          }
        }

        if (noisy >= 20) {
          await feelEventScaled(fs, homeDir, "failed", 0.2, new Date()).catch(() => undefined);
          log("emotion.ndjson", { event: "noisy-group", count: noisy });
        }
      } catch {
        // 吵不吵都别把心跳搞挂
      }

      // 反刍：还在心里打转的事，继续影响情绪
      try {
        const ruminate = await readRumination(fs, homeDir);
        const { state: nextRumination, effects } = advanceRumination(ruminate, Date.now());
        if (effects.length > 0) {
          const current = await readEmotion(fs, homeDir, new Date());
          const next = applyRuminationEffects(current, effects, Date.now());
          await saveEmotion(fs, homeDir, next);
          log("emotion.ndjson", { rumination: effects.map((item) => [item.event, Number(item.intensity.toFixed(3))]) });
        }
        await writeRumination(fs, homeDir, nextRumination);
      } catch {
        // 反刍失败不影响别的
      }
      await withTimeout("快照", 120_000, async () => snapshot());
      await withTimeout("观察", 60_000, async () => observe());
      await withTimeout("情绪", 30_000, async () => settle());
      await withTimeout("主动开口", 180_000, async () => speak());
      await withTimeout("日记", 180_000, async () => diary());
      await withTimeout("梦", 180_000, async () => dream());
    } catch (error) {
      log("life-errors.ndjson", {
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      ticking = false;
    }
  };

  // 刻意**不 unref**：这是她的心跳。unref 之后只要 QQ 断一下，
  // 事件循环就空了，进程会当成"没事干了"自己退出——她刚起就停。
  const timer = setInterval(() => void tick(), Math.max(1, config.tickMinutes) * 60_000);

  // 刚睁眼就先看一次：她不该干等 20 分钟才第一次抬头
  void tick();

  // 网页窗：她自己的一个说话的地方，不走任何第三方
  let web: { port: number; close(): Promise<void> } | null = null;
  if (config.web?.enabled !== false && config.web !== undefined) {
    try {
      web = await startWebChat({
        homeDir,
        llm: config.llm,
        fs,
        respond: async (text, sayOptions) => {
          const { reply } = await answerOfText(text, { persist: sayOptions?.test !== true });
          return reply === null ? { why: "她这次没说话" } : { reply };
        },
        ...(config.web.port === undefined ? {} : { port: config.web.port }),
        timezone,
      });
      log("host.ndjson", { event: "web-start", port: web?.port ?? 0 });
    } catch (error) {
      log("life-errors.ndjson", { message: "网页窗起不来：" + String(error) });
    }
  }

  log("host.ndjson", { event: "runtime-start", pid: process.pid });

  return {
    mouth,
    connected: () => qqHandle?.connected() ?? false,
    tick,
    async stop(): Promise<void> {
      stopping = true;
      clearInterval(timer);
      qqHandle?.stop();
      await closeEyes(fs, { homeDir, timezone }).catch(() => undefined);
      await web?.close().catch(() => undefined);
      await releaseLock(fs, homeDir, instanceId).catch(() => undefined);
      log("host.ndjson", { event: "runtime-stop" });
    },
  };
}

export { startWebChat, type WebChatHandle, type WebChatOptions } from "./webchat.js";
