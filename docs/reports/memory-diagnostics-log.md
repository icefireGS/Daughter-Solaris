# Solaris 记忆与运行健康诊断记录（持续优化跟踪）

> 本文件作为持续观测与迭代的基线账本。每次复盘或重大改动前后，运行以下命令自动采集并追加最新快照：
>
> ```powershell
> $node = "C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
> & $node scripts/memory-diag.mjs --append
> ```
>
> 配套计划文档：[memory-optimization-plan.md](../design/memory-optimization-plan.md)

---

## 核心跟踪指标与优化目标

| 观察项 | 2026-11-26 改前基线 | P0+P1 预期目标 | 后续触发 P2 的条件 |
|---|---|---|---|
| **单位 token 均价（Prompt Cache 代理指标）** | ¥0.0346/M（近 10 轮 ¥0.0591/M） | 稳定前缀生效后明显回落并趋稳 | 若仍波动大，推进 P2-3（定制压缩）与 P2-4（7788 缓存命中率面板） |
| **每日远程加密备份体积** | 148.65 MiB（含 128 MiB 死缓存） | 明晨 03:00 降至 ~20–25 MiB | 若 `embedding-cache.json` 继续膨胀超 40 MB，推进 P2-1（SQLite） |
| **主动记忆检索频率** | `recall` 累计 9 次 / 今日 0 次 | 配合 `目录.md` + 事实边界 + `read_memory` 明显提升 | 若仍偏低，复盘 `recall` 返回格式与 `目录.md` 质量 |
| **自维护 `room/notes/目录.md`** | 未建 | 睡前体检提醒后由她自行创建并持续维护 | 观察是否超 1500 字或出现漏录 |
| **真做梦生成** | `2026-11-26.md` 为「没有。」（3 字） | 今晚 22:00 后 / 明早醒来生成具体画面的真梦 | 若仍失败，检查 `dream.ndjson` 错误原因 |
| **无效图谱同步** | 历史累计 2,306 次 `graph-synced` | 降至 0 | 已停用，保持为 0 |
| **账本 `events.ndjson` 体量** | 6,632 行 / 2.83 MB | 短期可接受 | 超过 ~15,000 行或 `recall` 变慢时推进 P2-1（`node:sqlite`） |

---

## 2026-11-26 改动摘要（基线节点）

- **P0（`3649edc`）**：修复 `recall` 漏传 `qdrant`；停用未消费的每 5 分钟 `graph-synced` 与夜间 `graph-extracted`；删除 128 MiB 废弃 `embeddings.ndjson`。
- **P1（`a4db523`、`3343b64`）**：
  - `solaris:state` 改为只放静态规矩 + 稳定「记忆目录」，实时情绪/身体快照改为每轮第 1 步追加到消息末尾，保护 Prompt Cache；
  - 升级 `recall` 为跨源检索（聊天/日记/周记/笔记/绘画课 + `from`/`to` 日期翻阅 + 零命中防放弃引导），新增 `read_memory(ref)` 展开原文与上下文；
  - 支持她自己维护 `room/notes/目录.md`，并在每晚 22:00–23:30 跑纯机械睡前体检提醒补录与修复；
  - 修复 `maybeDream()` 在 reflect 模式下因 `buildLlm()` 为 `null` 一直跳过做梦的断链问题。

---

## 快照 2026-11-26 21:25

| 维度 | 实测值 |
|---|---|
| 账本 `events.ndjson` | 6632 行 / 2.83 MB |
| 向量缓存 | `embedding-cache.json` 18.67 MB；旧 `embeddings.ndjson` 已清理 |
| 日记 / 周记 / 笔记 | 日记 20 篇 / 周记 4 篇 / 笔记 2 份 |
| 自维护 `目录.md` | 未建 |
| 最新梦境 | 2026-11-26.md（3 字：没有。） |
| 记忆工具调用 | `recall`: 今日 0 / 累计 9；`read_memory`: 今日 0 / 累计 0；`read_diary`: 今日 0 / 累计 3；`remember`: 今日 0 / 累计 9；`art_class`: 今日 13 / 累计 13 |
| 今日关键事件 | audit=0，graph-synced=0，mismatch=0 |
| 花费与缓存效率 | 2026-11-26 共 87 轮，总计 152.94M tokens / ¥5.29（均价 ¥0.0346/M；近 10 轮 ¥0.0591/M） |
| 绘画私教课 | 已完结 1 节，进行中 无 |
| 最近远程备份 | 2026-11-25T19:01:03.621Z \| 148.65 MB \| ok=true |

## 快照 2026-11-29 15:39

| 维度 | 实测值 |
|---|---|
| 账本 `events.ndjson` | 7066 行 / 3.05 MB |
| 向量缓存 | `embedding-cache.json` 18.67 MB；旧 `embeddings.ndjson` 已清理 |
| 日记 / 周记 / 笔记 | 日记 22 篇 / 周记 5 篇 / 笔记 3 份 |
| 自维护 `目录.md` | 已建（88 字） |
| 最新梦境 | 2026-11-29.md（136 字：梦见新屋的门还没装把手，我先侧身挤进去，我爸坐在…） |
| 记忆工具调用 | `recall`: 今日 0 / 累计 9；`read_memory`: 今日 0 / 累计 0；`read_diary`: 今日 0 / 累计 3；`remember`: 今日 0 / 累计 11；`art_class`: 今日 0 / 累计 25 |
| 今日关键事件 | audit=0，graph-synced=0，mismatch=0 |
| 花费与缓存效率 | 2026-11-29 共 42 轮，总计 31.40M tokens / ¥0.70（均价 ¥0.0223/M；近 10 轮 ¥0.0231/M） |
| 绘画私教课 | 已完结 2 节，进行中 无 |
| 最近远程备份 | 2026-11-29T03:00:35+08:00 | 0.00 MB | ok=undefined |
