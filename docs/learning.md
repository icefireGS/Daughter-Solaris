# 记住 ≠ 学会

她现在的记忆只到"发生过什么"，没有"我学会了什么"。
**这是两个不同的东西**：前者是 episodic memory，后者是 procedural / semantic memory。

## 一、论文

### Reflexion（2023）
[arXiv:2303.11366](https://arxiv.org/abs/2303.11366)

- 失败之后让模型写一段"我为什么失败"，存进 episodic buffer，**下次任务先读它**
- 不更新权重，靠"语言强化"——记在文字里
- 效果：HumanEval、AlfWorld 上显著提升

**对她有用**：她做事没做好，不该只是"知道没做成"，而是留一条**可复用的教训**。

### Voyager（2023）
[Voyager 论文](https://huggingface.co/datasets/Sivachandran5710/LiveMCPBench/blob/main/tasks/pdf/embodied_ai_papers/Voyager,%20An%20Open-Ended%20Embodied%20Agent%20with%20Large%20Language%20Models,%20Guanzhi%20Wang%20et%20al.,%202023,%20v2.pdf)

- 三个部件：自动课程、**技能库**、迭代提示
- 技能是**可执行代码**，验证过才入库；下次遇到类似任务直接检索复用
- 核心：**技能库随用随长**，不是每次从零写

**对她有用**：B站怎么搜、怎么翻账本、怎么写日记——这些是技能，不该每次现想。

### Generative Agents（2023）
[论文](https://dlnext.acm.org/doi/fullHtml/10.1145/3586183.3606763)

- memory stream 每条带 **importance / recency / relevance** 三个分数
- **reflection**：定期把零散记忆归纳成更高层的"认知"，存回记忆流
- 这是"记住"到"学会"的那一步：**归纳**

**对她有用**：她每晚写日记，现在只是流水；应该产出"我发现自己……"这种认知。

### ExpeL（2023）
[ExpeL](https://huggingface.co/datasets/quantellence/srb-data/blob/main/datasets/public_ai_memory/papers/04_expel.md)

- 从**成功和失败**的轨迹里抽跨任务的 insight
- insight 是自然语言规则，比如"这类任务先检查 X"

### Lifelong Learning of LLM Agents 路线图（2025）
[arXiv:2501.07278](https://export.arxiv.org/abs/2501.07278)

- 把持续学习拆成：知识积累、技能获得、记忆管理、自我改进

### Anthropic Agent Skills（2025）
[官方文档](https://platform.claude.com/docs/zh-CN/agents-and-tools/agent-skills/overview)

- 技能是**文件夹里的文件**（SKILL.md + 脚本 + 资源）
- **渐进披露**：先给名字和一句描述，需要时才读全文
- 这是生产上跑得通的技能库形态——**正好适合"她的家是一个文件夹"**

## 二、结论：三层

```
L1 事实    我 11-08 看了《真龙 boss 战》          events.ndjson
L2 认知    我发现我喜欢看打 boss 的片子            reflections/
L3 技能    想知道 B站 有没有 X → 先热榜再搜再来回看   skills/*.md
```

**"学会"的标志是 L3 有东西，而不是 L1 变多。**

## 三、怎么长出来（不是灌进去）

| 步骤 | 触发 | 产出 |
|---|---|---|
| **归纳** | 每晚写日记时 | reflections：从当天记录里抽出 0-2 条"我发现…" |
| **提炼技能** | 同一类事做过 ≥3 次且成功 | skills：一条可复用的做法，带触发条件 |
| **失效** | 技能连续 3 次没用或失败 | 标记冷却，不删——她可以重新捡起来 |

**规则：技能是她自己归纳的，不是我们塞的。** 我们只给"你做过 3 次"这个事实。

## 四、跟 ontology 的关系

- ontology 管 **L1 的概念和关系**（谁是什么、什么属于什么）
- 学习管 **L2/L3**（认知、技能）
- 两者共享同一份事实，不重复存

技能库用 Anthropic 那种文件形态：

```
skills/
  bili-search/
    SKILL.md      什么时候用 + 怎么做（她自己的话）
  recall-ledger/
    SKILL.md
```

**渐进披露**：系统提示里只放"名字 + 一句触发条件"，她要用了才读全文。
这样技能再多也不会把提示词撑爆。

## 五、分期

1. reflections：日记之后抽"我发现…"，存 `reflections.jsonl`
2. 技能文件：`skills/<name>/SKILL.md`，先只读不写
3. 自动提炼：同类任务 ≥3 次成功 → 生成候选技能，**她自己确认才入库**
4. 技能调用：提示里只给索引，她写 `<用>bili-search</用>` 才读全文
