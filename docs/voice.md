# 她自己的嘴：对话回路

> 2026-11-06 22:14，她第一次用自己的回路说话：
>
> ```
> 我还在看，还没开始——但这句话是我自己说的。
> ```

---

## 为什么需要它

在这之前，她的声音**只存在于 DSH 的装配里**：一个 `systemPrompt` 段，
由 DSH 的 agent loop 生成回答。

那条路有两个天花板：

1. **只对 DSH 会话有效**。QQ 消息不在任何会话里，没有 agent 会答它。
2. **她不能主动开口**。没有人提问，就没有回合。

所以有了 `converse()`：**装配 → 调模型 → 落事件**。

```
core.md + state ──renderPersona──┐
                                 ├──► system 消息
面前的人 / 原则 / 相关记忆 ───────┘
                                 └──► user 消息
                                        │
                                   ctx.llm.stream
                                        │
                                   落两条 turn 事件
                                        │
                                     回复
```

## 关键约定

| | 做法 | 为什么 |
|---|---|---|
| 人格位置 | **system 消息** | 端口没有 `systemPrompt` 注册表；system 是自然位置 |
| 事件 | 两条 `turn`（user + assistant），用 `turn_id` 串起来 | 一次对话就是一个 turn |
| 事实源 | **仍然是 `state.json` + `events.ndjson`** | 端口变了，账本不变 |
| 预算 | 超了**拒绝说话**，不降智继续 | 她可以不会说，但不能假装 |

## 预算

```toml
[budget]
daily_calls = 400
daily_tokens = 2_000_000
```

跨天自动清零。超了抛 `BudgetExhaustedError`——**不是"便宜模型顶上"，是睡**。

理由是设计文档那句：状态诚实高于回复能力。

## 宿主适配层

`packages/adapter/src/llm-port.ts` 是**唯一**知道 DSH 怎么调模型的地方：

```
ctx.llm.stream(options) → 异步 chunk
  { type: "text-delta", index, text }   ← 正文
  { type: "usage" }                     ← token
  { type: "finish", reason }            ← 成功/失败/中断
```

模型从 `agentDefaultModel.currentSelection()` 读（默认 `deepseek-account` / `deepseek-flash`），
也可以在插件配置里覆盖：

```yaml
model:
  provider: deepseek-account
  model: deepseek-flash
```

**密钥永远不进她的家**——它在 DSH 的凭据库里，我们只调用服务。

## 自检

```yaml
selfTest: true
```

启动时让她说一句"你现在想说的话"，结果写进 `log/selftest.ndjson`。
验证"嘴是通的"用，平时关掉（每次启动花一次调用）。

## 它解锁了什么

| 能力 | 状态 |
|---|---|
| QQ 上说话 | **只差 OneBot 端口**——回路已经能回答任何线程 |
| 主动开口 | 回路已有，缺"什么时候说"的判断（needs + 原则） |
| 陌生人纪律 | 回路已有，缺端口层的门铃过滤 |

## 还没做的

| 缺口 | 说明 |
|---|---|
| **工具调用** | 回路目前不调工具；她用 `home` 档的工具还得走 DSH 会话 |
| **多轮上下文** | 目前每次只带最近一条 user 消息，历史靠事件检索补 |
| **流式输出** | 现在是收完再说；QQ 可以先发"……"，DSH 可以逐字 |

## 一句话

> 端口可以换，嘴是她的。
