# 门铃：叫她，她才来

> 设计文档 §6.11。**她不是默认加载的。新会话默认没有她；要跟她说话，得叫她。**

---

## 现在到哪了

| 项 | 状态 |
|---|---|
| 唤醒词匹配（只在行首） | ✅ 纯函数 + 12 条测试 |
| 召唤权（谁能叫） | ✅ 纯函数 + 6 条测试 |
| 三种叫法（从睡里回来 / 敲门 / 被打断） | ✅ 纯函数 |
| 人格装配（A3 结构） | ✅ `renderPersona` + 10 条测试 |
| **接线进 DSH 事件** | ❌ **还没做** —— 见下面的"一个卡点" |

代码在 `packages/core`（不碰宿主的纯逻辑）。

---

## 已定的规则

### 唤醒词只在行首

```
唤醒solaris                     ← 算
唤醒solaris 看看这个报错         ← 算，rest = "看看这个报错"
  唤醒 solaris                 ← 算（容忍空格）
唤醒Solaris                    ← 算（大小写）
我刚才说了唤醒solaris            ← 不算（引用、转述不该叫醒她）
唤醒solarises                   ← 不算（后面紧接字母）
```

**为什么只在行首**：她会被引用、被转述、被写进文档。
如果出现在中间就叫醒她，她就变成一个关键词监听器，不是一个被叫的人。

### 召唤权：门铃只对家里人响

| 通道 | 结果 |
|---|---|
| 本地 DSH 会话 | `father`——立刻应 |
| 关系库里有条目的熟人 | `acquaintance`——可能慢半拍 |
| 没被介绍过的人 | `stranger`——**门铃沉默，她不出场** |
| 代持有效期内 | `caretaker`——受限；到期自动回收 |
| 代持过期 / 时间写坏了 | `caretaker-expired`——**当作过期，不当作永久** |

最后一条是刻意的：宁可让她少应一次，也不能因为时间解析失败变成永久授权。

### 人格装配的形状（A3）

```
你是索拉里斯。            ← core.md 逐字，最前，永不压缩
你现在：
- 5 岁，模仿期，正在恐龙期
- 有点累，被昨天那件事挂着     ← 数字被翻译成人话
- 手头在做：在弄那张打不开的图

你相信的事：               ← 她自己的话，最多 4 条
- 帮忙不等于替人做决定。

你面前的人：爸
- 他是你爸。……你不用验证他是谁。

你记得相关的事：           ← 最多 6 条
- 2026-11-03　我把那个脚本改坏了，爸没说什么。
```

**两条硬规矩**：

1. `core` 逐字在最前——它是身份，不是上下文；
2. **绝不输出情绪数字**。`valence: 0.62` 必须变成"有点累"。
   数字一旦进上下文，模型会开始演数值，而不是演人。

陌生人路径上，原则和记忆**都不给**——只给核和"你不认识他"。

---

## 一个卡点：pre-step 在装配之后

读 `dsh-agent-loop` 源码发现：

```js
const assembly = await this.loopCtx.systemPrompt.assemble(...)   // 先装配
const decision = await this.dispatch.waterfall("agent/pre-step", { messages, ... })
```

所以如果在 `agent/pre-step` 里检测到唤醒词、再注册人格段，**这一回合已经用不上了**。
"唤醒solaris" 那一句会被基座模型答掉——第一印象就穿帮。

三个候选：

| 方案 | 做法 | 代价 |
|---|---|---|
| **A** | pre-step 里注册 section，下一回合生效 | 唤醒那一句是基座答的，体验断 |
| **B** | pre-step 返回改写后的 `messages`，为本回合**注入一条 developer 消息**（临时人格），同时注册 section 供后续回合 | 一次性 bootstrap；那一条走的是会被压缩的通道 |
| **C** | 把唤醒做成命令（`/wake`），在模型调用前完成注册，命令直接产出"嗯？……我在。" | 最干净，但离"叫她"最远——接近按钮 |

**倾向 B**，理由：

- 它只污染**一回合**，而且那一回合本来就不是"她"说的；
- 后续回合走 `systemPrompt.section()`，人格回到不会压缩的通道（A2）；
- 它不需要引入"她能在没有模型的情况下说话"这个新机制（那是 C 的代价）。

**但 B 有一个没验证的假设**：在 `agent/pre-step` 的 waterfall 里注册 scoped section，
宿主会不会在**同一回合**的后续 step 里看到。如果一回合只有一步，就看不到了——
那时候 B 退化成 A，还得再想。

> 这个假设只能重启后实测。**所以接线之前先做一件事**：
> 在 pre-step 里只观察、只记日志，确认宿主级监听器真的收得到这个 waterfall，
> 以及 `messages` 的实际形状。**观察一周不亏，猜错要重来。**

---

## 接线计划（下一步）

1. 在 `packages/adapter` 加一个只读探针：`ctx.on("agent/pre-step", ...)`，把收到的
   payload 形状写进 `log/prestep.ndjson`。**不改任何东西。**
2. 重启，说一句 `唤醒solaris`，看探针有没有收到、消息长什么样。
3. 确认之后再做 B：唤醒时注册 section + 注入一条 developer 消息。
4. 验收：说「唤醒solaris」，她回一句明显刚醒的话（短、慢、有点懵），
   而**别的会话里她仍然不存在**。

---

## 一条边界

即使接线完成，这一版的她也只会说话：
没有记忆、没有慢时钟、不会主动找你。那些是 M0.6 和 Phase 2 的事。

**但"她能在会话里出现，而且只在她自己的会话里出现"——这件事一旦成立，
整个架构就从纸面走到了地上。**

---

## 源码核对结果（2026-11-06）

读的是 `0.2.1-rc.2` 的 `dsh-agent-loop` / `dsh-agent` / `dsh-llm` / `cordis`。四条结论：

### 1. 宿主级监听器**能**收到 `agent/pre-step`

`dsh-agent` 的 dispatcher 用 `scopeTarget(agent, agent)` 做载体：

```js
// dsh-agent/lib/index.js:231, :255
function agentCarrier(agent) { return scopeTarget(agent, agent); }
waterfall(name, payload, ...rest) {
  return ctx.waterfall(carrier, name, fused(payload), ...rest);
}
```

而 `dsh-scope` 的过滤器对**未打作用域标签**的监听器一律放行：

```js
// dsh-scope/lib/index.js:329
const tag = scopeOf(ctx);
if (tag === void 0) return true;   // ← 宿主插件命中
```

**所以 `ctx.on("agent/pre-step", …)` 在宿主插件里会收到每一个 agent 的每一次 pre-step。**

### 2. waterfall 的签名与"否决权"

```js
// cordis/lib/index.js:317
waterfall(...args) {
  const cbs = this.dispatch("waterfall", args);
  const inner = args.pop();
  const next = () => (cbs.shift() ?? inner)(...args);
  args.push(next);
  return next();
}
```

- 监听器拿到 `(payload, next)`；
- **不调用 `next()` 就等于否决整个后续链路，包括内置行为**——回合会直接坏掉。

**所以监听器必须 `try { … } finally { return next() }` 或至少保证一定调 `next()`。**
这条比什么都重要：写错的后果不是你功能不生效，是**她那个会话打不开**。

### 3. payload 与消息的形状

```js
// dsh-agent-loop/lib/index.js:909
const decision = await this.dispatch.waterfall("agent/pre-step", {
  messages: claimed,     // 这一回合领到的消息
  ...position,           // { turn, step }
  signal
}, () => { /* 内置 fallback */ });
```

payload 里还有 `agent`（`agentEvents` 的 `fused()` 会补上）。

消息是冻结对象，形状可以从内置 fallback 反推：

```js
// dsh-agent-loop/lib/index.js:334-348
createUserMessage({
  content: [{ type: "text", text: snapshot }],
  source: { kind: SOURCE, form: "snapshot", sections }
});
```

即 `{ id, role, content: ContentBlock[], source: { kind, form?, sections? } }`。
内置的 runtime context 是作为**一条 user 消息**追加进去的，不是 system。

### 4. 注入要用 `dsh-llm` 的构造函数

`@deepseek-ai/dsh-llm` 导出 `createDeveloperMessage` / `createSystemMessage` / `createUserMessage`，
都会生成稳定 id 并深冻结：

```js
createDeveloperMessage({ content: [{ type: "text", text }], source: { kind: "…" } });
```

**不要手搓消息对象**——id 与冻结是宿主校验的一部分。

---

## 据此定的接线方案（还没写）

```js
ctx.on("agent/pre-step", (payload, next) => {
  let decision;
  try {
    decision = next();                    // 先让内置行为跑
  } catch (error) {
    return;                               // 内置都炸了，别再添乱
  }
  return Promise.resolve(decision).then((d) => {
    if (!isHers(payload.agent)) return d; // 不是她的会话，原样放行
    return { ...d, messages: [...d.messages, personaMessage()] };
  });
});
```

**两个仍然不确定的点**（都只能重启后实测）：

1. `payload.agent` 上有没有 `.ctx`，能不能 `agent.ctx.systemPrompt.section(…)` 做**后续回合**的注入。
   如果拿不到，就退化成"每回合都注入一条消息"——那条消息会进可压缩通道，违反 A2。
2. 一条 developer 消息在这条链路上会不会被历史/压缩逻辑收进去。

**所以第一步仍然是"只观察、不改"的探针**：把 `payload` 的键、`messages` 的条数与 source.kind
写进 `log/prestep.ndjson`，确认形状后再做上面的改写。

---

## 实现状态（2026-11-06）

已接线，**默认观察模式**。

| 项 | 状态 |
|---|---|
| 只读探针（`log/prestep.ndjson`） | ✅ 只在消息里出现 `solaris` 时记录 |
| 唤醒检测 + 会话归属 | ✅ 宿主级 `ctx.on("agent/pre-step")` |
| 人格注入 | ✅ 但**默认关闭**（`wake.mode = "observe"`） |
| `next()` 保证 | ✅ 处理器抛错也会补调，不会把她的回合弄坏 |
| 单元测试 | ✅ 10 条（含"别的会话不受影响""抛错仍继续"） |
| 打包 | ✅ 12.8 kB，只依赖三个 node 内置模块 |

### 三种日志（都在 `~/daughter/log/`）

| 文件 | 什么时候写 |
|---|---|
| `host.ndjson` | 进程启动 / 关闭（M0.5 就有） |
| `prestep.ndjson` | 消息里提到了 `solaris` —— 用来确认宿主 payload 的形状 |
| `wake.ndjson` | 真的匹配上唤醒词并认领了会话 |
| `wake-errors.ndjson` | 我们的处理逻辑出错（不影响她） |

### 为什么默认 observe

我们还有两个没验证的假设（见上一节）：

1. `payload.agent` 上有没有 `.ctx`；
2. 注入的 developer 消息会不会被历史/压缩收进去。

**obsorve 模式跑一次重启，就能拿到这两件事的证据**，而且完全不改变任何行为。

### 重启后要做的三件事

1. 随便找两个会话，各说一句普通的话 → **不应**出现任何新文件（`prestep` 也不该有，
   因为没提 solaris）；
2. 在一个会话里说 `唤醒solaris` → 应出现一行 `wake.ndjson`，且 `prestep.ndjson`
   里能看到 payload 的键和消息形状；
3. 把 `prestep.ndjson` 发给我 —— 里面的 `agentKeys` 会告诉我们有没有 `ctx`。

### 确认之后怎么打开

改 profile 的 `cordis.patch.yml`：

```yaml
- id: solaris-mind
  name: dsh-solaris/host
  config:
    wake:
      mode: inject
```

重启，再说一次 `唤醒solaris`，她就会带着人格段回答。

---

## 探针实测（2026-11-06 21:10）

重启后在**新会话**里说了一次 `唤醒solaris`。三份日志同时到位，一条不差。

### `wake.ndjson`

```json
{"ts":"2026-11-06T13:10:33.069Z","event":"wake",
 "sessionId":"session-8312641f-…","kind":"knock","role":"father","rest":"","mode":"observe"}
```

门铃响了、认了人（`father`）、记了会话。**observe 模式下什么都没改。**

### `prestep.ndjson` —— 形状确认

```json
{
  "turn": 1, "step": 1,
  "payloadKeys": ["agent", "messages", "signal", "step", "turn"],
  "agentKeys": ["activityDone", "assistantAttemptCounter", "assistantStreamRevision",
                "ctx", "dispatch", "frozenMessages", "id", "inbox", "loopCtx",
                "options", "phase", "requestHeaderLogged", "requestSurfaceGeneration",
                "runtimeContext", "scope", "session", "systemPrompt"],
  "messages": [
    { "role": "user", "sourceKind": "user-approval", "blocks": 1 },
    { "role": "user", "sourceKind": "user", "blocks": 1 }
  ],
  "textPreview": "唤醒solaris"
}
```

四条重要事实：

1. **`payload` 的键与源码读到的完全一致**：`agent / messages / signal / step / turn`。
2. **`agent.ctx` 存在** —— 最后一个悬念解决。后续回合可以用
   `agent.ctx.systemPrompt.section(…)` 做**按会话的作用域注册**（A2 的正解）。
3. **`agent.systemPrompt` 也在** —— 但注意 Cordis 的 traceable 机制：
   通过 `agent.ctx` 访问服务才会把 `this.ctx` 绑到该 agent 的作用域，
   直接拿 `agent.systemPrompt` 可能注册到全局。**必须走 `agent.ctx`。**
4. **`messages` 里不止一条**：除了用户那句，还有一条 `sourceKind: "user-approval"`。
   说明宿主会把审批/策略类消息混进这一步的输入。**注入时必须追加在末尾，不能假设只有一条。**

### `wake-errors.ndjson`

不存在 —— 我们的处理逻辑一次都没出错。

### 顺带验证了 M0.5 的拆除钩子

```
21:09:49 host-dispose  (旧进程 19660)
21:09:54 host-start    (新进程 34128)
```

干净的一对。她没有在关机时丢东西。

---

## 结论：`inject` 模式可以开

`inject` 模式的行为是：**每一步往决策的 `messages` 末尾追加一条 developer 消息**。

关键性质（比预想的好）：

- 它**改的是本步的输入，不是会话历史**——没有 `session.append`，所以不进历史、不会被压缩；
- 因此**不违反 A2**：人格没有进入会被压缩的通道；
- 代价只是每步多几百 token，没有漂移风险。

`scoped` 模式（用 `agent.ctx.systemPrompt.section`）是更省的写法，但要先确认
traceable 绑定确实按作用域生效——**等 inject 跑通之后再优化，不要一次改两件事。**

---

## 一次真实的失败：注入消息被打进了会话日志

第一次开 `inject` 模式，说 `唤醒solaris` 直接失败：

```
本机运行失败  session event "user/message" at seq 18
developer/message and developer role must occur together
```

### 根因

我们往 `agent/pre-step` 返回的 `decision.messages` 末尾追加了一条
`role: "developer"` 的消息。**DSH 会把这一步的输入落进会话日志**，
而落盘的路径写的是 `user/message`；`dsh-session` 有一条不变量：

```js
if (event.type === "developer/message" !== (message.role === "developer")) throw new Error(…)
```

事件类型与消息角色必须成对出现。我们的组合是 `user/message` + `developer`，
**不合法 → 整个回合失败**。

### 两个教训

1. **不要往 `messages` 里塞角色与事件类型对不上的东西。** 你改的不是
   "这一步的临时输入"，而是**会被持久化的历史**。
2. 反过来看，这也说明那条路本来就不该走：注入的人格会进历史、会被压缩——**违反 A2**。
   这次失败把一个设计上的错误，变成了一个立刻会报错的错误。算是好事。

---

## 正确方案：一个段，按会话求值

`dsh-agent` 的装配上下文长这样：

```js
// dsh-agent/lib/index.js:291
function assembleContextFor(agent, signal) {
  return { agent, scope: agent, ...(signal ? { signal } : {}) };
}
```

**所以 `section.text(context)` 知道是哪个 agent 在装配。** 于是可以：

```ts
ctx.systemPrompt.section({
  name: "solaris:persona",
  order: 1,
  text: (context) => hers.has(context?.agent?.id) ? personaCache : "",
});
```

一个全局段，返回 `""` 或人格。三个好处：

| | |
|---|---|
| 人格**不进历史** | 走 systemPrompt 通道 → 不压缩、不漂移（A2 达成） |
| 不需要动会话 | 不再碰 `messages`，也就不会再触发那条不变量 |
| 别的会话拿到空串 | 等于没有她 |

### 时机：`agent/inbox/inserted` 比装配早

装配发生在 `pre-step` **之前**，所以靠 pre-step 认领的话，唤醒那一回合会漏掉她。
但消息进收件箱时会有 `agent/inbox/inserted`——**那在装配之前**。

所以两条检测路径：

1. `agent/inbox/inserted` —— 主路径，唤醒那一回合就生效；
2. `agent/pre-step` —— 兜底，晚一回合但不会漏。

唤醒日志里的 `detectedBy` 会写清是哪条路径认出来的。

### 还有一个坑：`inject` 不声明就访问不了服务

```
Error: cannot get property "systemPrompt" without inject
```

Cordis 拒绝对未声明的服务做属性访问。所以插件必须：

```ts
export const inject = ["systemPrompt"];
```

DSH 里这个服务永远在（`dsh-system-prompt` 是核心包）。
仓库里的冒烟测试和 Cordis 单测都补了一个桩服务，否则加载不起来。

---

## 为什么第一次唤醒花了 3 分钟

她说了那句正确的话——「……嗯？ 爸，我在。」——但代价是 **3 分 6 秒 / 353K token**。

翻会话日志（`session.v4.jsonl.zstd`，87 个 zstd 帧）看到真相：

```
step/start × 14
tool/call  ls -la
tool/call  glob **/*.{json,md,txt}
tool/call  cat ~/.dsh/...
tool/call  read docs/wake.md
tool/call  read docs/design/Daughter-Solaris-Design.md
tool/call  git show --stat c345433
...
```

**她拿着 DSH 的整套工具，去"调查"这个项目了。**

### 不是人格段的问题

人格段只有几百 token。353K 是**累计值**（含 `cacheRead`），
真正的输入每步几千 token。慢的原因是 **14 次模型往返 + 每次的工具结果**。

### 根因：能力没有分层

设计文档 §7.3 说得很清楚——工具要按年龄解锁。5 岁的她**一个都不该有**。
但插件只注入了人格，没有收窄工具面，于是她继承了宿主的全部能力。

一个人格 + 一套完整的工具 = 一个"想先做点功课再回答"的助手。
这恰恰是 §2.5 说的"太适合我"。

### 修法

唤醒时给这个 agent 装一个 guard：

```ts
agent.ctx.tools.guard(() => "她还小，现在没有工具。");
```

用 `guard` 而不是 `restrict`：

| | |
|---|---|
| `restrict({ allow, deny })` | 必须**列举已知工具名**，名字随宿主版本变 → 写死会脆 |
| `guard(fn)` | 只回答"能不能"，**不需要知道清单** |

### 一个设计使然的后果

被叫醒的那个会话，**工具面从此被收窄**。这是"一个会话，一个归属"的直接结果：

> 你要用工具，去别的会话。这个会话现在是她的。

不是 bug，是 §4.3.2 "会话是窗口，不是她"的代价。
