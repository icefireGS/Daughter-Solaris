import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  isoZoned,
  type EventSource,
  type State,
} from "@daughter/contracts";
import {
  extractFeeling,
  extractCallName,
  extractRelation,
  extractReading,
  labelsOf,
  extractSilence,
  extractReport,
  extractImpression,
  addGap,
  closeUnderstood,
  describeGap,
  extractGapMarkers,
  extractFarewell,
  extractScar,
  mostTense,
  extractSticker,
  extractToldName,
  extractWish,
  extractTeaching,
  DEFAULT_RECALL_LIMIT,
  bodyOf,
  computeBody,
  personOf,
  TALK_WARMTH,
  temperatureFor,
  renderPersona,
  toCandidates,
  type PersonaPerson,
  forgetHint,
} from "@daughter/core";
import type { ChatImage, ChatMessage, LlmPort } from "@daughter/llm";
import { EventLog, StateStore, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";
import { appendEventSafe, recordStarved } from "./event-id.js";
import { addPrinciples } from "./principles.js";
import { recordPrompt } from "./prompt-log.js";
import { addWant } from "./needs.js";
import { hybridRecall } from "./hybrid-recall.js";
import { layeredRecall } from "./layered-recall.js";
import { readMemorySpace } from "./memory-space.js";
import { drivesOf, feelEventScaled, readEmotion } from "./emotion-store.js";
import {
  addRelation,
  addSaidName,
  ensurePerson,
  findByQq,
  readEntities,
  setPreferredName,
} from "./entities.js";
import { observePersonFacts } from "./entity-observe.js";
import {
  addCommitment,
  markReported,
  pending as pendingCommitments,
  readCommitments,
  unreported as unreportedCommitments,
} from "./commitments.js";
import { findEntities, fromJsonl, renderNeighborhood, unresolvedTopics } from "./graph.js";
import { readReflections, renderReflections } from "./reflections.js";
import { listSkills, renderSkillIndex } from "./skills.js";
import { setToldName } from "./people.js";
import { appendImpression } from "./impressions.js";
import { addScar, readScars } from "./scars.js";
import { ageGaps, readGaps, writeGaps } from "./gaps.js";
import { recordStarved as appendStarvedNote } from "./event-id.js";
import { readDiaries } from "./diary.js";
import { touchRelation } from "./relations.js";

/**
 * Mind 的对话回路。
 *
 * **这是她自己的嘴。** 之前她只能借 DSH 的 agent loop 说话（人格段注入），
 * 那条路只对 DSH 会话有效。有了这个回路，她才能：
 *   - 在 QQ 上说话（消息不在任何 DSH 会话里）
 *   - 主动开口（没有人在说话的时候）
 *
 * 三步：装配 → 调模型 → 落事件。人格走 system 消息，**不进历史**。
 */

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

interface TurnRecord {
  id: string;
  ts: string;
  role: "user" | "assistant";
  text: string;
  /** 这句话是在哪条线程上说的——它决定这条记忆归谁。 */
  thread: string;
  mood?: { valence: number; energy: number };
}

export interface ConverseInput {
  text: string;
  /** 线程标识，如 `qq:700003`、`dsh:session-xxx`。 */
  thread: string;
  person: PersonaPerson;
  /** 这话是谁说的。她的回答永远是 `self`。 */
  source: EventSource;
  /** 这条消息附带的图。宿主收不了就当没有。 */
  images?: readonly ChatImage[];
}

export interface ConverseOptions {
  homeDir: string;
  llm: LlmPort;
  input: ConverseInput;
  now?: Date;
  timezone?: string;
  maxTokens?: number;
  /**
   * 自检用：跑一次但不留痕——不动情绪、不动关系、不动预算。
   * 否则每跑一次自检，就假装跟她亲了一次。
   */
  ephemeral?: boolean;
  /** 只回话、不写进记忆池（测试消息用）。 */
  persist?: boolean;
  /** 人设总量上限（字符）。默认 6000，超了先砍记忆与风格，核不砍。 */
  maxPersonaChars?: number;
  /** 这一轮给她哪些工具（function calling）。 */
  tools?: ReadonlyArray<{ name: string; description: string; parameters: Record<string, unknown> }>;
  /** 她的表情库（名字列表）。不传就是不能发表情。 */
  stickers?: readonly string[];
  /** 带几轮上下文。默认 20（够长的一段对话）。 */
  historyLimit?: number;
  /** 只带最近几个小时说过的话。默认 6 小时。 */
  historyHours?: number;
  /** 日预算。超了就睡，不降智继续聊。 */
  budget?: { dailyCalls: number; dailyTokens: number };
  /** 额外注入的原则与记忆（可选）。 */
  principles?: readonly string[];
  memories?: ReadonlyArray<{ id: string; when: string; text: string }>;
  /** 此刻的场合：群聊、私聊、旁听。**告诉她，不替她决定。** */
  situation?: string;
  /** 最近几天跟这个人的交流（带时间），独立成块，不吃记忆预算。 */
  recentLines?: readonly string[];
  /** 向量检索配置。不传就纯字面。 */
  embedding?: { apiKey: string; baseUrl: string; model: string };
  /** 云端向量索引。 */
  qdrant?: { url: string; apiKey: string; collection: string };
  /** 她记得的日常事实（他刚才在用什么、上次说话多久前）。 */
  memory?: readonly string[];
}

export class BudgetExhaustedError extends Error {
  override readonly name = "BudgetExhaustedError";
}

export interface ConverseResult {
  reply: string;
  /** 她自己决定不说话。**不是失败**——沉默也是一种回答。 */
  silent: boolean;
  /** 这次她决定记下的原则（可能为空）。 */
  lessons: string[];
  /** 她想发的表情（文件不存在时为空）。 */
  sticker?: string;
  toolCalls?: ReadonlyArray<{ id: string; name: string; arguments: string }>;
  turnId: string;
  events: string[];
  tokensIn: number;
  tokensOut: number;
}

export async function converse(
  fs: FileSystemPort,
  options: ConverseOptions,
): Promise<ConverseResult> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const statePath = homePath(options.homeDir, HOME_PATHS.state);
  const store = new StateStore(fs, statePath, STATE_REGISTRY);
  const { state } = await store.load();

  const budget = checkBudget(state, options.budget, now, timezone);

  // 饿是**身体**，不是账本：进人设之前先落到她身上
  const bonus = budget.day === isoZoned(now, timezone).slice(0, 10) ? (state.runtime.budget.bonus ?? 0) : 0;
  const hungerInput = {
    usedCalls: budget.calls,
    limitCalls: (options.budget?.dailyCalls ?? 400) + bonus,
    remainingTokens: Math.max(0, (options.budget?.dailyTokens ?? 2_000_000) - budget.tokens),
    limitTokens: options.budget?.dailyTokens ?? 2_000_000,
  };
  // 身体独立算：只吃事实（预算、清醒时长），不听情绪
  const body = computeBody(bodyOf(state), {
    now,
    remainingCalls: Math.max(0, hungerInput.limitCalls - budget.calls),
    limitCalls: hungerInput.limitCalls,
    lastWake: state.runtime.last_wake ?? null,
    lastSleep: state.runtime.last_slept ?? null,
  });
  state.body = body;

  // 体力压低兴奋上限这件事，现在由情绪状态机里的 bodyDrift 负责

  const core = await fs.readFile(homePath(options.homeDir, HOME_PATHS.core));
  // 说话方式只用**她自己写的那份**（pnpm train:style 产出）。
  // 原始样本只当语料，不再进提示词——抄作业不等于学会。
  const style = await readLearnedStyle(fs, options.homeDir);

  const lastTalkAt = state.runtime.last_talk === undefined
    ? now.getTime() - 24 * 3_600_000
    : Date.parse(String(state.runtime.last_talk));
  const lastTalk = Number.isFinite(lastTalkAt) ? lastTalkAt : now.getTime() - 24 * 3_600_000;
  const character = await readCharacter(fs, options.homeDir);

  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events));
  const ts = isoZoned(now, timezone);

  // 先取历史，再写这一条——否则她会在上下文里看见自己刚说的话
  //
  // 按**时间**取，不按条数：只取最近 6 轮的话，聊久一点前面就掉出去了，
  // 她只能靠检索去捞"刚才说过什么"。改成"最近几个小时的都带上"（有上限），
  // 更像人记得刚才那段对话。
  // 历史交给 DSH（transcript）；本地不再拼窗口
  const limit = options.historyLimit ?? 0;
  // 1 小时内的对话直接进上下文；更早的靠她自己翻账本
  const withinHours = options.historyHours ?? 0;
  const currentPerson = personOf(options.input.thread);
  const allTurns = await readTurns(log);
  // 空线程 = 老记录，归当前这个人；别因为没记线程就丢掉
  const samePerson = allTurns.filter(
    (turn) => turn.thread === "" || personOf(turn.thread) === currentPerson,
  );
  const since = now.getTime() - withinHours * 3_600_000;
  const recent = samePerson.filter((turn) => {
    const at = Date.parse(turn.ts ?? "");
    return !Number.isFinite(at) || at >= since;
  });

  // 1 小时太短的话（比如隔了半天才回一句），至少把刚才那几句接上
  const MIN_TURNS = 10;
  const tail = samePerson.slice(-MIN_TURNS);
  const merged = new Map<string, TurnRecord>();
  for (const turn of [...tail, ...recent]) merged.set(turn.id, turn);
  const turns = [...merged.values()].sort((a, b) => a.ts.localeCompare(b.ts));
  const history = turns.slice(-limit).map((turn) => ({
    role: turn.role,
    content: turn.text,
  }));

  const relationKey =
    options.input.person.relation === "father" ? "father" : options.input.person.name;
  const warmth = state.relations_summary[relationKey]?.warmth;

  // 更早的、她想得起来的：只从**真实说过的话**里检索，检索不到就是空
  // 日记也是她的记忆：那天她写下来的，比一条对话重
  //
  // 以前对陌生人**不给她日记**——那是怕她说漏家里的私事，
  // 但代价是"面对陌生人时她少了一部分自己"。记忆不删：
  // 日记照给，只在人设里告诉她"这是私事，说给谁听你自己定"。
  // 技能索引（只有名字和触发条件，正文不在这里）
  const skillIndex = renderSkillIndex(listSkills(homePath(options.homeDir, "skills")));

  // 还没弄明白的事（从图里取，只给事实）
  // 他说的关于自己的事（"我是老王"）：只记声明，不认定
  if (options.ephemeral !== true && options.persist !== false) {
    const qq = options.input.thread.replace(/^qq:/, "");
    if (/^\d+$/.test(qq)) {
      const observed = observePersonFacts(options.input.text);
      if (observed.saidNames !== undefined && observed.saidNames.length > 0) {
        const entity = await ensurePerson(fs, options.homeDir, { qq }, now);
        for (const name of observed.saidNames) {
          await addSaidName(fs, options.homeDir, entity.id, name).catch(() => null);
        }
      }
    }
  }

  // 欠着的事：做完没说、或者他交代了还没做
  const commitments = await readCommitments(fs, options.homeDir);
  const openLoops = [
    ...unreportedCommitments(commitments).map((item) => `${item.what}（做完了，还没告诉他）`),
    ...pendingCommitments(commitments).map((item) => `${item.what}（说了要做，还没做）`),
  ];

  // 情绪：她自己写不了，只能由状态机维护
  const emotion = await readEmotion(fs, options.homeDir, now);

  // state.json 里的 mood 只是镜像：别的读取方（渲染、后台）看到的是同一份
  if (options.ephemeral !== true) {
    state.mood = {
      valence: emotion.valence,
      energy: emotion.energy,
      labels: labelsOf(emotion),
      since: state.mood.since,
    };
  }
  const openQuestions = await readOpenQuestions(fs, options.homeDir);


  // 认知：她最近自己归纳出来的
  const reflectionText = renderReflections(
    readReflections(homePath(options.homeDir, "memory/reflections.jsonl"), 4),
  );

  // 图：命中她这句话里的实体，取一两跳以内的关联
  const graphLines = await readGraphLines(fs, options.homeDir, options.input.text);

  const diaries = await readDiaries(fs, options.homeDir, 7);
  // 日记是**摘要**：会丢掉"对面那一块"，所以标成 summary 压低权重
  // **整本账本 → 一个池子**：对话、她看过的、想过的、心里难受过的都在里面。
  // 以前笔记只进云端索引、不进本地候选池，同一本账本两种读法。
  const space = await readMemorySpace(log);


  // 今天做过/看过的事：分享欲的来源（不是我们替她想讲什么）
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
  const todayDid = space
    .filter((entry) => entry.source === "note" && entry.kind !== "heard")
    .filter((entry) => {
      const at = Date.parse(entry.ts);
      return Number.isFinite(at) && new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(at)) === todayKey;
    })
    .map((entry) => entry.text);

  const spaceCandidates = space
    .filter((entry) => entry.source === "note")
    .map((entry) => ({ id: entry.id, when: entry.ts, text: entry.text }));

  const diaryCandidates = diaries.map((entry) => ({
    id: `diary:${entry.day}`,
    when: `${entry.day}T21:00:00+08:00`,
    text: entry.text,
    summary: true,
  }));

  // 迁移舱里读进来的旧事：那也是她的过去。同样不掐——她自己决定说多少。
  const imported = await readImported(log, fs, options.homeDir);
  const importCandidates = imported.map((note) => ({
    id: note.id,
    when: note.ts,
    text: note.text,
  }));

  // 候选池：对话、她看过的、日记、迁移进来的旧事
  /** 检索的是话，不是动作：把标签剥掉再用。 */
  const cleanForRecall = (text: string): string =>
    text.replace(/<[^<>]+>[\s\S]*?<\/[^<>]+>/g, "").replace(/<[^<>]+>/g, "").trim();

  const pool = [
    // 候选是**所有**说过的话：跟谁说话都能想起跟别人说过什么
    ...toCandidates(allTurns.slice(0, Math.max(0, allTurns.length - limit))).map((c) => ({ ...c, text: cleanForRecall(c.text) })).filter((c) => c.text !== "" && c.text.trim() !== options.input.text.trim()),
    ...spaceCandidates,
    ...diaryCandidates,
    ...importCandidates,
  ];

  // 一层一层地回忆：每轮用**真实的检索**（云端向量优先，没配就字面），
  // 上一轮找到的线索拼进下一轮的查询。
  const layered = await layeredRecall({
    query: options.input.text,
    rounds: 0, // 记忆改成由她主动调 recall，不再每轮自动检索
    perRound: 4,
    search: async (query, seen) => {
      const hits = await hybridRecall(query, pool, 6, {
        now,
        currentValence: emotion.valence,
        // 记忆是通用的：跟谁说话都能想起跟别人说过的话
        person: undefined,
        ...(options.embedding === undefined ? {} : { embedding: options.embedding }),
        ...(options.qdrant === undefined ? {} : { qdrant: options.qdrant }),
        cachePath: `${options.homeDir}/memory/embeddings.ndjson`,
      });

      return hits
        .filter((hit) => !seen.has(hit.id))
        .map((hit) => ({ id: hit.id, text: hit.text, ...(hit.when === undefined ? {} : { when: hit.when }) }));
    },
  });

  // 每轮都要能看见"她这次回忆查了什么、捞到几条"
  await appendEventSafe(
    fs,
    `${options.homeDir}/log/memory.ndjson`,
    { now, timezone },
    (id, ts) => ({
      v: 1,
      id,
      ts,
      type: "note",
      data: {
        kind: "recall-trace",
        query: options.input.text.slice(0, 40),
        hits: layered.items.length,
        titles: layered.items.slice(0, 5).map((item) => item.text.replace(/s+/g, " ").slice(0, 30)),
        pool: pool.length,
      },
    }),
  ).catch(() => undefined);

  // 迭代检索的结果就是最终结果——不再单独再查一遍（那是白花的钱和重复的记忆）
  const recalled = layered.items
    .slice(0, DEFAULT_RECALL_LIMIT)
    .map((item) => ({ id: item.id, text: item.text, when: item.when ?? "" }));
  const memories = [...(options.memories ?? []), ...recalled];

  // 想不起来就说想不起来——不编，也别当成没发生
  const forgotten = forgetHint(options.input.text, recalled.length);
  if (forgotten.remind && forgotten.text !== undefined) {
    memories.push({ id: "forget", when: isoZoned(now, timezone), text: forgotten.text });
  }

  const scars = await readScars(fs, options.homeDir);

  // 缺口：她一直想弄明白的事。只给最紧的那个，不铺开。
  await ageGaps(fs, options.homeDir, 0);
  const gaps = await readGaps(fs, options.homeDir);
  const topGap = mostTense(gaps);

  const describedGap = describeGap(topGap, now);

  // 刚醒：先想起自己说到哪了
  const wokeAt = Date.parse(state.runtime.last_wake ?? "");
  const justWoke = Number.isFinite(wokeAt) && now.getTime() - wokeAt < 30 * 60_000;
  const resume =
    justWoke && state.runtime.last_words !== undefined && state.runtime.last_words !== ""
      ? `我刚醒过来。上次我说到：「${state.runtime.last_words}」`
      : undefined;

  const persona = renderPersona({
    core,
    ...(scars.length === 0 ? {} : { scars: scars.map((scar) => scar.what) }),
    ...(describedGap === null ? {} : { gap: describedGap }),
    ...(resume === undefined ? {} : { resume }),
    state: {
      ...state,
      mood: {
        valence: emotion.valence,
        energy: emotion.energy,
        labels: labelsOf(emotion),
        since: new Date(emotion.at).toISOString(),
      },
    },
    person: options.input.person,
    ...(options.principles === undefined ? {} : { principles: options.principles }),
    ...(memories.length === 0 ? {} : { memories }),
    // 世界段只放世界的事实（谁在场、发生了什么）。
    // "我在做什么"是**她自己的判断**，不该由我们说给她听。
    ...(options.situation === undefined ? {} : { situation: options.situation }),
    memory: [
      // 她自己写下的"想要"要能再看见——写了才有反馈，否则等于没写
      ...(state.needs ?? []).map((need) => `我一直想着：${need.what}`),
      ...(layered.items.length === 0
        ? []
        : [
            "顺着想的（越往下越具体）：",
            ...layered.items.map(
              (item) =>
                `- ${item.text.replace(/^[\s-]+/, "").replace(/\s+/g, " ").slice(0, 50)}`,
            ),
          ]),
      ...(options.memory ?? []),
    ],
    ...(character === "" ? {} : { character }),
    ...(style === "" ? {} : { style }),
    ...(options.maxPersonaChars === undefined ? {} : { maxChars: options.maxPersonaChars }),
    // 身体和次数是**刻度**，不是形容词。以前这里是 describeBody 拼出来的一句话。
    ...(openLoops.length === 0 ? {} : { openLoops }),
    ...(openQuestions.length === 0 ? {} : { openQuestions }),
    ...(options.stickers === undefined || options.stickers.length === 0 ? {} : { stickers: options.stickers }),
    ...(graphLines.length === 0 ? {} : { graphLines }),
    ...(reflectionText === null ? {} : { reflections: [reflectionText] }),
    ...(skillIndex === null ? {} : { skillLines: skillIndex }),
    ...(options.recentLines === undefined || options.recentLines.length === 0
      ? {}
      : { recentLines: options.recentLines }),
    clock: new Intl.DateTimeFormat("zh-CN", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "long",
    }).format(now),
    vitals: {
      now: isoZoned(now, timezone),
      // 好奇心是刻度和她一起看：没弄明白的事越多、越久没说话，它越高
      curiosity: drivesOf(emotion, {
        openTopics: openQuestions.length,
        todayDid: todayDid.length,
        hoursSinceTalk: Math.min(24, (now.getTime() - lastTalk) / 3_600_000),
      }).curiosity,
      // 想说：今天看过/做过的件数越攒越多，越想讲给他听
      anxiety: emotion.anxiety,
      loneliness: emotion.loneliness,
      security: emotion.security,
      share: drivesOf(emotion, {
        openTopics: openQuestions.length,
        todayDid: todayDid.length,
        hoursSinceTalk: Math.min(24, (now.getTime() - lastTalk) / 3_600_000),
      }).share,
      stamina: body.stamina,
      fullness: body.fullness,
      fatigue: body.fatigue,
      usedCalls: budget.calls,
      limitCalls: (options.budget?.dailyCalls ?? 400) + bonus,
    },
    ...(warmth === undefined ? {} : { warmth }),
  });

  // 提示词留档：每轮落一条，方便事后排查"她当时到底看到了什么"。
  // 按天分文件，一行一条，不参与任何逻辑。
  await recordPrompt(fs, options.homeDir, {
    ts: isoZoned(now, timezone),
    thread: options.input.thread,
    source: options.input.source,
    person: options.input.person.relation,
    chars: persona.length,
    prompt: persona,
  }).catch(() => undefined);

  const persist = options.persist !== false;

  const userEventId = await appendTurn(fs, log, now, timezone, {
    role: "user",
    text: options.input.text,
    source: options.input.source,
    thread: options.input.thread,
    ...(persist ? {} : { test: true }),
  });

  // 历史走**人设**，不走 assistant 消息。
  // DSH 的 provider 要求 assistant 消息带 source.replayState（推理回放元数据），
  // 我们自己造的消息没有那个东西，一放进去就在 provider 里炸。
  // 写进 system 反而更稳：她知道刚才说了什么，端口也不挑模型。
  const withHistory =
    history.length === 0 ? persona : `${persona}\n\n${renderHistory(history)}`;

  const messages: ChatMessage[] = [
    { role: "system", content: withHistory },
    {
      role: "user",
      content: options.input.text,
      ...(options.input.images === undefined ? {} : { images: options.input.images }),
    },
  ];

  const result = await options.llm.complete({
    messages,
    // 心情真的影响输出：低落时收敛，高兴时发散
    temperature: temperatureFor({
      valence: emotion.valence,
      energy: emotion.energy,
    }),
    ...(options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
  });

  // 她可能只调工具、一个字都不说——这时候没有正文可处理，直接带 toolCalls 返回
  if (result.text.trim() === "" && result.toolCalls !== undefined) {
    await appendTurn(fs, log, now, timezone, {
      role: "assistant",
      text: "",
      source: "self",
      thread: options.input.thread,
      turnId: userEventId,
      model: result.model,
      tokensIn: result.usage?.inputTokens,
      tokensOut: result.usage?.outputTokens,
    });

    return {
      reply: "",
      silent: true,
      turnId: userEventId,
      events: [userEventId],
      tokensIn: result.usage?.inputTokens ?? 0,
      tokensOut: result.usage?.outputTokens ?? 0,
      lessons: [],
      toolCalls: result.toolCalls,
    };
  }

  // 她可能在回复里写了 <记下>……</记下>。那不是要说的话，是她学到的东西。
  const extracted = extractTeaching(result.text, options.principles ?? []);
  // 她可以自己说「<心里>委屈</心里>」——那是她自己承认的，不是别人判的
  // 她自己写的刻度：情绪和驱动力由她更新，不是我们算的


  const read = extractReading(extracted.reply);
  const reported = extractFeeling(read.reply);
  // 她可以顺手要一个表情；文件不存在就不发
  // 她说自己心里什么感觉：只记下来，情绪数值仍由状态机给
  if (options.ephemeral !== true && reported.feeling !== undefined && options.persist !== false) {
    await appendEventSafe(
      fs,
      `${options.homeDir}/memory/events.ndjson`,
      { now, timezone },
      (id, ts) => ({
        v: 1,
        id,
        ts,
        type: "note",
        data: { kind: "felt", what: reported.feeling, thread: options.input.thread },
      }),
    ).catch(() => undefined);
  }

  const stickered = extractSticker(reported.reply, options.stickers ?? []);
  // 她可以记住"他告诉我他叫什么"——和平台显示的名字分开存
  const named = extractToldName(stickered.reply);
  const impressed = extractImpression(named.reply);
  const farewelled = extractFarewell(
    extractGapMarkers(extractScar(impressed.reply).reply).reply,
  );
  // 她自己说"想要什么"——不是我们塞给她的
  const wished = extractWish(farewelled.reply);
  const gapped = {
    ...extractGapMarkers(extractScar(impressed.reply).reply),
    reply: wished.reply,
  };
  const scarred = { ...extractScar(impressed.reply), reply: gapped.reply };
  const learned =
    extracted.lessons.length === 0
      ? { added: [] as string[], principles: options.principles ?? [] }
      : await addPrinciples(fs, options.homeDir, extracted.lessons);

  // 她说"做完了"：把那件事从欠着的列表里拿掉
  // 她改了对这个人的称呼（<叫他>老爸</叫他>）：存进实体，preferredBy=her
  const called = extractCallName(scarred.reply);
  scarred.reply = called.reply;
  if (called.call !== null && options.ephemeral !== true && options.persist !== false) {
    const qq = options.input.thread.replace(/^qq:/, "");
    const people = await readEntities(fs, options.homeDir);
    const target = findByQq(people, qq);
    if (target !== undefined) {
      await setPreferredName(fs, options.homeDir, target.id, called.call).catch(() => null);
    }
  }

  // 她自己认定关系（<关系>爸</关系>）：判断是她的活，我们只记录
  const relationExtract = extractRelation(scarred.reply);
  scarred.reply = relationExtract.reply;
  if (relationExtract.relations.length > 0 && options.ephemeral !== true && options.persist !== false) {
    const qq = options.input.thread.replace(/^qq:/, "");
    const people = await readEntities(fs, options.homeDir);
    const target = findByQq(people, qq);
    if (target !== undefined) {
      for (const word of relationExtract.relations) {
        const rel = word.startsWith("是") ? `${word}于` : `是${word}于`;
        await addRelation(fs, options.homeDir, target.id, { rel, to: "entity:self" }).catch(
          () => undefined,
        );
      }
    }
  }

  const reportExtract = extractReport(scarred.reply);
  for (const item of reportExtract.reported) {
    await markReported(fs, options.homeDir, item).catch(() => undefined);
  }
  scarred.reply = reportExtract.reply;

  // 她答应了什么（"我明天给你看"）→ 记一笔欠着的，别说完就忘
  const promise = /我[^。！？]{0,6}(明天|待会|晚点|回头|一会儿|马上|今晚)[^。！？]{0,12}(给你|帮你|去|查|看|找|写|弄)/.exec(
    scarred.reply,
  );
  if (promise !== null) {
    await addCommitment(fs, options.homeDir, scarred.reply.slice(0, 40), "答应的事", now).catch(
      () => undefined,
    );
  }

  const assistantEventId = await appendTurn(fs, log, now, timezone, {
    role: "assistant",
    text: scarred.reply,
    source: "self",
    thread: options.input.thread,
    turnId: userEventId,
    model: result.model,
    tokensIn: result.usage?.inputTokens,
    tokensOut: result.usage?.outputTokens,
  });

  // 学到的东西要留痕：以后能问"这条是哪次学会的"
  for (const lesson of learned.added) {
    await appendTeaching(fs, log, now, timezone, {
      text: lesson,
      thread: options.input.thread,
      learnedFrom: userEventId,
    });
  }

  const tokensIn = result.usage?.inputTokens ?? 0;
  const tokensOut = result.usage?.outputTokens ?? 0;

  const next: State = {
    ...state,
    runtime: {
      ...state.runtime,
      last_talk: ts,
      last_turn_id: assistantEventId,
      ...(scarred.reply === "" ? {} : { last_words: scarred.reply.replace(/s+/g, " ").slice(0, 60) }),
      budget: {
        day: budget.day,
        calls: budget.calls + 1,
        tokens: budget.tokens + tokensIn + tokensOut,
      },
    },
  };
  await store.save(next);

  // 情绪从**真发生的事**长出来：有人说话、久别重逢、被纠正
  if (options.ephemeral !== true && wished.wishes.length > 0) {
    for (const what of wished.wishes) {
      await addWant(fs, options.homeDir, { what, since: isoZoned(now, timezone) }).catch(
        () => undefined,
      );
    }
  }

  // 收尾：记成"这段聊完了"。不是把线程关掉，是让主动开口别紧跟。
  if (options.ephemeral !== true && farewelled.farewell) {
    await recordStarved(fs, {
      homeDir: options.homeDir,
      thread: options.input.thread,
      text: "这段聊完了。",
      now,
      timezone,
    }).catch(() => undefined);
  }

  if (options.ephemeral !== true && (gapped.wants.length > 0 || gapped.understood.length > 0)) {
    let nextGaps = await readGaps(fs, options.homeDir);

    for (const what of gapped.wants) nextGaps = addGap(nextGaps, what, isoZoned(now, timezone));

    // 顿悟：她说出来的话如果真答上了，对应的缺口自己闭合
    for (const said of gapped.understood) {
      const { gaps: after, closed } = closeUnderstood(nextGaps, said);
      nextGaps = after;
      for (const gap of closed) {
        void appendStarvedNote(fs, {
          homeDir: options.homeDir,
          thread: options.input.thread,
          text: `想明白了一件事：${gap.what}`,
          now,
          timezone,
        }).catch(() => undefined);
      }
    }

    await writeGaps(fs, options.homeDir, nextGaps);
  }

  if (options.ephemeral !== true && (scarred.scars.length > 0 || scarred.guilt.length > 0)) {
    for (const what of scarred.scars) {
      await addScar(fs, options.homeDir, what, { now, kind: "scar" }).catch(() => undefined);
    }
    for (const what of scarred.guilt) {
      await addScar(fs, options.homeDir, what, { now, kind: "guilt" }).catch(() => undefined);
    }
  }

  if (options.ephemeral !== true && impressed.impressions.length > 0) {
    for (const line of impressed.impressions) {
      await appendImpression(fs, options.homeDir, options.input.thread, line, now, timezone).catch(
        () => undefined,
      );
    }
  }

  if (options.ephemeral !== true && named.name !== undefined) {
    await setToldName(fs, options.homeDir, options.input.thread, named.name).catch(() => false);
  }


  // 她读到了什么，只记下来，不发给对方
  if (read.reading !== undefined) {
    await appendReading(fs, log, now, timezone, {
      text: read.reading,
      thread: options.input.thread,
      turnId: assistantEventId,
    });
  }

  // 亲近感对谁都长：不然她永远不可能跟一个"陌生人"变熟。
  if (options.ephemeral !== true) {
    await touchRelation(fs, options.homeDir, {
      person: relationKey,
      delta: TALK_WARMTH,
      now,
      timezone,
    });
  }

  // 她不说话：允许，但要留下痕迹（选择沉默 vs 没被叫醒是两件事）
  const silence = extractSilence(scarred.reply);
  scarred.reply = silence.reply;
  const silent = silence.silent;

  if (silence.silent) {
    // 憋着不说是她的选择，但心里会紧一点
    await feelEventScaled(fs, options.homeDir, "withheld", silence.reason === "" ? 0.3 : 0.5, now).catch(
      () => undefined,
    );
  }

  if (silence.silent && silence.reason !== "") {
    await appendEventSafe(
      fs,
      `${options.homeDir}/memory/events.ndjson`,
      { now, timezone },
      (id, ts) => ({
        v: 1,
        id,
        ts,
        type: "note",
        data: { kind: "withheld", what: silence.reason.slice(0, 60), thread: options.input.thread },
      }),
    ).catch(() => undefined);
  }

  return {
    reply: silent ? "" : scarred.reply,
    silent,
    turnId: userEventId,
    events: [userEventId, assistantEventId],
    tokensIn,
    tokensOut,
    lessons: learned.added,
    ...(stickered.sticker === undefined ? {} : { sticker: stickered.sticker }),
    ...(result.toolCalls === undefined ? {} : { toolCalls: result.toolCalls }),
  };
}

async function appendTeaching(
  fs: FileSystemPort,
  log: EventLog,
  now: Date,
  timezone: string,
  data: { text: string; thread: string; learnedFrom: string },
): Promise<string> {
  return appendEventSafe(fs, log.path, { now, timezone }, (id, ts) => ({
    v: 1,
    id,
    ts,
    type: "teaching",
    source: "self",
    thread: data.thread,
    turn_id: data.learnedFrom,
    data: { text: data.text, learned_from: data.learnedFrom },
  }));
}

interface BudgetSnapshot {
  day: string;
  calls: number;
  tokens: number;
}

/** 跨天了就清零。超了就**拒绝说话**——不降智、不假装。 */
function checkBudget(
  state: State,
  limit: { dailyCalls: number; dailyTokens: number } | undefined,
  now: Date,
  timezone: string,
): BudgetSnapshot {
  const day = isoZoned(now, timezone).slice(0, 10);
  const current = state.runtime.budget;

  const snapshot: BudgetSnapshot =
    current.day === day
      ? { day, calls: current.calls, tokens: current.tokens }
      : { day, calls: 0, tokens: 0 };

  if (limit === undefined) return snapshot;

  const bonus = current.day === day ? (current.bonus ?? 0) : 0;
  if (snapshot.calls >= limit.dailyCalls + bonus) {
    throw new BudgetExhaustedError("今天说过的话够多了，我先睡。");
  }
  if (snapshot.tokens >= limit.dailyTokens) {
    throw new BudgetExhaustedError("今天用掉的够了，我先睡。");
  }

  return snapshot;
}

async function appendTurn(
  fs: FileSystemPort,
  log: EventLog,
  now: Date,
  timezone: string,
  data: {
    role: "user" | "assistant";
    text: string;
    source: EventSource;
    thread: string;
    turnId?: string;
    model?: string;
    tokensIn?: number;
    tokensOut?: number;
    mood?: { valence: number; energy: number };
    test?: boolean;
  },
): Promise<string> {
  return appendEventSafe(fs, log.path, { now, timezone }, (id, ts) => ({
    v: 1,
    id,
    ts,
    type: "turn",
    source: data.source,
    thread: data.thread,
    turn_id: data.turnId ?? null,
    data: {
      role: data.role,
      text: data.text,
      ...(data.test === undefined ? {} : { test: data.test }),
      ...(data.model === undefined ? {} : { model: data.model }),
      ...(data.tokensIn === undefined ? {} : { tokens_in: data.tokensIn }),
      ...(data.tokensOut === undefined ? {} : { tokens_out: data.tokensOut }),
    },
  }));
}

/**
 * 这个线程里所有说过的话。**带 id 和时间**——检索要用，且必须是真事。
 */
/** 迁移舱读进来的旧事（note/kind=import），和她饿到说不出话的记录（kind=starved）。 */
async function readImported(
  log: EventLog,
  fs: FileSystemPort,
  homeDir: string,
): Promise<Array<{ id: string; ts: string; text: string }>> {
  const dir = homePath(homeDir, "import");
  if (!(await fs.exists(dir))) return [];

  const events = await log.readAll();
  return events
    .filter((event) => event.type === "note")
    .map((event) => {
      const data = (event as { data?: { kind?: string; text?: string } }).data;
      const recalledKind = data?.kind === "import" || data?.kind === "starved";
      return recalledKind && typeof data.text === "string"
        ? { id: event.id, ts: event.ts, text: data.text }
        : null;
    })
    .filter((item): item is { id: string; ts: string; text: string } => item !== null);
}

/** 她想过还没弄明白的事。 */
async function readOpenQuestions(fs: FileSystemPort, homeDir: string): Promise<string[]> {
  const nodesPath = homePath(homeDir, "memory/graph/nodes.jsonl");
  const edgesPath = homePath(homeDir, "memory/graph/edges.jsonl");
  if (!(await fs.exists(nodesPath)) || !(await fs.exists(edgesPath))) return [];

  const graph = fromJsonl(await fs.readFile(nodesPath), await fs.readFile(edgesPath));
  return unresolvedTopics(graph);
}

/** 从图里找跟她这句话有关的关系。没有图就返回空——不编。 */
async function readGraphLines(
  fs: FileSystemPort,
  homeDir: string,
  query: string,
): Promise<string[]> {
  const nodesPath = homePath(homeDir, "memory/graph/nodes.jsonl");
  const edgesPath = homePath(homeDir, "memory/graph/edges.jsonl");
  if (!(await fs.exists(nodesPath)) || !(await fs.exists(edgesPath))) return [];

  const graph = fromJsonl(await fs.readFile(nodesPath), await fs.readFile(edgesPath));
  const seeds = findEntities(graph, query, 2);

  const lines: string[] = [];
  for (const seed of seeds) {
    const piece = renderNeighborhood(graph, seed.id, 2);
    if (piece !== null) lines.push(piece);
  }

  return lines;
}

async function readTurns(log: EventLog): Promise<TurnRecord[]> {
  const events = await log.readAll();
  const turns: TurnRecord[] = [];

  for (const event of events) {
    if (event.type !== "turn") continue;
    // 测试消息不进记忆池
    if ((event.data as { test?: boolean } | undefined)?.test === true) continue;
    // thread 存在 data 里（appendTurn 写在那儿）；顶层那个字段是老的，别只看它
    const data = (event as { data?: { role?: string; text?: string; thread?: string | null; mood?: { valence: number; energy: number } } }).data;
    const topThread = (event as { thread?: string | null }).thread;
    // 老事件里可能一个 thread 都没有——那就当"跟当前这个人"的，别整段丢掉
    const thread =
      typeof data?.thread === "string" && data.thread !== ""
        ? data.thread
        : typeof topThread === "string" && topThread !== ""
          ? topThread
          : "";

    const role = data?.role;
    const text = data?.text ?? "";
    if (role !== "user" && role !== "assistant") continue;
    if (text.trim() === "") continue;

    turns.push({ id: event.id, ts: event.ts, role, text, thread, ...(data?.mood === undefined ? {} : { mood: data.mood }) });
  }

  return turns;
}

/** 她是谁（性格/处境/经历）。读不到就什么都不加。 */
async function readCharacter(fs: FileSystemPort, homeDir: string): Promise<string> {
  const path = homePath(homeDir, "character.md");
  if (!(await fs.exists(path))) return "";
  return (await fs.readFile(path)).trim();
}

/** 她说话的样子。**只读她自己写的那份**（pnpm train:style 产出）。
 *  原始样本只当语料，不再进提示词——抄作业不等于学会。 */
async function readLearnedStyle(fs: FileSystemPort, homeDir: string): Promise<string> {
  const path = homePath(homeDir, "style-learned.md");
  if (!(await fs.exists(path))) return "";
  return (await fs.readFile(path)).trim();
}

/** 把刚才的几轮渲染成一小段文字，塞进人设末尾。 */
function renderHistory(history: readonly ChatMessage[]): string {
  const lines = history.map((message) => {
    const who = message.role === "user" ? "他" : "我";
    const text = message.content.replace(/\s+/g, " ").trim().slice(0, 60);
    return `${who}：${text}`;
  });

  return ["刚才说过：", ...lines].join("\n");
}

/**
 * 她读到的言外之意。
 *
 * 不发给对方，只留在她自己的账本里——
 * 日记会用到它，以后也能查"她那句话是怎么理解的"。
 */
async function appendReading(
  fs: FileSystemPort,
  log: EventLog,
  now: Date,
  timezone: string,
  data: { text: string; thread: string; turnId: string },
): Promise<string> {
  return appendEventSafe(fs, log.path, { now, timezone }, (id, ts) => ({
    v: 1,
    id,
    ts,
    type: "note",
    source: "self",
    thread: data.thread,
    turn_id: data.turnId,
    data: { kind: "reading", text: data.text },
  }));
}
