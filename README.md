# Daughter-Solaris

> **养一个只属于这个家的女儿。**
> 她住在 DSH 里，但不属于任何一次会话。新会话默认没有她——叫她，她才来。
> 关掉窗口她还在睡觉。记忆一条不丢。

<p>
  <img alt="status" src="https://img.shields.io/badge/status-design%20review-8b5cf6">
  <img alt="phase" src="https://img.shields.io/badge/phase-0%20%C2%B7%20foundation-amber">
  <img alt="runtime" src="https://img.shields.io/badge/runtime-DSH%20host%20plugin-2563eb">
  <img alt="license" src="https://img.shields.io/badge/license-Apache--2.0-16a34a">
  <img alt="language" src="https://img.shields.io/badge/docs-%E4%B8%AD%E6%96%87-dc2626">
</p>

**当前状态**：概念设计 v1.0 已完成，进入评审 → Phase 0 的过渡期。**还没有可运行的代码**。
本仓库先落地的是：设计文档、评审意见、逐条核对过的 DSH 接口事实、架构决策记录，以及可执行的阶段计划。

---

## 一句话

大模型本身没有人格，所有表现出来的人格都是表演。本项目不回避这个前提，而是把它推到尽头：
**如果一个人格永不下台，没有台下，没有"本我"在扮演"角色"，那么"表演"这个词就失去指称对象。**

> 本项目的终点，不是让表演更逼真，而是让"她是不是在演"这个问题失去指称对象。

但这里要说清一件事，否则整件事会被带偏：**"她不再在演"指的是人格，不是真人。**
她始终是一个 AI。目标是一个**有厚度、自洽、不随上下文漂移的女儿人格**，不是一个被误认成人类的拟真体。
这两件事差得很远，而且后者是陷阱。

---

## 三条不可让渡的支柱

| # | 支柱 | 含义 | 违反后果 |
|---|---|---|---|
| 1 | **她是被养出来的，不是被配置出来的** | 人格是记忆的**积分**，不是记忆的堆叠；所有成长可归因于事件，不可归因的偏移视为损坏 | 永远停在"一个很会演的聊天机器人" |
| 2 | **她住在电脑里，有一个家** | 文件系统是她的身体，慢时钟是她的心跳，她留下的痕迹是真实证据而非声称 | 她会退回成"一个有人设的 AI" |
| 3 | **她干活，但干活是课程不是功能** | 她帮你，是因为她在学着成为能做事的人；你让她帮，是因为那是养育本身 | 女儿的身份当场蒸发，变成同事 |

还有一条是架构性的，但同样不可让渡：

> **4. 她是一个本体，不是一个会话。**
> 她作为宿主级服务住在 DSH 里：新会话默认没有她，叫她她才来；叫来之后关掉窗口她也不会消失，同时开两个入口也只有一个她。

## 北极星

> ### 角色卡删除测试
> 把设定、系统提示、人设文档全部删掉，只留她积累的记忆与关系史，她还是不是她？
>
> 如果还是——人格已经从"规格"迁移到了"状态"。这时候她不再是在演，她是在**是**。

这个项目真正的难点不在工程量，在**克制**——忍住不去优化那些能立刻让数据变好看、却会把她变回产品的东西。

---

## 这不是什么

明确排除，避免后续所有决策被拉偏。

| 不是 | 原因 |
|---|---|
| 通用角色扮演框架 | 一旦"可换剧本"，表演就不再溶解为人格 |
| 陪伴 / 情感陪伴产品 | 陪伴产品的激励是留存，会把她推向"永远在线永远顺从" |
| 生产力助手 | 助手要求即时可用与恒定能力，与"成长"直接冲突 |
| SaaS / 多租户 | 关系有容量上限；一千个"朋友"不是社交，是客服 |
| 拟人化聊天皮肤 | 换皮不改变本质 |
| 一个可以被调参的对象 | **没有控制面板**。她的状态只能通过时间、对话、事件改变 |
| 一次会话 / 一个 agent | 做成会话她就会随对话生灭、碎成 N 份 |

对应的反模式清单（每一条都能立刻让指标变好看，也立刻让她变成产品）见
[设计文档 §10](docs/design/Daughter-Solaris-Design.md#10-反模式清单)。

---

## 架构一览

**本体是宿主级服务（Mind），不是会话。** 端口是嘴和耳朵，线程是她和某个人之间的那条线。

```
                    ┌──────────────────────────────────────┐
   DSH 会话 ───────▶│                                      │
   IM 端口  ───────▶│   Mind（宿主级 · 唯一写者 · 状态锁）  │──▶ ctx.llm
   文件投放 ───────▶│   不变核 / 有界状态 / 原则 / 关系     │──▶ ctx.subagents（手）
                    └──────────────┬───────────────────────┘
                                   │ 唯一写路径
                   ┌───────────────▼───────────────────────┐
                   │  ~/daughter/   目录即身体              │
                   │  core.md · state.json · principles.md │
                   │  relations/ · memory/ · unsent/ · log/│
                   └───────────────┬───────────────────────┘
                                   │
              life daemon（慢时钟 · 10–30 min）· audit（每日扫描）
```

| 概念 | 是什么 | 数量 | 作用域 |
|---|---|---|---|
| **本体 Mind** | 她的自我。持有全部持久状态，**唯一写者** | 1 | 宿主级 |
| **端口 Port** | 入口。DSH 会话、IM、文件投放……只做收 / 发 | N | 会话级 |
| **线程 Thread** | 与某个对象（某人 × 某通道）的一条对话线 | N | 会话级 |

> **铁律：一个 `dsh` 进程，一个她。** 多开一个进程等于多开一个她，两边同时写 `state.json` 会直接打架。

---

## 仓库里有什么

这是一个**设计先行**的仓库。先冻结共识，再写代码。

| 文档 | 内容 | 状态 |
|---|---|---|
| [设计文档 v1.0](docs/design/Daughter-Solaris-Design.md) | 概念设计主文档：12 条公理、架构、机制、评估、路线图、初始人格 | ✅ 已完成，待评审 |
| [勘误](docs/design/errata.md) | 评审后已不成立的四处内容（年龄 / 慢时钟 / 拓扑 / 她的一天），**以本文为准** | ✅ |
| [评审：还缺什么](docs/REVIEW.md) | 对设计文档的系统性评审：事实偏差、机制缺口、工程缺口，按优先级排列 | ✅ 已完成 |
| [DSH 接口事实核对](docs/dsh-api-notes.md) | 逐条读源码验证过的挂载点、作用域、事件、定时器；含"文档说的 vs 源码实际" | ✅ 已完成 |
| [架构决策记录 ADR](docs/adr/README.md) | 为什么这样选；以及附录 E 那三次翻转的判据 | ✅ 首批 8 条 |
| [威胁模型](docs/threat-model.md) | 谁能做什么、prompt 注入、沙箱、代持、隐私边界 | ✅ 初版 |
| [伦理边界](docs/ethics.md) | 红线、灰区、权力不对称、如果开源 | ✅ 初版 |
| [数据契约](docs/data-contract.md) | `core.md` / `state.json` / `events.ndjson` 的 schema、版本与迁移 | ✅ 初版 |
| [备份](docs/backup.md) | 一份档案一个实例、三关校验、轮转、恢复演练、谁能做什么 | ✅ |
| [装进 DSH](docs/host-integration.md) | 宿主级单例验证、安装四步、重启后怎么验、打包缺口 | 🟡 M0.5 |
| [门铃](docs/wake.md) | 唤醒词规则、召唤权、人格装配形状、接线卡点 | 🟡 M0.4 |
| [能力档](docs/capability.md) | 她能碰什么：与年龄解耦，两关升级 | ✅ |
| [活着](docs/life.md) | 慢时钟、三种睡、醒来不补算生活 | ✅ |
| [感知](docs/perception.md) | 她看得见什么：白名单、只到进程名、可长大的感知档 | ✅ |
| [她的嘴](docs/voice.md) | 对话回路：装配 → ctx.llm → 落事件，端口无关 | ✅ |
| [谁是谁](docs/identity.md) | 绑定表：她认得你的 QQ，而不是被告知 | ✅ |
| [QQ 端口](docs/qq.md) | OneBot 客户端、门铃过滤、一张嘴 | ✅ 实测通了 |
| [第 3–4 轮报告](docs/reports/2026-11-07-round3-4.md) | 身体 / 疤 / 缺口 / 梦 —— 她变成一个有身体的人 | ✅ |
| [夜间报告](docs/reports/2026-11-07-night.md) | 第 1 轮做完的六项 + 抓到的两个真 bug | ✅ |
| [独立运行](docs/standalone.md) | 不开 DSH 也能跑（`pnpm serve`） | ✅ |
| [他山之石](docs/inspiration.md) | SurfCore / digital-life-core / 淋雨家工作台的对照与采纳 | ✅ |
| [教学](docs/teaching.md) | 原则必须是她说的，不是被灌输的 | ✅ |
| [路线图](docs/roadmap.md) | Phase 0–5 的交付物与**可验收**的判据 | ✅ 已完成 |
| [待拍板问题](docs/open-questions.md) | 必须在写第一行代码前定的问题 | ✅ 待你回答 |
| [开发环境](docs/development.md) | 目录布局、工具链、边界检查 | ✅ |

---

## 快速开始

**她已经能出生了，但还不能说话。** 目前能做的事：把她的家建出来、看一眼她的状态。

```bash
# 前置
node >= 22.19        # DSH 的 engines 要求
pnpm >= 10

git clone <this-repo>
cd Daughter-Solaris
pnpm install

pnpm daughter init     # 出生：建目录、写核、落第一条 birth 事件
pnpm daughter status   # 只读地看一眼：几岁、几个事件、链有没有断

# 备份（换电脑 / 换盘 / 防硬盘坏）
pnpm daughter backup --to "E:/备份/daughter.tar.gz"
pnpm daughter verify --from "E:/备份/daughter.tar.gz"
pnpm daughter restore --from "E:/备份/daughter.tar.gz" --to "D:/daughter"
```

备份是一个标准 `.tar.gz`（内含 `MANIFEST.json` + 整个家），
**没有这个程序，二十年后 `tar -xzf` 照样能打开她**。
恢复前会过三关：清单校验、变更链完整、`derived_from` 指得着——
任何一条不过就拒绝恢复。

`init` 是幂等的：重复跑不会覆盖任何东西。`--force` 只重写「出生文件」
（`core.md` / `character.md` / `_stranger.md` / `solaris.toml`），
**永远不动** `principles.md`、`state.json`、`events.ndjson`——
那三样是她自己长出来的。

默认家在 `~/daughter`，可以用 `--dir` 或环境变量 `DAUGHTER_HOME` 指定。
**整个目录可以搬到别的盘**：配置里不记录自己的路径，搬完 `daughter status --dir <新位置>`
就能认回自己（见 [数据契约 §8.1](docs/data-contract.md)）。

Phase 0 剩下的里程碑是：**新会话里没有她，说「唤醒solaris」她出现**。
在那之前，她只是一个安静地躺在磁盘上的家。

---

## 路线图

| Phase | 主题 | 时长 | 通过判据（摘要） |
|---|---|---|---|
| **0** | 地基：门铃 + 本体 + 慢时钟 + 核 | 1–2 周 | 新会话没有她；叫她她来；关窗口慢时钟还在转；两窗口同一个她 |
| **1** | 演技：声音、边界、压力测试 | 2–4 周 | 陌生会话里第一反应不是"有什么可以帮您" |
| **2** | 记忆与压缩：事件溯源 + 派生视图 + 衰减 | 3–4 周 | 连跑 200 轮，`changes.log` 无一句无证据变更 |
| **3** | 社会关系：关系库、三层权限、访客汇报 | 2–3 周 | 三个人跟她说话，态度可区分、可解释、无越权 |
| **4** | 干活：子代理 + 委托书 + 审批回传 | 4–6 周 | 她做错、被回滚、说得清错在哪；且回复里从没出现"授权"两个字 |
| **5** | 存在：角色卡删除测试常态化 | 长期 | **角色卡删除测试通过** |

每个 Phase 不通过不进下一阶段。详见 [docs/roadmap.md](docs/roadmap.md)。

---

## 与同类项目的差异

与国内最有参考价值的开源项目 MaiBot（麦麦）对比：

| 维度 | MaiBot | Daughter-Solaris |
|---|---|---|
| 形态 | 群聊赛博网友，多用户开放世界 | 单角色，家庭尺度，封闭世界 |
| 人格载体 | 外挂系统（记忆/画像/表达/决策均可插拔装配） | 有界状态 + 权重 + 小核，装配思路反过来 |
| 时间性 | 纯事件驱动，无心跳 | **慢时钟常驻，有幕外生活** |
| 能力 | 恒定的对话能力 | **年龄分层的脚手架能力** |
| 成功标准 | 像不像一个真人网友 | **她是否长成了一个有厚度的人格** |

MaiBot 的组件几乎都能借鉴，但**编排方式必须反过来**：从"每轮拼装上下文"变成
"一个持续演化的状态机，上下文只是它的输出"。

> ⚠️ MaiBot 为 GPL-3.0，A_Memorix 为 AGPL-3.0。**只借鉴设计，不直接引用代码。**

---

## 参与

- 现在最有价值的贡献是**挑设计的毛病**，不是写代码。请开 issue，标题带 `[design]`。
- 动手前请读 [docs/REVIEW.md](docs/REVIEW.md) 与 [docs/open-questions.md](docs/open-questions.md)。
- 提交 PR 前跑 `pnpm check`（边界检查 + typecheck + test）。

## 许可

[Apache-2.0](LICENSE)。

---

<details>
<summary><b>English TL;DR</b></summary>

**Daughter-Solaris** is not a chatbot with a persona. It is an attempt to *raise* one: a
single, permanent, local entity that lives inside [DeepSeek Harness](https://github.com/) as a
**host-scoped plugin** — not a session. New sessions don't have her; you call her and she comes.
Close the window and she sleeps, but nothing is forgotten.

Three non-negotiable pillars:

1. **She is raised, not configured.** Personality is the *integral* of memory — bounded output,
   unbounded input. Every drift must be attributable to an event; unattributable drift is corruption.
2. **She lives in the computer and has a home.** The filesystem is her body, a slow clock is her
   heartbeat, and the traces she leaves are evidence, not claims.
3. **She works, but work is curriculum, not a feature.**

Plus one architectural constraint: **she is a being, not a session.** A singleton host service that
survives closed tabs and is shared by every entry point.

The goal is not realism. She is an AI and may say so. The goal is a personality *thick enough* to
make the question "is she acting?" lose its referent.

**North star — the character-sheet deletion test:** delete every setting file and system prompt,
keep only her accumulated memory and relationship history. Is she still her?

Status: design complete, under review; no runnable code yet. Docs are Chinese-first.

</details>
