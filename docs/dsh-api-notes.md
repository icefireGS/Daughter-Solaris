# DSH 接口事实核对

> **这份文档是"动手时照抄"的那一份。**
> 它记录的是**读源码得到的**事实，不是文档描述、不是推测。
>
> - 核对对象：`@deepseek-ai/dsh@0.2.1-rc.2`（`D:\DSH\resources\app.asar` 内，306 个 `@deepseek-ai/*` 包）
> - 核对方式：解包 asar，读各包 `lib/index.js` 与 `README.zh.md`
> - 核对日期：2026-11-06
> - 记号：✅ 已核实　🟡 部分核实　❓ 未核实
>
> **DSH 是 rc 版本，本文的每一条都可能在升级后失效。** 升级前请跑
> [§10 核对清单](#10-升级核对清单)。

---

## 0. 结论速查表

设计文档要的每一个能力，现实里长这样：

| 设计里的需求 | 实际可用的 API | 状态 |
|---|---|---|
| 不变核每回合注入 | `ctx.systemPrompt.section({name,order,text})`，`text` 可为函数 | ✅ |
| 有界状态 / 原则 / 关系 | `ctx.systemPrompt.context({name,order,text})` | ✅ |
| 变量插值 | `ctx.systemPrompt.variable(name, provider)` + `{{name}}` | ✅ 文档里没写，但很好用 |
| 关掉宿主 runtime context | `ctx.systemPrompt.suppressRuntimeContext()` | ✅ |
| 工具面按年龄分层 | `agent.ctx.tools.restrict({allow, deny})`（**只在 agent 作用域**） | ✅ |
| 模型调用 | `ctx.llm.stream(options)` / `prepareCall()` | ✅ |
| 慢时钟 | `ctx.interval(fn, ms)`（`cordis-plugin-timer`，fiber 绑定） | ✅ |
| 会话级定时提醒 | `ctx.schedule`（`dsh-schedule`） | ✅ 但**不是**心跳 |
| 干活（子代理） | `ctx.subagents.startActivation(...)` | 🟡 **必须有活的父 Agent** |
| 回合边界 | `ctx.on("session/event")` 收 `turn/start` `turn/end` | ✅ 是 session 日志事件，不是 Cordis 事件 |
| 观察所有会话 | host 作用域 `ctx.on("session/event")` 天然收到全部 | ✅ |
| 结构化观察 | `ctx.sessionProjections.register({key, stateVersion, init, apply, wire})` | ✅ |
| 压缩边界钩子 | 三条：换 Engine / override `summarize()` / 观察 `compaction/*` | ✅ |
| 审批 | `ctx.approval.request({agent,...})` | 🟡 **必须在打开的回合里** |
| 沙箱判定 | `ctx.sandboxPolicy.resolve()` + `ctx.fsSandbox.checkedTarget()` | ✅ |
| Token 估算 | `ctx.tokenMeter.measure(session, header?)` / `estimateMessage(msg)` | ✅ |
| **Embedding / 向量检索** | — | ❌ **全仓不存在** |

---

## 1. 作用域：这一节决定她会不会碎

### 1.1 Cordis 只有一个事件表

```
cordis/src/context.ts:80    events 在根 context 上创建一次
cordis/src/events.ts:165    _hooks 是单一表 + filter
dsh-scope/lib/index.js:329  未打 scope 标签的监听器 → return true
```

**推论：宿主作用域注册的 `ctx.on(...)` 会收到所有 agent、所有 session 的事件。**
只有被 scope 标记过的监听器才会被收窄。

所以"她在宿主级能不能看见每个会话"这个问题，答案是**能**，而且是天然的。

> ⚠️ 反过来的推论同样成立：**任何装进同一个 `dsh` 进程的插件都能看见全部会话内容。**
> 这是 [threat-model T12](threat-model.md) 的依据。

### 1.2 宿主级 vs 会话级

- **作用域由调用方的 `ctx` 决定。** 没有单独的"registerAsHost()"。
  插件 `apply(ctx)` 拿到的 `ctx` 是哪个作用域，它注册的东西就在哪个作用域。
- **同名条目是覆盖关系**：`dsh-system-prompt` 用 `ScopedLayers` 管理，
  子作用域的同名 `section` / `context` **shadow** 全局的那条（`dsh-system-prompt/lib/index.js:203-205`）。
- 因此：**`solaris-core` 必须在宿主 context 里 `apply`**，它注册的 section 才是全局的；
  会话里要覆盖时用同名 section 即可，不用改本体。

### 1.3 官方怎么做的（可直接抄）

| 包 | 做法 |
|---|---|
| `dsh-token-meter` | 从自己的 plugin `ctx` 注册投影，全局可见 |
| `dsh-session-projection` | 服务构造时 `ctx.on("session/event", ...)` **只订阅一次**，驱动所有会话 |
| `dsh-schedule` | 宿主服务 + 内部 `setTimeout`，`ctx.effect` 里做拆除 |

第三方实例：`dsh-context` 在**全局**注册三个 projection
（`contextTimeline` / `contextHeaders` / `contextActivity`，`stateVersion: 28`），
并带 `wire.view` 给前端 —— 这是"宿主级观察 + 持久化 + 前端展示"的完整样板。

### 1.4 插件包形态：一个普通 npm 包 + 一段 patch

**没有插件清单文件，没有 plugins 目录。** 一个第三方插件就是一个普通 npm 包，
`package.json` 里声明一段 patch：

```json
{
  "name": "dsh-solaris",
  "type": "module",
  "exports": { ".": "./lib/index.js", "./wake": "./lib/wake/index.js" },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

```yaml
# cordis.patch.yml
- insert:
    - id: solaris-wake
      name: dsh-solaris/wake
```

装载路径（已在本机 `~/.dsh/profiles/desktop/` 上验证）：

```
$DSH_HOME/profiles/<profile>/
├── package.json     dependencies + { dsh: { profile: { bundles: [...] } } }
├── node_modules/    pnpm 装在这里
├── cordis.yml       根，通常是 []
└── cordis.patch.yml 用户的覆盖层（GUI 的开关也写这里）
```

- 启动时 `boot()` 建**一个根 Context** → 一个 Loader → 整棵 profile 作为单个 `cordis:include` 挂上。
- bundle 顺序 = patch 应用顺序；profile 的 `cordis.patch.yml` **最后**应用。
- `/dsh/desktop-runtime.json` **不是**插件清单（是构建产物清单：304 个共享包 + 17261 个文件的 sha256）。

> ⚠️ **patch 覆盖是整对象替换，不是深合并。** 你覆盖一个插件时要把每个字段都重述一遍。

### 1.5 生命周期：关窗口 ≠ 关进程

这一条直接影响"关掉窗口她还在"这句话能不能成立。

| 动作 | 实际发生了什么 | 她 |
|---|---|---|
| 关掉**会话标签** | 只是前端视图没了 | ✅ 还在 |
| 关掉**主窗口** | `close` 被拦截（`preventDefault`）→ 提示"任务不会中断"→ **隐藏到系统托盘** | ✅ 还在，慢时钟照转 |
| 从托盘**退出** | IPC `shutdown` → 释放根 fiber → 进程退出 | 😴 睡了（正常退） |
| 强杀 / 断电 | 什么钩子都没有 | 😴 "断了一截" |

证据：`lib/main.js:12894`（`window.on("close")` 拦截 + `hideMainWindow`）、
`lib/main.js:13063`（`window-all-closed` → `app.quit()`，但正常关闭走不到这里）。

### 1.6 退出时只有 5 秒，而且可能没有遗嘱

- 正常退出会 **dispose 根 fiber**（所有插件的 effect 清理），
  时限 **5 秒**（`dsh/lib/profile-boot-*.js:18` `PROCESS_SHUTDOWN_TIMEOUT_MS = 5e3`），超时强杀。
- 崩溃时只有**可捕获的**致命错误会跑一次限时释放（2 秒，`dsh-app-boot:4216`）；
  `SIGKILL` / OOM / 断电什么都没有。
- **没有 `ctx.on("dispose")` 事件。** 拆除只有一条路：

```js
ctx.effect(() => () => cleanup());   // cordis/lib/index.js:1169
```

> **设计推论：`last_slept` 不能指望"退出时写"。**
> 5 秒 + 可能被强杀 = 这个字段随时可能没写。
> 正确做法是**增量心跳**：每跳更新 `runtime.last_tick`，
> 启动时比较 `last_tick` 与 `last_slept` 来判断"睡"还是"断"（见 [data-contract §3](data-contract.md)）。

---

## 2. 人格注入：`systemPrompt`

### 2.1 三个注入点

```js
// dsh-system-prompt/lib/index.js
section(section)   // :253  有序静态段，text 可为 (context) => string
context(context)   // :279  动态运行事实段，同样可为函数
tools(provider)    // :299  工具 schema 提供者，"evaluated for each assembly"
variable(name, p)  // :310  具名变量，每次 assembly 求值
suppressRuntimeContext() // :289
```

求值发生在 `assemble()`：

```js
// dsh-system-prompt/lib/index.js:388
text: typeof section.text === "function" ? section.text(context) : section.text,
```

### 2.2 三个必须知道的细节

**(a) `text` 函数是同步调用。** 不能在里面 `await` 读文件。
→ `core.md` 在启动与文件变更时读进内存，函数只返回字符串（[ADR-0007](adr/0007-prompt-injection-points.md)）。

**(b) `assemble()` 是异步的，并且有 waterfall。**

```js
// dsh-system-prompt/lib/index.js:398
const transformed = await this.ctx.waterfall(scopeTarget(this, scope), "system-prompt/assemble", assembly, context, ...)
```

所以需要"异步准备的段"时，走 `system-prompt/assemble` 这个 waterfall，
不要塞进 `section.text`。

**(c) 段会被 `{{var}}` 插值。**

```js
// dsh-system-prompt/lib/index.js:158-181
// 未知变量直接 throw：`unknown prompt variable "{{x}}" in section "y"`
```

→ **不要把外部内容（用户消息、网页、文件）拼进 `section.text`**。
它可能触发插值错误，或吃掉她的 `{{`。外部内容应该作为**消息**进入对话。

### 2.3 排序常量

`SECTION_ORDERS` / `CONTEXT_ORDERS` 定义在 `dsh-system-prompt/lib/index.js:14-50`。
`persona prefix = 0`，`harness identity = -1000`，`persona suffix = 10200`。
用 `ctx.systemPrompt.getSectionOrder("DEPLOYMENT_PERSONA_PREFIX")` 取，别硬编码。

### 2.4 `dsh-persona` 为什么不用

```js
// dsh-persona/lib/index.js
const Config = z.object({ prefix: z.string().required(), ... })
```

`prefix` 是**静态字符串**，且整行是 **scope-only**（全局挂会与注册中心自己的 section 撞名）。
我们要的是"每回合求值"，所以直接用底层 `section()` 传函数。

> 设计文档 §12.6 的结论✅，但原因要补全：不只是"静态"，还有 **scope-only**。

---

## 3. 模型调用：`ctx.llm`

### 3.1 基本形状

```js
// dsh-llm/lib/index.js
super(ctx, "llm")                    // :1816  服务名 "llm"
ctx.llm.prepareCall(config, signal, configure)  // :2220
prepared.stream(options)
ctx.llm.stream(options)              // :2393  内部走 waterfall "llm/stream"
```

`GenerateOptions`：`{ provider, model, messages, tools?, toolHistory?, temperature?, maxTokens?, stop?, reasoningEffort?, signal?, sessionId? }`
（无 `tool_choice` / `top_p`）。

流式 chunk 类型：`block-start | text-delta | reasoning-delta | tool-call-delta | block-end | usage | finish`，
**恰好一个终止 `finish`**。

### 3.2 没有 `system` 参数

系统提示是 `messages` 里的**一条 `role: "system"` 消息**。

→ 我们自己调模型时（慢时钟里的"她的一天"、character delta 抽取），要自己组装 system 消息；
**不要**指望 `ctx.llm` 自动带上 agent 的 system prompt。

### 3.3 可以脱离回合调用

`dsh-compaction-basic:323` 与 `dsh-experimental-auto-review:414` 都在请求路径之外调 `ctx.llm.stream()`。

**推论**：慢时钟里如果需要模型（比如生成"她的一天"），
可以**直接用 `ctx.llm.stream`**，不需要活的 agent，也不需要工具。

### 3.4 模型选择

- 每次调用可独立指定 `provider` / `model`。
- `dsh-agent-default-model` 只提供**新 agent 的默认值**（`currentSelection()` / `saveSelection()`），
  不做校验，进程级。
- → 直接调 `ctx.llm` 的一方**要自己读**这个配置。

### 3.5 没有 embedding

对全部包做过 grep：没有 embedding / vector / similarity 服务或表。
`dsh-llm` 只做聊天补全。

→ [ADR-0006](adr/0006-no-vector-search-v1.md)：v1 不做向量检索。

### 3.6 Token 估算

```js
ctx.tokenMeter.measure(session, requestHeader?)  // → { totalTokens, surfaceTokens, ... }
ctx.tokenMeter.estimateMessage(message)          // :783
```

用于预算守卫（`config.budget`）。

---

## 4. 干活：`ctx.subagents` —— 这里有个硬约束

### 4.1 结论先说

> **`ctx.subagents.startActivation()` 需要一个"活的、属于同一父级的 Agent"。**
> 宿主级服务**不能**凭空派一个子代理。

```js
// dsh-subagent/lib/index.js:3045
if (this.ctx.get("agents")?.get(spec.request.parent.id) !== spec.request.parent)
  throw new SubagentError("subagent creation requires the exact live parent agent", "UNAUTHORIZED");
```

### 4.2 这对设计意味着什么

设计文档 §4.3.7 的图是 `Mind → worker`。**实际上不行**，必须改成：

```
port ─▶ Mind（宿主级：状态/记忆/关系）
           └─▶ 在她的回合里，由当前 agent 派子代理
                 （solaris-hand 是会话级插件，不是宿主级）
```

三条推论：

1. **她只能在"说话的时刻"动手。** 幕外（tick）不能调工具，只能读文件 / 调模型。
   这其实很贴合设定：**她是个孩子，不是后台任务系统。**
2. **`solaris-hand` 必须是会话级**（设计文档 §12.1 已经这么写了 ✅）。
3. **审批回传只能在回合里发生**（见 §6.3）——所以"这个我不敢弄，你来看一下"
   天然是一次对话中的一句话，而不是一个后台弹窗。

### 4.3 API 形状

```js
const activation = await ctx.subagents.startActivation({
  provider: "spawn-in-process",
  label: "手",
  signal,
  delivery: "parent",              // 'caller' 只抑制父级通知
  request: {
    parent,                        // 必须是活的 Agent 实例
    prompt,                        // 委托书
    agentPreset?, maxDepth?, outputSchema?, cwd?
  }
});
// → { childId, messageId, result, dispose }
// result = { output: ContentBlock[], stopReason: 'completed'|'aborted'|'error', structured? }
```

- 失败会塌缩成 `{ output: [], stopReason: "error" }`。
- **工具面不是请求字段**：子代理的工具来自 `agentPreset`（仅 spawn 支持）；
  `fork` 拒绝 preset，用"最后一个 turn/end 之前的前缀"做种子。
- 用完即弃：`dispose()`。

> 设计文档那句"**它是她的手，不是她的脑子**"依然成立，而且现在有了更强的事实支撑：
> 系统层面就不允许她在没有嘴的时候用手。

---

## 5. 慢时钟：`ctx.interval`

```js
// cordis-plugin-timer（src/index.ts:57-66）
ctx.interval(cb, delay)   // 返回 fiber 绑定的 disposer
ctx.timeout(cb, delay)
```

> "cleared automatically when the plugin … is disposed"（README.md:21-22）

官方样板（`dsh-schedule/lib/index.js:1641`）：

```js
this.timer = setTimeout(..., MAX_TIMER_DELAY_MS);
this.timer.unref();
// 拆除放在 ctx.effect(...) 里（:2008-2017）
```

### 5.1 `dsh-schedule` 为什么不能当心跳

已核实（`dsh-schedule/README.zh.md:26,47`）：

- 提醒**绑定到调用 Agent 的会话**，通过 `sessionController.resolveAgent + followup()` 投递；
- 因此**每一跳都是一条用户可见的消息**（她"提醒你"，不是她"活着"）；
- 依赖 Web Session controller 与持久化后端，headless 组合挂不起来。

→ [ADR-0004](adr/0004-slow-clock-timer.md)。`dsh-schedule` 留给"她主动找你"里
真正的闹钟语义。

### 5.2 `dsh-jobs` 也不行

同样是 agent-session-owned（README.zh.md:40）。

### 5.3 取消

长时间工作通过 `ctx.effect` 的 disposer 产出一个 abort，把 `signal` 传进
`llm.stream` / `flush`。

---

## 6. 观测：她怎么"知道刚才发生了什么"

### 6.1 有两条路，用途不同

| 方式 | 粒度 | 用途 |
|---|---|---|
| `ctx.on("session/event", (session, event) => …)` | 逐条事件，同步 | 轻量记账、写日志、触发 tick 级动作 |
| `ctx.sessionProjections.register(def)` | 结构化状态，可持久化 | 需要"截至目前的完整状态"时 |

### 6.2 `session/event` — 事件名是 session 日志事件

**`turn/start`、`step/start`、`turn/end` 不是 Cordis 事件**，是会话日志事件，
通过 `session/event` 送达：

```
agent-loop:945   turn/start
agent-loop:970   step/start
agent-loop:1029  turn/end
```

**没有 `ctx.on("turn/end")` 这种东西。** 设计文档 §12.2 的"待确认 #1"到此解决。

Cordis 层的 agent 事件另有其名：

```
agent/pre-step        waterfall { messages, turn, step, signal, agent }
agent/request         waterfall → LlmCallConfig
agent/request-error
agent/turn-stopping   serial
agent/assistant-stream
agent/status
agent/inbox/inserted | claimed | discarded
agent/created | disposed
session/created | disposed | flush
```

> ⚠️ `session/event` 是**同步 emit**，监听器里抛的异步错误只会被记录日志。
> **不要在监听器里做长活**——排队、落盘、调模型都要丢到别处。

### 6.3 `sessionProjections` — 一等公民

```js
// dsh-session-projection/lib/index.js:64
ctx.on("session/event", (session, event) => this.drive(...))
```

服务构造时**只订阅一次**，所以 `apply()` 能看到**每个会话的每一条已提交事件**。

```ts
register({
  key,            // 进程级唯一
  stateSchema,
  stateVersion,
  init(header, inheritedEventCount),
  apply(state, event),   // 同步；无关事件必须返回同一引用
  wire?: { viewSchema, view }
})
```

- 同 key 不同 version → 直接 throw（`:91`）。
- 读取：`stateOf(session, key)` / `snapshot(session, keys?)` / `cachedSnapshot` /
  `checkpoint` / `restore` / `hydrate`。
- 变更通知：`onChanged(listener)`（`:109`）。
- **持久化**：`dsh-session-projection-cache` 写到
  `<root>/session_projcache/sessions/<id>.json`，在会话创建、`turn/end`、dispose 时自动写。
- **可以从全局作用域注册**——shipped 包与 `dsh-context` 都是这么做的。

### 6.4 读会话历史

```js
ctx.sessions.list()             // dsh-session:1980
ctx.sessions.get(id)            // :1987
session.deriveMessages()        // :1672  ← 推荐
ctx.sessionQuery.observeSession(sessionId, { signal?, projections? })
                                // session-query:1064
```

`eventAt` / `snapshotEvents` / `ownEvents` **已废弃**（`:1434,1446,1461`），别用。

### 6.5 往会话里写

```js
session.append("user/message", data, { surfaceOp: "append" })  // dsh-session:1517
agent.followup(...) / agent.steer(...) / agent.inject(...)     // agent-loop:806-814
```

**冷会话要 `resolveAgent` / `resume` 之后才能推**——这正是 `dsh-schedule` 在做的事。
她"主动找你"如果要跨会话，就得走这条路（也就会有"冷启动一个会话"的副作用）。

### 6.6 优雅退出：不要指望它

```js
// dsh-session:1951
ctx.on("session/flush", session => …)   // 按会话的持久化检查点，是 await 的
ctx.on("session/disposed", session => …)
```

但**没有**"应用即将退出"的 flush 事件。进程级拆除只能靠 `ctx.effect` 的清理函数，
而且只有 5 秒预算（§1.6）。

→ **`last_slept` 必须增量写，不能挂在退出钩子上。**
建议每跳写一次 `runtime.last_tick`（心跳），
启动时用 `last_tick` 与 `last_slept` 的先后关系区分"睡了一夜"和"断了一截"。

---

## 7. 压缩：三条可用的钩子

| 途径 | 说明 | 侵入性 |
|---|---|---|
| **替换 `CompactionEngine`** | 在 `ctx.compaction` 上挂自己的实现 | 最高 |
| **override `summarize()`** | 唯一被文档化的子类钩子（`compaction-basic` README:109，接线 `:1016`） | 中 |
| **观察 session 事件** | `compaction/start`（`:469`）、`compaction/summary`（`:634`）、`compaction/end`（`:484`） | 最低 |
| 外加 | `compaction/summary-error` waterfall（`:1017`，同步） | 低 |

`compaction/summary` 的 payload 带 `summary` + `shadowedRange` / `shadowedSeqs` /
`shadowedTokenCount` / `provider` —— **这正好是产出 `character_delta` 的地方**
（设计文档 §5.6）。

**建议**：先用"观察 + 独立抽取"（最低侵入），等确认效果再考虑替换 Engine。
理由：替换 Engine 会跟宿主版本强耦合，而我们只需要在边界上多产出一个字段。

---

## 8. 权限、沙箱、审批

### 8.1 工具面裁剪

```js
agent.ctx.tools.restrict({ allow?, deny? })   // dsh-tools:2991-3005
```

- **必须在 agent 作用域**（否则 throw "requires a scoped context"）。
- 空的 filter 会 throw；多次 restrict 是**交集**。
- 另有 `ctx.tools.guard(fn)`（`:3017`），在 `tools/pre-execute` waterfall 之后运行，
  返回字符串即拒绝，且**单调累积**。

→ 这就是 §7.3"工具集的年龄分层"的落地点：在**会话级**插件里按年龄/信任档 restrict。

### 8.2 无 LLM 的判定

```js
ctx.sandboxPolicy.resolve({ session?, mode? })   // → { mode, workspaceRoot, sessionId? }
ctx.fsSandbox.checkedTarget(target, policy?)     // 不通过直接 throw FS_SANDBOX_DENIED
```

`mode` ∈ `read-only | workspace-write | danger-full-access`。

→ **这就是 A4"架构决定能不能"的物理基础**：纯规则、无 LLM。

### 8.3 审批

```js
ctx.approval.request({ agent, toolName, callId?, reason?, signal })
// → 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'
```

- **throw unless 在一个打开的回合里**（`:130`）。
- 应答方挂 `approval/request` waterfall（`:176`）；在 **host ctx** 上注册即可替所有 agent 应答。

→ "这个我不敢弄，你来看一下" 只能在回合里说，这与 §4.2 的推论一致。

### 8.4 `dsh-authorization` 不是权限

它是凭证 / OAuth 流程（`registerFlow` / `begin` / `attempt`），
**与工具权限无关**。别被名字骗了。

---

## 9. 存储

| 你要存什么 | 用什么 |
|---|---|
| 插件自己的状态 | `dsh-storage` / `dsh-storage-json` / `dsh-storage-domain` |
| 跨会话投影 | `dsh-session-projection-cache`（自动写 JSON） |
| **她的家目录** | **不用**这些。就是普通文件 + `dsh-atomic-write` 的原子写 |

她的状态是她的身体，不是宿主的缓存。**不要放进宿主的 storage 里**——
那会让"搬家"从换 adapter 变成迁移数据库。

---

## 10. 升级核对清单

DSH 升级后，按顺序跑一遍。任何一条失败，都意味着要先改 `adapter/` 再上线。

- [ ] `systemPrompt.section/context/variable/tools/suppressRuntimeContext` 仍存在，
      `text` 仍支持函数、仍在 `assemble()` 里**同步**求值
- [ ] `SECTION_ORDERS` 里 `DEPLOYMENT_PERSONA_PREFIX` 等常量名未变
- [ ] `ctx.llm.stream` 的 `GenerateOptions` 字段未变；仍无 `system` 字段
- [ ] `startActivation` 仍要求 live parent agent（若放宽，可简化 hand）
- [ ] `session/event` 仍能收到 `turn/start` / `turn/end` / `compaction/summary`
- [ ] `sessionProjections.register` 的 `{key, stateVersion, init, apply}` 签名未变
- [ ] `ctx.approval.request` 仍要求打开的回合
- [ ] `agent.ctx.tools.restrict` 仍只在 agent 作用域可用
- [ ] `ctx.interval` 仍返回 fiber 绑定 disposer
- [ ] 仍无 embedding 服务（若有了，重看 [ADR-0006](adr/0006-no-vector-search-v1.md)）

---

## 11. 与设计文档的偏差（需要改的地方）

| 设计文档 | 实际 | 处理 |
|---|---|---|
| §12.2 慢时钟用 `ctx.schedule` | 会话级消息投递，不是宿主心跳 | 改 `ctx.interval`（[ADR-0004](adr/0004-slow-clock-timer.md)） |
| §12.2 待确认 #1「回合边界钩子」 | `turn/*` 是 session 日志事件，走 `ctx.on("session/event")` | 已解决，见 §6.2 |
| §12.2 待确认 #2「宿主级注册方式」 | 作用域由 ctx 决定；host 监听器天然收到全部 | 已解决，见 §1 |
| §4.3.7 `Mind → worker` | 子代理需要 live parent agent | **改图**：hand 是会话级，干活只发生在回合内 |
| §12.3 模型配置用 `agent-default-model` | 每次 `ctx.llm` 调用可单独指定 | 保留，但补一句"直接调用方要自己读默认值" |
| §12.6 不用 `dsh-persona` | 静态 prefix + **scope-only** | 结论不变，理由补全 |
| §8.2 人格回归探针用 embedding 距离 | 没有 embedding | 改成"字符级/关键词距离 + 人工盲测"，见 [REVIEW](REVIEW.md) |

---

## 附：怎么自己核对

仓库里带了工具，零依赖、只读：

```bash
# 列出所有包
node scripts/extract-dsh.mjs list "^/dsh/node_modules/@deepseek-ai/[^/]+/package\\.json$"

# 看一个文件
node scripts/extract-dsh.mjs cat "/dsh/node_modules/@deepseek-ai/dsh-persona/lib/index.js"

# 解一个包出来读
node scripts/extract-dsh.mjs extract "/dsh/node_modules/@deepseek-ai/dsh-system-prompt/"
```

> Windows / Git-Bash：参数以 `/` 开头会被 MSYS 改写，先 `export MSYS2_ARG_CONV_EXCL='*'`。

行号对应 `0.2.1-rc.2` 的 `lib/index.js`。版本一变，行号必变——
所以本文引用的是**代码片段与语义**，行号只作定位辅助。
**升级 DSH 后请重跑 [§10 核对清单](#10-升级核对清单)。**
