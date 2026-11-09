# Ontology 设计（轻量）

调研见 [ontology-research.md](ontology-research.md)。这里只定我们能落地的部分。

## 1. 分层

```
L0 events.ndjson      原始记录（唯一真相，只追加，永不改）
L1 graph/             从 L0 派生的图（可随时重建）
L2 rules.md           行为约束（她自己的规则）
L3 core.md            宪法（她爸写的，不可自动修改）
```

图是**派生**的：删了能重建，坏了能重算。原始记录才是家底。

## 2. Schema

```jsonc
// memory/graph/schema.json
{
  "version": 1,
  "entities": {
    "person":  { "attrs": ["name", "relation"] },
    "work":    { "attrs": ["title", "kind", "platform"] },   // 视频/游戏/书
    "topic":   { "attrs": ["name", "status"] },               // 概念、搞不明白的事
    "event":   { "attrs": ["verb", "at"] },                   // 看过/说过/做过
    "place":   { "attrs": ["name"] }
  },
  "relations": {
    "看过":     { "from": "person", "to": "work" },
    "想知道":   { "from": "person", "to": "topic" },
    "属于":     { "from": "work",   "to": "work" },
    "是角色于": { "from": "topic",  "to": "work" },
    "对我说":   { "from": "person", "to": "person" },
    "发生在":   { "from": "event",  "to": "place" }
  }
}
```

**抽取只许用白名单里的类型和关系**（Neo4j schema-guided extraction 的做法）。
越界就不存——宁可少，不要乱。

## 3. 存法

```
memory/graph/nodes.jsonl
  {"id":"n:work:影之刃零","type":"work","name":"影之刃零","attrs":{"kind":"game"},
   "valid_from":"2026-11-08T09:00:00Z","valid_to":null,"source":"ep:..."}

memory/graph/edges.jsonl
  {"from":"n:person:father","rel":"对我说","to":"n:event:...","when":"2026-11-08T13:44:00Z",
   "valid_from":"2026-11-08T13:44:00Z","valid_to":null,"source":"ep:..."}
```

**边带有效期**（Zep 的双时间轴）：
`爸 --在--> 玩游戏` 在爸关掉游戏后 `valid_to` 被填上，不删。
她知道"那会儿他在玩"，而不是"他现在在玩"。

## 4. 怎么建

| 来源 | 方式 | 成本 |
|---|---|---|
| `watched` 事件 | 确定性：`她 --看过--> work` | 0 |
| `wished` 事件 | 确定性：`她 --想知道--> topic`（status=未解） | 0 |
| 对话线程 | 确定性：thread → person 节点 | 0 |
| 观察（在用什么） | 确定性：`person --在--> work/place`，注意有效期 | 0 |
| 新名词/角色/因果 | LLM 抽取，**受 schema 约束**，一次一条 | 有成本 |

抽取时机：**写入后异步**，不是查询时。抽不出来就算了——不缺这一条。

## 5. 怎么取

```
问："你还记得左殇吗"
  1. 找实体：左殇（topic）
  2. 1 跳：左殇 --是角色于--> 影之刃零
  3. 2 跳：影之刃零 --属于--> …；她 --看过--> 《真龙 boss战》
  4. 输出：事实（带时间）+ 关联（谁和谁什么关系）
```

**给她的是"一小块图"，不是一堆句子。**

全局问题（"我最近在关心什么"）用另一路：
未解 topic + 最近 7 天的 work 聚合，不搞社区聚类。

## 6. 规则层

`rules.md` 跟 `principles.md` 分开：

- `principles.md`：她相信什么（"帮忙不等于替人决定"）
- `rules.md`：什么情况该怎么做（"爸不在超过 2 小时，可以自己看 B站"）

规则带来源：要么她写的（`<记下>`），要么爸定的。
**我们只提供事实和触发条件，不替她执行规则。**

## 7. 分期

1. schema + 确定性派生（零成本，先把图立起来）
2. 检索走图（命中实体 → 1~2 跳）
3. 受约束的 LLM 抽取（新名词出现时才跑）
4. 全局聚合（未解问题 + 主题）
