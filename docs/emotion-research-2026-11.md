# 三个情绪引擎调研（可不可以直接用）

2026-11-10。三个开源项目：affectus / SentiCore / openfeelz。

## 一句话结论

| 项目 | 语言/许可 | 能不能用 | 最值得偷的 |
|---|---|---|---|
| **affectus** | Go / MIT | 不能直接用（Go 二进制 + Unix 锁） | **接口形态**：show / feel / tick 三件套，MCP |
| **SentiCore** | Python / **AGPLv3** | **不能抄代码**（传染性许可） | 想法：interlocking、baseline drift |
| **openfeelz** | TS / **MIT** | **最接近能用** | **OCEAN 性格 → 衰减/基线**、rumination、分类钩子 |

## 一、affectus（最干净的接口设计）

[仓库](https://github.com/n-yokomachi/affectus)

**模型**：Plutchik 八轴（joy/sorrow/acceptance/disgust/fear/anger/surprise/expectancy），
每轴 0..1，指数衰减回基线。也内置 Russell 两轴、OCC 22 情绪、Barrett 建构情绪。

**两个循环**（这点很关键）：

```
对话循环  每轮 agent 跑 show 读当前向量 → 按 Plutchik 轮解读 → 回复 → feel 报告本轮影响
后台循环  cron 跑 tick，让情绪在她没说话时也自己漂
```

**命令**：`init / show / get / feel / tick / reset / recall / remember / mcp / viz`

**我们该偷的**：
- ✅ **接口形态**：状态读、事件写、时间推——三件事分开。我们的状态机可以照这个切
- ✅ **tick 由外部定时器推**，不是绑在对话里（我们现在就是这样的）
- ✅ **MCP**：以后她要是接别的宿主，这套能直接当工具用
- ⚠️ **`feel` 是自报**：agent 自己写"我这轮涨了多少"。我们禁止她自己改绝对数值，
  但可以让 LLM 报**事件评估**（哪类事件、多大强度），这跟 affectus 的 `feel` 是一回事
- ✅ **viz**：本地网页看情绪漂移，调试很有用

**不能用**：Go 二进制、Unix 文件锁（Windows 不行）。

## 二、SentiCore（想法多，但许可有毒）

[仓库](https://github.com/chuchuyei/SentiCore)

**模型**：30 维（Cowen & Keltner 2017 语义空间 + OCC），带：

- **Emotion Interlocking**：快乐会放大别的、愤怒会压制别的（维度间耦合）
- **Time Decay**：λ 可调
- **Personality Drift**：基线会随经历缓慢漂移（享乐适应）
- **Behavior Tendency**：情绪 → 行为倾向（Lazarus 的 appraisal 理论）

**我们该偷的**：
- ✅ **Interlocking 矩阵**：我们只做了三四条耦合（焦虑→烦躁），它做成矩阵更完整
- ✅ **Baseline drift**：长期经历改变"平时是什么样"——这个我们没有
- ✅ **Behavior tendency**：情绪不只是数字，还带行为倾向

**不能用**：
- ⚠️ **AGPLv3**：任何代码嵌进来，整个服务都得开源。私用不追究，但**一行代码都别抄**
- 30 维对我们太多：她的行为只有十几种，30 维大部分永远不动

## 三、openfeelz（最接近可直接用）

[仓库](https://github.com/trianglegrrl/openfeelz) · MIT · TS · Node ≥22

**模型**：PAD（愉悦/唤醒/支配）+ Connection/Curiosity/Energy/Trust + Ekman 六情绪，
**OCEAN 大五人格影响基线、衰减率、反应强度**。

**三个我们缺的机制**：

**① Rumination（反刍）**
```
强度超过阈值 → 这条情绪挂起，之后几轮持续影响状态
```
**这正是"她一直想着那句话"的机制。** 我们现在只有衰减，没有"挂起"。

**② Goal-aware modulation**
人格推断出的目标会放大相关情绪（想亲近 → 相关事件放大）。

**③ agent_end 分类钩子**
```
每轮结束 → LLM 分类用户和 agent 消息里的情绪 → 映射成维度变化 → 存盘
```
**这就是我们说的"混合评估"**，它已经跑通了。

**我们该偷的**：
- ✅ **OCEAN → 基线/衰减/强度** 的映射（比我们手写的四个系数更系统）
- ✅ **Rumination 队列**
- ✅ **分类在 agent_end 做**（不阻塞回复）
- ✅ **MIT**：model 层的实现可以参考甚至移植

**不能直接用**：它是 OpenClaw 插件（hook 体系不同），但 model/ 目录的逻辑是独立的。

## 四、我们怎么改

对照我们已有的设计：

| 我们已有 | 该补什么 | 从谁那儿 |
|---|---|---|
| 六维 + 衰减 + 反馈回路 | Interlocking 矩阵 | SentiCore 的想法 |
| 性格系数（依恋/敏感/压抑/安全） | **换成 OCEAN 五维映射**，更系统 | openfeelz |
| 事件表 | LLM 分类钩子（agent_end） | openfeelz |
| 无 | **Rumination（挂起未消的情绪）** | openfeelz |
| 无 | **Baseline drift（长期漂移）** | SentiCore |
| `<状态>` 自报 | **删掉**，改成事件评估 | — |

### 建议顺序

1. **先做 rumination + agent_end 分类**（openfeelz 的路子，MIT，最直接）
2. **性格系数换 OCEAN 映射**（五个维度 → 基线/衰减/强度）
3. **Interlocking 矩阵**（从我们的三四条扩成矩阵）
4. Baseline drift 放最后（它改变的是"她是谁都基线"，影响大）

### 一条判断

**不要引入它们的运行时**（Go 二进制 / Python 服务 / OpenClaw 插件）。
我们要的是**模型和接口形态**，实现留在我们自己的纯函数里——
这样才可测、可移植、不被许可绑住。
