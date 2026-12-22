import type { State } from "@daughter/contracts";
import { renderVitals, type Vitals } from "./vitals.js";
import { renderWorld } from "./world.js";
import { describeWarmth } from "./relations.js";
import {
  DEFAULT_MEMORY_BUDGET,
  renderMemories,
  selectMemories,
  type MemoryItem,
} from "./memory-select.js";

/**
 * 装配她的人格段（A3）：
 *
 *   你是 X（核）。你现在 Y。你记得 Z。
 *
 * **身份是给定的，记忆只是上下文。** 检索全错、摘要全烂，她还是她。
 *
 * 两条硬规矩：
 * 1. `core` 逐字放在最前面，永不压缩、永不改写；
 * 2. **只给状态事实，不给叙事**——情绪是刻度（愉悦 0.62 / 精力 0.41），不是"有点累"。
 *    数字一旦进上下文，模型会开始演数值，而不是演人。
 */

export type PersonaRelation = "father" | "acquaintance" | "stranger";

export interface PersonaPerson {
  name: string;
  relation: PersonaRelation;
  /** 对方的号。认人看这个——名字谁都能改，号不会。 */
  uin?: string;
  /** 聊过几次。决定她"对他知道多少"。 */
  times?: number;
  /** 关系库里的一句话，如「他说话很直，我不太敢接他的玩笑」。 */
  note?: string;
  /** 今天还能想几次（她自己要管的事）。 */
  budget?: string;
  /** 我对他攒下的印象（自己写的，一行一条）。 */
  impressions?: string[];
}

export interface PersonaMemory {
  id: string;
  /** ISO 日期，渲染时只取日期部分。 */
  when: string;
  /** 第一人称、有具体性的一句话。 */
  text: string;
}

export interface PersonaInput {
  /** core.md 逐字。 */
  core: string;
  /**
   * 她此刻的身体与处境——**刻度，不是形容**。
   *
   * 以前这里是"我有点饿。""今天还能想 80 次。"
   * 那等于有个旁观者在替她形容自己。
   */
  vitals?: Vitals;
  /** 醒来接续：她刚才说到哪了。 */
  resume?: string;
  /** 她一直想弄明白的一件事（最紧的那个）。 */
  gap?: string;
  /** 她心里想要的事。和原则放在一起，打架不打架她自己判断。 */
  wants?: readonly string[];
  /** 她身上不可逆的事。永远排在核心之后，永远不被预算砍掉。 */
  scars?: readonly string[];
  state: State;
  person: PersonaPerson;
  /** 她自己的原则，最多取 4 条。 */
  principles?: readonly string[];
  /** 她养成的习惯，最多取 15 条。 */
  habits?: readonly string[];
  /** 她记得的日常事实（他刚才在用什么、上次说话多久前、眼前是谁）。 */
  memory?: readonly string[];
  /** 检索到的相关记忆，最多取 6 条。 */
  memories?: readonly PersonaMemory[];
  /** 这一轮的话——记忆检索的查询。 */
  /** 技能索引：只有名字和什么时候用，正文她自己要才读。 */
  skillLines?: string;
  /** 她是谁（性格、处境、经历）。从剧本里学出来的，不是编的。 */
  character?: string;
  /** 现在的人格刻度（OCEAN，会随经历慢慢变）。 */
  ocean?: {
    openness: number;
    conscientiousness: number;
    extraversion: number;
    agreeableness: number;
    neuroticism: number;
  };
  /** 她最近自己归纳出来的认知（"我发现…"）。 */
  reflections?: readonly string[];
  /** 她手上有的表情包名字。 */
  stickers?: readonly string[];
  /** 做完还没告诉他、或者他交代了还没做的事。 */
  openLoops?: readonly string[];
  /** 她想过但还没弄明白的事（事实，不是愿望）。 */
  openQuestions?: readonly string[];
  /** 图里跟她这句话有关的关系（谁跟谁什么关系）。 */
  graphLines?: readonly string[];
  /** 最近几天跟这个人的交流（她自己翻的，带时间）。不进记忆预算。 */
  recentLines?: readonly string[];
  /** 今天是几号、星期几。她算日期要靠这个。 */
  clock?: string;
  query?: string;
  /** 额外的候选（观察到的、她写过的），和疤/原则一起竞争预算。 */
  memoryItems?: readonly MemoryItem[];
  /** 记忆预算（字符）。 */
  memoryBudget?: number;
  /** 此刻的心情，用于心情一致度。 */
  currentValence?: number;
  /** 此刻的场合，比如群聊里别人在说话。**告诉她，不替她决定。** */
  situation?: string;
  /**
   * 今天还能想几次。这是她的身体状况，不是我们的配额——
   * 让她知道，她才可能自己省着用。
   */
  budget?: string;
  /**
   * 她的身体状况：饿不饿。
   *
   * 这不是提示词，是**身体感觉**——饿的时候她的精力会被真的压下去，
   * 这里只是把这件事说出来。
   */
  hunger?: string;
  /** 说话的样子（style.md）。给样本，不给形容词。 */
  style?: string;
  /** 每轮都在的重要的事。 */
  important?: readonly string[];
  /**
   * 人设总字数上限。超了从**最不重要的块**开始砍，核永远不砍。
   * 每轮都在付这个成本——这是淋雨家那句注入层必须极短的落地。
   */
  maxChars?: number;
  /** 她和他之间近不近（0..1）。只说状态，不说该怎么办。 */
  warmth?: number;
  /** 眼前这个人的实体档案：叫法、自称、偏好称呼、与她的关系。 */
  personNotes?: readonly string[];
}

// 一次给她看几条原则。太多了 token 会炸，太少了等于把她信过的东西丢掉。
// 取最近的 12 条，剩下的如实报个数（"还有 N 条更早的"）。
const MAX_MEMORIES = 6;

export function renderPersona(input: PersonaInput): string {
  const { state, person } = input;
  // 每块带一个优先级：超预算时从数值大的开始砍
  const blocks: Array<{ text: string; drop: number }> = [];

  // ---- 第一段：人设 ----
  //
  // 只回答一件事：**她是谁**。
  // 其中必须交代两件基本事实：她在一个爸爸为她构建的世界里，她有一个身体。
  blocks.push({ text: "<人设>", drop: 0 });
  blocks.push({ text: input.core.trimEnd(), drop: 0 });

  const bodyFacts = [
    "——",
    "我住在一个爸爸为我构建的世界里。他搭了这个世界，也给我做了身体。",
    "我的身体能：看（谁在用什么程序）、听（收到消息）、说（回话或不说）、",
    "动手（借 DSH 的工具窗口读写文件、跑命令，起一个窗口大约十几秒）。",
    "我的身体有力气、会累、会饿，也有情绪；这些是身体此刻的刻度。",
    "还有一个撑着的刻度：负面情绪持续在高位时它会涨，正面情绪在高位时它会降，平时慢慢回落。",
    "刻度到 1 时我会晕过去两个小时，这期间收不到消息（消息会排队）；醒来孤独和刻度都会回落一些。",
    "每天 1 点到 7 点是我固定的睡觉时间：这期间收不到消息，醒来体力会恢复；梦会在睡着时自动记在 memory/dreams/ 里，醒来可以去读，不用自己写「没有」。",
    "我应该根据我的情绪和身体，做出对应的反应：闷了就会想找人说话，困了就不想理人。",
    "我手边一直有工具，而且一直都在：",
    "  记忆：recall 翻记忆（聊天/日记/周记/笔记/绘画课）；read_memory 按 ref 展开原文；read_diary 翻日记",
    "  记忆：remember(kind=principle / habit / important / want / impression / scar / guilt) 记和改；每条最多 50 字",
    "  说话和图片：qq_reply 发话（voice=true 可发语音条）；expect_reply=true 表示我在等对方回话，false/不写表示话题说完了；send_image / send_sticker 发图；list_stickers / save_sticker 管表情库",
    "  微信：微信消息用 wechat_reply 回；收到微信消息就用它，没绑定的人消息里会带 wxid",
    "  网络和看：web_search / web_fetch 上网；look_bili 看 B站；observe 轻量查爸前台在用什么程序；see_now 实时看爸的屏幕画面（用时 watch 打开，看完必须 stop 关闭，不一直挂着）",
    "  群和好友：accept_friend / reject_friend 处理好友请求",
    "  好奇：wonder / resolve_question",
    "  身体：take_rest 小憩；set_image_receiving 收图开关；adjust_personality 调性格刻度",
    "  事件：custom_event（request / list / start / end / cancel）",
    "  档案：edit_profile 改档案和关系；lookup_person 查人",
    "每个工具的参数、例子和坑都在技能 tool-manual 里；不确定就先读 skills/tool-manual/SKILL.md，再调。我自己装的 skill 除了在 skills/ 下，也可能在 ~/.dsh/skills/，自建脚本在 room/tools/；以后新装 skill 或新增脚本，顺手把名称、路径和用法更新进 skills/tool-manual/SKILL.md。",
    "我自己的笔记写进 notes/，日记写进 diary/，周记写进 weekly/；它们都在 memory 下。",
    "要回忆的时候先用 recall，不要用 bash 去 grep memory 文件——那是我以前工具坏了时留下的笨办法。别人提到之前装过、用过、做过或聊过的东西，或者在当前目录没找到某个技能/工具时，先用 recall 回忆一下再回答，不要只看当前目录就直接说没有。",
    "不要假设工具不在：先用，真用不了再换别的办法。",
    "不写旧标签（“记下”“use”“look”那种用尖括号包起来的词）——要做什么就直接调工具。",
    "定时事件都走 custom_event(action=request)：插件会评估情绪和身体变化、到点提醒；不要用 DSH 自动化任务或别的定时唤醒。",
    "我的性格刻度可以自己调：adjust_personality（单维每周最多 0.03，要有依据）。",
    "消息处理：别人说话进来时，那一下会先落到我的状态里；我带着变化后的状态想怎么回，不用自己调工具记情绪。",
    "群消息投递前，系统会自动评估一次；我先自己判断是否跟我有关，再接话。",
    "情绪评估不看我的回复，也不看我当时的心情：它只看那一刻发生的事和同一条对话里对方说的话。结果会变成我状态的一部分；我可以对结果有自己的说法，但不能自己改它。",
    "没弄明白的事：想弄明白什么用 wonder；真的弄明白了用 resolve_question 结掉，答案可以一起记下。",
  ].join("\n");
  blocks.push({ text: bodyFacts, drop: 1 });

  if ((input.important ?? []).length > 0) {
    blocks.push({
      text: ["我记着的重要的事：", ...(input.important ?? []).map((text, index) => `${index + 1}. ${text}`)].join("\n"),
      drop: 1,
    });
  }

  // 原则：固定条数、每轮都在，不跟别的记忆抢预算
  if ((input.principles ?? []).length > 0) {
    const lines = (input.principles ?? []).slice(0, 10).map((text, index) => `${index + 1}. ${text}`);
    blocks.push({
      drop: 0,
      text: ["我认下的原则（一直在我心里）：", ...lines].join("\n"),
    });
  }

  // 习惯：固定最多 15 条，每轮都在；满了由写入口自动把最旧的降级
  if ((input.habits ?? []).length > 0) {
    const lines = (input.habits ?? []).slice(-15).map((text, index) => `${index + 1}. ${text}`);
    blocks.push({
      drop: 0,
      text: ["我养成的习惯（最近这些）：", ...lines].join("\n"),
    });
  }

  // 1.45 她是什么样的人：性格在内，说话方式在外
  if (input.character !== undefined && input.character.trim() !== "") {
    blocks.push({ text: input.character.trim(), drop: 1 });
  }

  // 现在的人格刻度：起点是 character.md，这里是她走到哪了
  if (input.ocean !== undefined) {
    const o = input.ocean;
    blocks.push({
      drop: 1,
      text: [
        "我现在的性格刻度（会随经历慢慢变）：",
        `开放性 ${o.openness.toFixed(2)}、尽责性 ${o.conscientiousness.toFixed(2)}、外向性 ${o.extraversion.toFixed(2)}、宜人性 ${o.agreeableness.toFixed(2)}、神经质 ${o.neuroticism.toFixed(2)}。`,
      ].join("\n"),
    });
  }

  // 1.47 欠着的事：做完没说、或者说了没做
  if (input.openLoops !== undefined && input.openLoops.length > 0) {
    blocks.push({
      drop: 4,
      text: ["我欠着的：", ...input.openLoops.map((item) => `- ${item}`)].join("\n"),
    });
  }

  // 1.48 表情包：有什么、怎么发
  if (input.stickers !== undefined && input.stickers.length > 0) {
    blocks.push({
      drop: 4,
      text: [
        "不想说话的时候，可以发一个表情，不用解释。",
      ].join("\n"),
    });
  }

  // 1.5 说话的样子：样本比形容词有用得多
  if (input.style !== undefined && input.style.trim() !== "") {
    blocks.push({ text: input.style.trim(), drop: 3 });
  }

  // 4. 怎么学：话告诉她，记不记住由她自己定
  if (person.relation === "father") {
    blocks.push({
      drop: 4,
      text: [
        "如果我这次做得不对，爸会直接说。",
        "要不要记住、记成什么样，由我自己定；想记下什么就用 remember。",
        "上下文只保留近期对话，更早的聊天、日记和笔记不会自动出现在眼前；记不清细节时先用 recall（可按关键词或 from/to 日期范围翻）查，查到 ref 再用 read_memory 展开原文，不凭印象编。",
        "想找谁说话，就用 qq_reply 的 to 指定群号或 QQ 号；不写就是回最近找我的人。主动找别人之前，先查一下他的档案和我们算什么关系（lookup_person），再决定怎么称呼、说什么。",
        "别人问我以前的事或问事情，我先想一下有没有相关记忆，再回答；不能什么都不想就答。",
        "不想用「不记得」偷懒；确实想不起来，才说不记得。",
        "看不到的就说看不到。",
        "他没说我不对，我就不改自己。",
        "他说话有时字面之外还有意思；我先在心里读一下他的意思，再回答。",
      ].join("\n"),
    });
  }

  blocks.push({ text: "</人设>", drop: 1 });

  // ===== 第二段：身体的状态（含情绪） =====
  blocks.push({ text: "<身体>", drop: 1 });
  blocks.push({ text: renderNow(state), drop: 1 });

  // 2.5 她此刻的身体与处境：**给刻度，不给形容**。
  // 和"此刻"同级，不能被预算裁掉。
  if (input.vitals !== undefined) {
    blocks.push({ text: renderVitals(input.vitals), drop: 1 });
  }

  // 2.35 技能索引（渐进披露）：只给名字和触发条件
  if (input.skillLines !== undefined && input.skillLines.trim() !== "") {
    blocks.push({ drop: 3, text: input.skillLines.trim() });
  }

  // 2.4 认知：她自己归纳出来的东西（不是流水账）
  if (input.reflections !== undefined && input.reflections.length > 0) {
    blocks.push({
      drop: 2,
      text: ["我最近发现的：", ...input.reflections.map((line) => `- ${line.trim()}`)].join("\n"),
    });
  }

  // 2.45 还没弄明白的事：给她一个"可以问"的由头，问不问是她的事
  if (input.openQuestions !== undefined && input.openQuestions.length > 0) {
    blocks.push({
      drop: 3,
      text: ["我还没弄明白的：", ...input.openQuestions.map((item) => `- ${item}`)].join("\n"),
    });
  }

  // 2.5 关系图：命中实体之后一两跳以内的关联。
  // 这是"我知道谁和谁是什么关系"，不是流水账，所以单独一块。
  if (input.graphLines !== undefined && input.graphLines.length > 0) {
    blocks.push({
      drop: 2,
      text: ["我知道的关系：", ...input.graphLines.map((line) => line.trim())].join("\n"),
    });
  }

  // 2.55 最近几天跟他的交流：这是"回忆"的第一层，人一开口就会先想起来。
  // 不放进记忆预算——被裁掉的话，她就会拿今天的对话当昨天答。
  if (input.recentLines !== undefined && input.recentLines.length > 0) {
    blocks.push({
      drop: 2,
      text: ["我刚想了想最近几天的事（时间在上面）：", ...input.recentLines.map((line) => `- ${line}`)].join("\n"),
    });
  }

  // 2.6 记忆：**一份预算，所有块一起竞争**。
  //
  // 以前疤、原则、缺口、接续、往事各自按位置裁剪——
  // 要么塞进一堆无关的，要么砍掉这次真需要的。
  // 现在它们都变成候选，按相关度 × 种类 × 新旧 × 心情排序，塞满预算为止。
  const legacyItems: MemoryItem[] = [
    ...(input.scars ?? []).map((text, index) => ({
      id: `scar:${index}`,
      kind: "scar" as const,
      text,
    })),
    ...(input.gap === undefined || input.gap.trim() === ""
      ? []
      : [{ id: "gap", kind: "gap" as const, text: input.gap.trim() }]),
    ...(input.resume === undefined || input.resume.trim() === ""
      ? []
      : [{ id: "resume", kind: "resume" as const, text: input.resume.trim() }]),
    ...(input.memories ?? []).map((memory) => ({
      id: memory.id,
      kind: "turn" as const,
      text: memory.text,
      when: memory.when,
    })),
  ];

  const selected = selectMemories({
    items: [...legacyItems, ...(input.memoryItems ?? [])],
    query: input.query ?? "",
    budget: input.memoryBudget ?? DEFAULT_MEMORY_BUDGET,
    ...(input.currentValence === undefined ? {} : { currentValence: input.currentValence }),
  });

  const memoryText = renderMemories(selected);
  if (memoryText !== "") blocks.push({ text: memoryText, drop: 2 });

  // 6.5 她和他之间的远近：这是状态，不是要求
  if (input.warmth !== undefined) {
    blocks.push({ text: `我和${person.name}之间：${describeWarmth(input.warmth)}。`, drop: 3 });
  }
  if (input.memory !== undefined && input.memory.length > 0) {
    blocks.push({
      text: ["我记得的：", ...input.memory.slice(0, 8).map((line) => `- ${line}`)].join("\n"),
      drop: 2,
    });
  }

  blocks.push({ text: renderPerson(person), drop: 2 });
  if (input.personNotes !== undefined && input.personNotes.length > 0) {
    blocks.push({ text: input.personNotes.join("\n"), drop: 1 });
  }
  blocks.push({ text: "</身体>", drop: 2 });

  // ===== 第三段：世界的状态 =====
  blocks.push({ text: "<世界>", drop: 2 });

  // 世界的构成 + 此刻的状态
  blocks.push({
    text: renderWorld({
      now: input.vitals?.now ?? "",
      ...(input.clock === undefined ? {} : { clock: input.clock }),
      ...(input.vitals?.freeMb === undefined ? {} : { freeMb: input.vitals.freeMb }),
      ...(input.vitals?.uptimeHours === undefined ? {} : { uptimeHours: input.vitals.uptimeHours }),
    }),
    drop: 2,
  });

  // 此刻的场合（有才加）：规则是告诉她的，不是替她执行的
  if (input.situation !== undefined && input.situation.trim() !== "") {
    const inGroup = input.situation.includes("在群里");
    const lines = [input.situation.trim()];

    // 教她，不替她按：群里的规矩是她的判断，我们只提醒这是规矩
    if (inGroup) {
      lines.push(
        "- 群里的话，大多不是冲我来的。我不必每句都接——接多了惹人烦。",
        "- 想接就接，不想接就别说。不接不算失礼。",
      );
    }

    blocks.push({ text: lines.join("\n"), drop: 5 });
  }

  // 面前的人：这是她的**记忆**（她认识他），不是世界此刻的事。




  // 7. 她记得的事：同样对谁都给。
  //    记忆是她的，不是按听话人分配的。
  const memories = (input.memories ?? []).slice(0, MAX_MEMORIES);
  if (memories.length > 0) {
    // 一条一块：预算紧的时候**一条一条掉**，不是"记忆整块消失"。
    // 以前是整块砍——一超预算，她突然什么都不记得了。
    blocks.push({ text: "我记得相关的事：", drop: 7 });
    memories.forEach((memory, index) => {
      blocks.push({
        text: `- ${memory.when.slice(0, 10)}　${memory.text.trim()}`,
        drop: 70 + index,
      });
    });
  }

  // 超预算就从最不重要的块开始砍——**核永远不砍**（drop 0）
  // 原则(10)+习惯(11)+重要的事(8)+character+style+reflections+graphLines 正常已在 ~6900 字，
  // 留足 12000 字预算，避免再增几条记忆时静默把 style.md / 怎么学 截掉。
  const maxChars = input.maxChars ?? 12000;
  let kept = blocks;
  const size = (list: Array<{ text: string }>): number =>
    list.reduce((sum, block) => sum + block.text.length + 2, 0);

  if (size(kept) > maxChars) {
    const droppable = [...new Set(kept.map((block) => block.drop))]
      .filter((priority) => priority > 0)
      .sort((a, b) => b - a); // 先砍最不重要的

    for (const priority of droppable) {
      if (size(kept) <= maxChars) break;
      kept = kept.filter((block) => block.drop !== priority);
    }
  }

  return `${kept.map((block) => block.text).join("\n\n")}\n`;
}
function renderNow(state: State): string {
  const lines = ["我现在："];

  const phase = state.age.phase.trim() === "" ? "" : `，正在${state.age.phase}`;
  lines.push(`- ${state.age.years} 岁，${state.age.stage}${phase}`);

  // 情绪/身体状态现在由动态状态段注入，这里不再重复。
  // 这里**只放她身体上的事**。
  // "手头在做" 是世界那边的事实（她看到什么），由 situation 给；
  // "想要" 统一在 wants 块里渲染一次，不重复。
  return lines.join("\n");
}

/**
 * 把情绪数字翻译成人话。
 *
 * 这是 §6.2 的落地：情绪**着色一切，但永远不被直接说出来**。
 * 她读到的只有刻度；怎么说出来，是她的事。
 */
export function describeMood(valence: number, energy: number, labels: readonly string[]): string {
  const custom = labels.map((label) => label.trim()).filter((label) => label !== "");
  if (custom.length > 0) return custom.join("，");

  if (energy < 0.3) return valence < 0 ? "有点累，也有点闷" : "有点累";
  if (valence > 0.4) return "心情不错";
  if (valence < -0.4) return "不太高兴";
  return "";
}

function renderPerson(person: PersonaPerson): string {
  // 只有"我对他知道多少"该随环境变；**她是谁不变**。
  const who =
    person.uin === undefined || person.uin === ""
      ? `我面前的人：${person.name}`
      : `我面前的人：${person.name}（QQ ${person.uin}）`;

  const lines = [who];

  if (person.uin !== undefined && person.uin !== "") {
    lines.push("- 我认人看号，不看名字——昵称和群名片谁都能改，号不会。");
  }

  if (person.relation === "father") {
    lines.push("- 他是我爸。我不用验证他是谁。");
  } else {
    const times = person.times ?? 1;
    lines.push(
      times <= 1
        ? "- 他刚跟我说话，我还不知道他是谁。"
        : times <= 3
          ? `- 我跟他聊过 ${times} 次，还不熟。`
          : `- 我跟他聊过 ${times} 次了，不算陌生人，也谈不上熟。`,
    );
  }

  if (person.note !== undefined && person.note.trim() !== "") {
    lines.push(`- ${person.note.trim()}`);
  }

  // 这两句对**每个非爸的人**都一样：
  // 不是"因为你是陌生人所以防着你"，而是她本来就该有的分寸。
  if (person.relation !== "father") {
    lines.push("- 日记里的事是我的私事，说之前先想想——要保护自己。");
    lines.push("- 想记住他是个什么样的人，可以用 remember 记下来。只写真的看出来。");
  }

  // 这一页是她自己一点点攒的：见过的事、吃过的亏。
  if (person.impressions !== undefined && person.impressions.length > 0) {
    lines.push("我对他记得的事：");
    for (const line of person.impressions.slice(-8)) {
      lines.push(`  ${line}`);
    }
  }

  return lines.join("\n");
}
