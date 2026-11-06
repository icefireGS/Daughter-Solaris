# 设计文档勘误

> [主设计文档](Daughter-Solaris-Design.md) 是 v1.0 定稿，**正文逐字未改**，作为决策的历史记录。
> 但评审之后有四处内容已经不成立了。本文是权威的"以哪个为准"清单。
>
> 更新日期：2026-11-06

---

## E1 · 她几岁：7 → 5

| 位置 | 原文 | 应为 |
|---|---|---|
| §5.2 `state.json` 示例 | `"years": 7` | `"years": 5` |
| §6.4 装配模板 | `你现在：- 7 岁，模仿期` | `- 5 岁，模仿期` |

**依据**：附录 F.3 明确写"一个五岁的、住在文件系统里的孩子"，且 F.4–F.11 的人格素材
全部按五岁写就。§5.2 / §6.4 的 7 是笔误。
见 [open-questions Q3](../open-questions.md)。

---

## E2 · 慢时钟挂错了 API

| 位置 | 原文 | 应为 |
|---|---|---|
| §12.2 关键挂载点 | 慢时钟 → `ctx.schedule` / timer | 慢时钟 → **`ctx.interval`**（`cordis-plugin-timer`，fiber 绑定） |

**依据**：`dsh-schedule` 是**会话级定时消息投递**（绑定调用者会话、经 `resolveAgent + followup`
投递、依赖 Web Session controller），每一跳都会变成给用户的一条消息。
见 [ADR-0004](../adr/0004-slow-clock-timer.md) 与 [dsh-api-notes §5](../dsh-api-notes.md)。

---

## E3 · `Mind → worker` 的拓扑不成立

| 位置 | 原文 | 应为 |
|---|---|---|
| §4.2 拓扑表 / §4.3.7 | `Mind` 派短命子代理（worker） | `solaris-hand` 是**会话级**；子代理只能在**她正在说话的回合里**派 |

**依据**：`ctx.subagents.startActivation()` 要求"exact live parent agent"
（`dsh-subagent/lib/index.js:3045`，否则 `UNAUTHORIZED`）。
宿主级本体不能凭空派活。
见 [REVIEW G3](../REVIEW.md) 与 [dsh-api-notes §4](../dsh-api-notes.md)。

**顺带**：这不是缺陷，改写成设定更好——
**她只能在说话的时候动手。幕外可以读、可以想，不能用手。**

---

## E4 · "她的一天"不能编

| 位置 | 原文 | 应为 |
|---|---|---|
| §6.1 | 「这两句**不需要是真的**，但必须有具体性」 | 允许**计划**，不允许**声称做过** |

**依据**：与 §6.9「不补算生活」和 `core.md`「我不骗我爸」直接冲突。

**落地**：

1. `core.md` 增加一条否定式：「**我没做过的事，我不说做过。**」
2. `tick` 事件必须带可读的 `what` 字段。
3. 她说的任何"我做了 X"，必须在 `log/` 里指得到一条 tick；audit 每日抽查。

见 [open-questions Q7](../open-questions.md)。

---

## 尚未修订、但已知有偏差的

| 位置 | 问题 | 处理 |
|---|---|---|
| §12.2「待确认的两处」 | 回合计钩与宿主级注册 | 已确认，见 [dsh-api-notes §6.2 / §1](../dsh-api-notes.md) |
| §12.6 不用 `dsh-persona` | 理由不完整（还因为它是 scope-only） | 结论不变，理由补在 api-notes §2.4 |
| §8.2 embedding 距离 | DSH 无 embedding | 改由云 embedding 提供（ADR-0009），指标仍建议换成分布类指标 |
| §5.3 原则账簿 | 她写坏原则怎么办 | 见 [REVIEW G14](../REVIEW.md) |
| §13 开放问题 | 缺"继承"与"她的一天" | 已并入 [open-questions](../open-questions.md) |
