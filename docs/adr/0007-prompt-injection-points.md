# ADR-0007 · 人格注入用 `systemPrompt.section/context` 分段

- 状态：已采纳
- 日期：2026-11-06
- 决策者：项目发起人

## 背景

需要每回合重建人格段（不改注册、只改内容），且不同类的信息要放在不同位置：

```
你是索拉里斯。〔不变核，逐字〕
你现在：5 岁，模仿期，有点累，手头在做……
你相信的事：……〔原则摘录〕
你面前的人：老周，说话很直……
〔该线程对话历史〕
```

读 `dsh-system-prompt` 源码（`0.2.1-rc.2`）确认了三个可用点：

| 能力 | 语义 |
|---|---|
| `systemPrompt.section({name, order, text})` | 有序静态段；`text` 可以是函数 |
| `systemPrompt.context({name, order, text})` | 动态运行事实段；同样可以是函数 |
| `systemPrompt.tools(provider)` | 工具 schema 提供者，**每次 assembly 求值** |
| `systemPrompt.variable(name, provider)` | 具名变量，每次 assembly 求值，供 `{{name}}` 插值 |
| `suppressRuntimeContext()` | 关掉宿主自带的 runtime context |

关键实现细节：`text` 函数在 `assemble()` 里被**同步**调用：

```js
text: typeof section.text === "function" ? section.text(context) : section.text
```

## 决策

| 注入点 | 放什么 |
|---|---|
| `section()` | **不变核**（`core.md` 逐字） |
| `context()` | 有界状态、原则摘录、当前对方的关系 |
| `tools(provider)` | 工具面，按年龄/信任档动态生效 |
| `suppressRuntimeContext()` | 避免宿主的 runtime context 混进她的人格段 |

三条实现纪律：

1. **`text` 必须是同步、廉价、无 I/O 的。** 文件读取在启动时和文件变更时完成，
   函数只返回内存里的字符串。异步准备只能放进 assembly waterfall，不要塞进 section。
2. **用户内容不进 `text` 模板。** `text` 会被 `{{var}}` 插值器处理，
   把外部文本拼进去可能触发"unknown prompt variable"错误或误插值。
   外部内容应作为**消息**进入对话，而不是拼进系统段。
3. **注册一次，不重注册。** 每回合变更的是函数返回值，不是注册本身。

## 代价

1. 依赖 `dsh-system-prompt` 的内部结构（`order` 常量、`assemble` 语义）。
   升级时这里最可能断——所以 adapter 层要把它隔离在一个文件里。
2. `complete: true` 这类"整段替换"语义**不要用**：它会让宿主工具说明等段消失，
   而我们需要的是"她的人格段纯净"，不是"宿主没有别的段"。

## 替代方案

| 方案 | 为什么不选 |
|---|---|
| `dsh-persona` | 其 `prefix` 是静态字符串（`z.string().required()`），且是 scope-only；改人格要重注册 |
| 直接把整段拼进消息 | 人格混进对话，会被压缩（§6.4 的漂移根源） |
| agent preset 写死 persona | 同上，且 preset 是会话级的，违反 ADR-0001 |

## 何时重新考虑

如果 DSH 改成"section 只接受字符串"或 `assemble` 变为异步求值——前者要改成
注册 + 变更时重注册，后者反而更好（可以用异步准备）。**升级后先跑
[dsh-api-notes](../dsh-api-notes.md) 里的核对清单。**
