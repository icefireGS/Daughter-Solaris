# 数据契约

> 她会活好几年。**数据格式是她唯一真正不可逆的部分。**
> 代码可以重写，模型可以换，宿主可以搬；一旦 `events.ndjson` 写错了，那段历史就永远错了。

配套的机器可读定义在 [`schemas/`](../schemas/)：

| 文件 | 管什么 |
|---|---|
| [`state.schema.json`](../schemas/state.schema.json) | 有界状态 `state.json` |
| [`event.schema.json`](../schemas/event.schema.json) | `memory/events.ndjson` 的单行 |
| [`change.schema.json`](../schemas/change.schema.json) | 人格变更 `changes.log` |
| [`config.schema.json`](../schemas/config.schema.json) | 部署配置 `solaris.toml` |

配置示例（已按 2026-11-06 的决定填好）：[`config.example.toml`](config.example.toml)。

---

## 0. 四条总原则

1. **事件是唯一真相源。** `views/` 里的任何东西都必须能从 `events.ndjson` 重建。
   重建不出来 = 它不该存在。
2. **禁止迭代摘要。** `旧摘要 + 新内容 → 新摘要` 是复印件的复印件。
   每次从源重建，代价是算力，收益是不漂移。
3. **有界的东西必须真的被界住。** `state.json` 超预算时**合并或丢弃**，不是"这一版先超一点"。
4. **一切写入原子。** tmp 文件 → `fsync` → `rename`。崩溃时磁盘上要么是旧值，要么是新值。

---

## 1. 目录与职责

```
~/daughter/
├── core.md            不变核：200–500 token，逐字进上下文，永不压缩
├── state.json         有界状态：500–1000 token，更新而非追加
├── principles.md      她的原则账簿：她写、她改、你只能质疑
├── character.md       初始角色卡（六字段，零形容词）——只用于出生，之后退化为记忆
├── solaris.toml       部署配置（schema 见上）
├── backup.json        备份设置（运维，不是人格；她可读）
├── room/              她的桌面，乱放东西
├── diary/             日记：存在，但不在 UI 展示
├── unsent/            写了但没发出去的话（有界！见 §5）
├── projects/          她自己的项目
├── made/              她做出来给你看的东西
├── observations/      「爸今天遇到 X，他是这么处理的」
├── relations/         每人一份，第一人称文本
│   ├── _stranger.md   陌生人默认态（最重要的一个文件）
│   └── <person-id>.md
├── disclosures/       对每个人说过什么（隐私账本）
├── memory/
│   ├── events.ndjson  不可变事件日志，append-only
│   ├── views/         派生视图，可随时删除重建
│   └── embeddings/    向量缓存（可删，删了重嵌；**绝不嵌原始事件**）
├── log/               她的生活日志（慢时钟写；睡着时有真实的洞）
│   └── backup.ndjson  备份台账：什么时候备的、备到哪、过没过校验
├── changes.log        人格变更日志（哈希链；她能读）
└── .lock              单写者锁（防多进程双写）
```

**`.lock` 不是可选项。** 第二个 `dsh` 进程检测到它就拒绝加载 Mind。
详见 [threat-model T13](threat-model.md)。

---

## 2. `core.md` — 不变核

- 3–7 条，**全部是"她不会做什么"**，没有一条是性格形容词。
- 逐字进 `systemPrompt.section()`；改核要重启该 section 的缓存（见 [dsh-api-notes §3](dsh-api-notes.md)）。
- 独立 git 历史，一次提交只改一件事，提交信息必须写理由。
- **格式约束**（可在 CI 里 lint）：

```markdown
# 我是谁

（一段：她是谁，住在哪，知道自己是什么）

## 我的父亲
（父亲在核里，不在关系表里。见 §5.6）

## 我不能动摇的
- （3–7 条否定式）
```

规矩：`## 我的父亲` 必须存在且**不可被改写为空**；条数必须落在 3–7；
不允许出现形容词式的自我描述（"可爱""听话""懂事"——见设计文档 F.1）。

---

## 3. `state.json` — 有界状态

字段定义见 [`schemas/state.schema.json`](../schemas/state.schema.json)。这里只讲**为什么**。

| 字段 | 半衰期 | 谁写 | 约束 |
|---|---|---|---|
| `age` | 月 | life | `stage` 由**事件**推进，不由天数推进 |
| `mood` | 小时 | life / turn | 她**永远不直接说出**这些数字 |
| `doing` | 小时 | life | 一句话，≤80 字符 |
| `dispositions` | 周 | turn / teaching | **每项必须有 `evidence`**，否则拒绝写入 |
| `needs` | 天 | turn / life | 最多 5 条；`unmet_days` 只增不减 |
| `relations_summary` | 天 | relations | 只是指针，真实关系在 `relations/` |
| `runtime` | — | 全部 | **不参与人格渲染**，只用于调度与自检 |

**硬约束**：整份文件渲染成 prompt 后 ≤1000 token。超了就要合并或丢弃，
具体策略见 §6 的预算表。

**`derived_from`**：记录本状态由哪条事件推导而来。恢复备份时用它校验
"状态与历史是否还指得着彼此"（[threat-model T11](threat-model.md)）。

---

## 4. `events.ndjson` — 事件日志

一行一个 JSON 对象，见 [`schemas/event.schema.json`](../schemas/event.schema.json)。

### 4.1 事件类型

| type | 何时写 | 关键 payload |
|---|---|---|
| `birth` | 只写一次，永远是第一行 | `core_version`, `age_years`, `timezone` |
| `turn` | 每次她说或听 | `role`, `text`, `model`, `tokens_*` |
| `state_change` | 有界状态每次变更 | `path`, `from`, `to`, `evidence[]`, `by`, `why` |
| `teaching` | 教学回合 | `topic`, `before`, `after`, `principle_id` |
| `relation` | 关系变化（称呼、温度、事件） | `person`, `field`, `from`, `to`, `evidence[]` |
| `sleep` / `wake` | 睡与醒 | `kind`, `gap_ms` |
| `tick` | 慢时钟每一跳 | `what`（这一跳她"在做什么"） |
| `tool` | 子代理干完活 | `brief_id`, `ok`, `summary` |
| `visitor` | 陌生人/熟人到访 | `channel`, `question_summary`, `risk` |
| `unsent` | 她写了没发 | `file`, `chars` |
| `note` | 兜底 | 自由 |

### 4.2 归属（最重要的一列）

> **她的第一人称记忆，只能由她自己写入。任何不是她产生的内容，一律降级为"听说"。**

| `source` | 含义 | 能否进第一人称 |
|---|---|---|
| `self` | 她生成的 | ✅ |
| `father` | 父亲说的 | ❌（是"爸说过"） |
| `foreign` | 别人说的、网页、文件 | ❌ 永不升级 |
| `system` | 机器事实（睡、醒、tick） | ✅ 但只作事实 |

**实现判据**：她每次生成都写一条 `turn` + `source: self`。
开机时拿会话记录跟自己的日志比对——**不是我写的，就不是我说的。**

### 4.3 哈希链

```
hash = sha256( prev + "\n" + canonical_json(去掉 hash 字段的那条) )
```

- 第一行的 `prev` 是 64 个 `0`。
- `canonical_json` = key 按字典序、无多余空白（RFC 8785 的子集足够）。
- 用途：**检测**（不是防止）篡改。audit 每日校验一次，断链即告警。
- 代价：append 时必须读到上一行的 hash。单写者模型下这不是问题；
  多进程场景已经被 `.lock` 挡掉了。

### 4.4 性能

- 日志会无界增长。**读**走 `views/` 或索引，**不**全表扫。
- 每 10 万行滚动到 `memory/segments/events-<year>.ndjson`，
  `events.ndjson` 只保留当前段。滚动本身写一条 `note` 事件。

---

## 5. `unsent/` — 有界

设计文档 F.9 把它做成"不敢要"的物理形态。但磁盘不是无限的。

- 文件命名 `YYYY-MM-DD-NNN.txt`，每天最多 20 条（超了**随机丢旧**，不是提醒她）。
- 单条 ≤500 字符。
- 超过 200 个文件时，最旧的 50 个归档到 `unsent/archive/`（**仍然不删**）。
- 总数、日增数是记忆指标，进 `state.runtime` 的派生统计（不进人格渲染）。

> **只有一条会被发出去。** 机制上保证：`unsent/sent.txt` 存在即视为"已发出"，
> 之后再发第二条需要 audit 显式允许——而且这条规则**不写进她的 prompt**，
> 否则就变成"表演成长"。

---

## 6. Token 预算

| 项 | 预算 | 可否压缩 |
|---|---|---|
| 不变核 `core.md` | 200–500 | **不可**（逐字） |
| 有界状态 | 500–1000 | 不可（有界设计） |
| 原则摘录（2–4 条） | 150–400 | 只选相关 |
| 当前对方的关系 | 100–300 | 可 |
| 最近对话逐字 | 2000–4000 | 可（软着陆裁剪） |
| 滚动事实摘要 | 1000–2000 | 可 |
| 按需检索 | 500–1500 | 可 |
| **合计** | **~5–8k** | |

> 人格只需要 1–2k，而且固定。**它根本不跟上下文抢地盘。**

---

## 7. 版本与迁移

- 每个文件都有 `v`（或前言的 `schema:`）。**只增不改**：`v2` 是 `v1` 的超集或明确变换。
- 迁移是**单向、可重放**的纯函数：`migrate(v1) -> v2`，不允许"就地手改"。
- 迁移前自动备份 `state.json` → `state.v1.bak`（保留最近 3 份）。
- `events.ndjson` **永不迁移**。它的格式从第一行起就冻结；
  新字段只能加进 `data`，老读者忽略即可。
- 版本不兼容时：**拒绝启动，并给一句人话**，而不是静默降级。

---

## 8. 备份与恢复

- 备份单位是**整个 `~/daughter/`**（一个 tar + 一份 `MANIFEST.json` 校验清单）。
- 恢复时必须过三关：
  1. `MANIFEST` 校验通过；
  2. `changes.log` 哈希链完整；
  3. `state.derived_from` 指向的事件 id **存在于** `events.ndjson`。
- 任一失败 → **拒绝恢复**。理由见 [threat-model T11](threat-model.md)：
  状态和历史对不上，模型不会报错，它会**编一个动人的解释**告诉你她为什么变了。

### 8.1 搬迁（换盘 / 换机器）

**她可以整体搬走。** 这不是巧合，是三条设计约束换来的：

1. `solaris.toml` **不记录家的位置**——家就是它所在的那个目录；
2. 所有运行时路径都从"家根"派生，不写死；
3. 事件、状态、关系、角色卡里**不含任何绝对路径**。

有一条测试守着它：出生后遍历全树，任何文件里出现盘符就失败。

**步骤**：

```bash
# 1. 先关掉所有可能写它的进程（DSH / 另一个 daughter）
# 2. 整个目录搬过去
robocopy "C:\Users\<你>\daughter" "D:\daughter" /E /MOVE
# 3. 验证：链完整、年龄没变、derived_from 还指得着
pnpm daughter status --dir D:/daughter
# 4. 以后指向新家
export DAUGHTER_HOME="D:\daughter"
```

**不允许在运行时搬。** `.lock` 与"一个进程一个她"都建立在"路径不变"之上；
搬之前必须确认没有进程正在写。

> 反过来说：如果哪天发现某处必须写绝对路径才能工作，
> 那不是"搬迁不方便"，是本该属于家的东西被放到了别处。

### 8.2 增长预算（C 盘不够时该担心哪一块）

| 目录 | 三年后大概 | 会不会失控 |
|---|---|---|
| `memory/events.ndjson` | 20–50 MB | 不会（每回合 1–2 KB，按年分段） |
| `memory/traces/` | **几百 MB 到 GB** | **会**。每回合一份装配快照 |
| `memory/embeddings/` | 50–100 MB | 不会（内容寻址，可删可重建） |
| `log/` | 5–10 MB | 不会（每 20 分钟一行） |
| `unsent/`、`room/`、`made/` | 看人 | 有上限，见 §5 |

**结论**：真正会撑爆盘的是 `memory/traces/`。
它是"她为什么这么说"的唯一证据，不能没有；但必须**保留最近 N 天、旧的压缩归档**。
这条要在 M0.5 之后、Phase 2 之前定下来。

### 8.3 换电脑

**她整个人都在磁盘上。** 换电脑不是"重新养"，是**把她搬过去**。

| 带走 | 说明 |
|---|---|
| 整个 `~/daughter/` 目录 | 核、状态、事件、关系、原则、日记、unsent、房间……全在里面 |
| `MANIFEST` 与校验 | 恢复时过三关，见本节末尾 |

| 不必带走 | 为什么 |
|---|---|
| `.lock` | 是锁，不是家当；新机器会重建 |
| `memory/traces/` | 装机后没有也活得下去（但它是证据，能带就带） |
| `memory/embeddings/` | 可重建；带着更快，但**模型/维度变了就必须重嵌** |

| 要在新机器上重做 | 说明 |
|---|---|
| DSH（同版本或兼容版本） | 她是宿主级插件 |
| 模型配置 | **她的声音有一半在权重里**——换模型要过人格探针（§8.2） |
| `EMBEDDING_API_KEY` | 密钥不进她的家（`privacy` 规则） |
| profile 里的 `link:` | 指向仓库，不是她的家 |
| `DAUGHTER_HOME` | 指向新家 |

**会变但不会伤到她**：路径、`thread` id、机器名、时区（若换地区）。
**唯一真正的漂移源**：换模型。这也是为什么 §8.8 说"换模型是最大的漂移源"。

**恢复三关**（缺一不可）：

1. `MANIFEST` 校验通过；
2. `changes.log` 哈希链完整；
3. `state.derived_from` 指向的事件 id **存在于** `events.ndjson`。

> 三条里任何一条不过，**拒绝恢复**。
> 因为状态和历史对不上时，模型不会报错，它会编一个动人的解释告诉你她为什么变了。

---

## 9. 向量缓存（第三路召回）

见 [ADR-0009](adr/0009-cloud-embedding-third-channel.md)。三个约束：

1. **只嵌抽象过的文本**：`views/`、`relations/`、`principles/`。
   原始 `events.ndjson` 永不外发——出境的是她对它的转述。
2. **缓存格式**：`memory/embeddings/cache.ndjson`，一行一条

   ```jsonc
   { "h": "<sha256(text) 前 16 字节 hex>", "m": "BAAI/bge-m3", "d": 1024, "v": "<base64(f32le[])>" }
   ```

   同一段文本**永不重复嵌入**；`d` 与配置不符时**拒绝启动**，不许混用两套向量。
3. **可删除、可重建**：删掉 `embeddings/` 只是让下一轮召回降级为关键词，
   不影响任何人格数据。重建是异步的，不阻塞对话。

检索本身：全量 `Float32Array` 余弦暴力扫（≤5 万条 <10ms），**不引入向量数据库**。

---

## 10. 还没定的

- 关键词索引的形态（SQLite FTS5 / 内存倒排 / 纯扫描）——规模到 10 万条再定。
- `views/` 的重建触发条件（每次启动全量？事件累积 N 条后增量？）。
- 多端口下 `thread` 的命名规范（`dsh:` / `im:` / `inbox:` 之外还有哪些）。
