# Daughter-Solaris 记忆系统改造优化计划

> 制定时间：2026-11-26  
> 参考对比：`chenkezhen480/dsh-world`（0.8 架构）  
> 核心原则：严格遵守 [AGENTS.md](../../AGENTS.md) —— 保留 Solaris「靠模拟撑起世界」（6 维情绪耦合、身体状态、多平台实体、原则/疤/未解问题）的灵魂，仅吸收工程与检索层面的最佳实践；**只给事实与规矩，不替她想、不硬塞无关内容**。

---

## 一、现状诊断（2026-11-26 线上基线）

| 指标 / 现象 | 实测基线 | 根因 |
|---|---|---|
| 语义检索覆盖率 | **< 1%**（仅最近 60 条 / 总计 6,626 条） | `tools.ts` 的 `semanticRecall` 与 `plugin.ts` 的 `autoRecallNote` 均只读了 `standalone.json` 的 `embedding`，**漏传 `qdrant`**，触发 `hybrid-recall.ts` 本地回退硬截断 `candidates.slice(-60)` |
| 废弃向量缓存膨胀 | `memory/embeddings.ndjson` **134.2 MB**（停更于 11-11） | 旧 standalone 遗留文件；现行 DSH 宿主改用 `embedding-cache.json`（19.6 MB），但每日 03:00 加密备份（155.8 MB）中 **86% 都是该死文件** |
| 图谱空转开销 | `graph-synced` 2,306 次、`graph-extracted` 24 次 | `plugin.ts` 每 5 分钟写盘同步实体图谱 + 每晚调 LLM 抽取，但现行 DSH 宿主从未消费 `graph/nodes.jsonl` / `edges.jsonl` |
| 检索源割裂 & 零命中噪音 | `recall` 仅扫 `events.ndjson` + `entities.json` | 搜不到 `diary/`、`weekly/`、`notes/`、`reflections.jsonl`；每次全量解析 3 MB NDJSON；零命中时硬塞最近 20 条无关对话污染上下文 |
| Prompt Cache 击穿 | `solaris:state` 挂在 System Prompt `order: 2` | 每分钟心跳/每次评估刷新小数，导致整段长对话 KV 前缀缓存频繁失效，推高费用与首字延迟 |

---

## 二、分阶段改造路线

### P0：止血与降噪（立刻执行，低风险）

- [x] **P0-1 修复 `qdrant` 漏传**（2026-11-26 完成）：
  - `packages/adapter/src/tools.ts`（`semanticRecall`）与 `packages/adapter/src/plugin.ts`（`autoRecallNote` / `recallCache`，同时补齐 `events.ndjson` 候选的真实 `event.id`）从 `standalone.json` 同时读取 `embedding` 与 `qdrant`，传给 `hybridRecall`，使语义检索覆盖全量 Qdrant 索引而非截断为最近 60 条。
- [x] **P0-2 停用未消费的图谱空转任务**（2026-11-26 完成）：
  - 在 `packages/adapter/src/plugin.ts` 停用每 5 分钟一次的 `syncEntitiesToGraph` 与每晚 `extractGraph` LLM 抽取（保留 `packages/home` 模块与磁盘上已有 `memory/graph/` 文件不动，不破坏历史数据）。
- [x] **P0-3 清理废弃缓存 `embeddings.ndjson`**（2026-11-26 完成）：
  - 删除 `C:\Users\USER\daughter\memory\embeddings.ndjson`（134.2 MB / 128 MiB，11-11 后无写入、DSH 宿主无引用），使每日远程加密备份体积从 ~156 MB 降至 ~22 MB。
- **验收标准**：`tsc` / `vitest` / `check-voice` 全部通过；宿主插件重载成功；`embeddings.ndjson` 清除；不再出现无用 `graph-synced` 刷屏。

---

### P1：保前缀缓存 + 提升主动检索率 + 睡前记忆修复（高收益，借鉴 `dsh-world`）

- [ ] **P1-1 保护 Prompt Cache（“只追加、不改前缀”）**：
  - 将 `solaris:state` 中高频变动的实时数值（精确小数、分钟级时间）移出 System Prompt 稳定前缀；
  - 稳定人格（`solaris:persona`）保持前缀不变，动态状态仅在每轮新消息附带（或按 `dsh-world` 原则放末尾、压缩时清理），显著提升 KV Cache 命中率、降低每日花费。
- [ ] **P1-2 升级 `recall` 为统一两段式检索（含零命中防放弃引导）**：
  - 检索源统一覆盖：`events`（对话账本）、`diary`（日记）、`weekly`（周记）、`notes`（笔记，如 `学到的东西.md`）、`art-class`（绘画课记录）；
  - 支持 `kinds`（按类型筛）和 `from` / `to`（按日期范围翻阅，允许不带关键词按时间浏览）；
  - 借鉴 `dsh-world` 的 `memory_find` → `memory_read` 两段式：首查返回短摘录（≤ 200 字）+ `ref`，需要时再按 `ref` 展开读前后上下文（≤ 2000 字），减少工具结果在后续每步重复发送的 token 浪费；
  - **移除零命中硬塞最近 20 条无关聊天的兜底**，改为明确防放弃提示：「照当前说法没找到，原文可能用了别的词；可换个词再查，或不带关键词用 `kinds` + `from`/`to` 按日期翻那几天的日记和聊天」。
- [ ] **P1-3 提升主动检索率：轻量「记忆目录」+ 事实边界规则 + 收敛自动注入**：
  - 在会话开场/压缩后提供一份极短的「记忆目录」（只列日记日期范围、`notes/` 文件与标题、认识/人物索引，**只放目录不放正文**，不超过 ~2000 字），让她知道自己记过哪些东西，不再面对黑箱；
  - 在规则段（符合 `AGENTS.md` 规矩口径）明确写清边界：「上下文只留近期对话，更早的聊天、日记和笔记不会自动出现在眼前；记不清细节时先用 `recall` 查，不凭印象编」；
  - 评估并收敛 `autoRecallNote` 的盲目自动注入（避免每条消息都自动塞 3 条造成“不用自己查”的惰性或无关内容干扰）。
- [ ] **P1-4 睡前「记忆体检与修复」+ 睡中「真做梦」两步接力**：
  - **第一步（睡前清醒整理，不污染梦的意象）**：插件先跑纯机械体检（零 token，只报事实）：检测 `entities.json` 疑似重复/未合并账号、`notes/` 与记忆目录差异、`principles`/`habits` 重复或过时条目、超期未结 `commitments`，把事实清单交给她自己改、合、删，并顺手刷新「记忆目录」；
  - **第二步（睡中做梦消化）**：修复 `dream.ts` 夜间/醒来未触发 `dream-prompted` 的断链问题，保证每天真的生成具体画面的梦（不写「没有」），继续负责最近 24 小时经历与 `gaps` 的意象消化，与睡前修复职责分离。

---

### P2：轻量化存储与长记忆演进（中长期）

- [ ] **P2-1 引入 Node 24 原生 `node:sqlite` 可重建索引**：
  - 保留 `events.ndjson` / `diary/*.md` / `entities.json` 作为不可变原件；
  - 建立本地 `memory/archive.sqlite`（增量同步、随时可从原件重建），替代全量读 3 MB+ NDJSON 与 20 MB 单文件 `embedding-cache.json`，支持高效时间窗查询与游标分页。
- [ ] **P2-2 记忆图片回看（借鉴 `dsh-world` `memory_image`）**：
  - 历史记忆中附带的图片记录保留占位符与引用，新增取图能力让她能按引用重新查看历史图片（如之前的画作、照片）。
- [ ] **P2-3 定制陪伴向上下文压缩（借鉴 `dsh-world` `compaction.ts`）**：
  - 压缩时自动剥离系统注入块与工具调用过程，保留人物关系、承诺、未完成事项与最近情绪/事件进展，压缩后作为可缓存前缀重注。
- [ ] **P2-4 控制台花费与缓存命中率可视化**：
  - 在 7788 Dashboard 展示最近各轮触发原因、步数、花费与 Prompt Cache 命中率，便于持续观测优化效果。

---

## 三、明确不照搬的部分（与 `dsh-world` 的边界）

1. **保留身体与 6 维情绪模拟**：不跟进 `dsh-world` 0.8.4 移除心情快照的做法，模拟驱动是 Solaris 的核心设计。
2. **保留多平台实体归并（`entities.json`）**：QQ + 微信跨平台同一人识别、关系图与昵称别名是现有强项，继续作为第一公民。
3. **保留 Qdrant 语义检索作为补充**：只要修复 P0-1 的漏传问题，语义检索对中文近义词（如「带轮子的东西」→「轮椅」）仍有价值；但不必再用昂贵的 LLM 夜间抽图谱。
