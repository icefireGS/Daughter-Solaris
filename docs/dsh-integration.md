# 接入 DSH：上下文与记忆的分工

## 为什么要拆

我们的 runtime 自己拼上下文：最近 1 小时 ∪ 最近 10 轮、每轮自动检索记忆、
图关系、未解问题、欠着的事，全塞进 system prompt。

DSH 自己也管上下文：会话 transcript、压缩、一个 turn 里的多次模型调用。

两套并存 = 同一段话出现两次 + 工具循环到第三轮时注入的记忆已经过期。

## 分工

| 谁 | 管什么 |
|---|---|
| DSH | 会话历史、压缩、工具循环、权限 |
| 我们 | 人格（systemPrompt 分区）、此刻状态（情绪/体力/时间）、记忆写入（hook）、回忆工具 |

## 要拆掉的

1. **历史窗口**：`最近 1 小时 ∪ 最近 10 轮` 整套去掉——DSH 有 transcript。
2. **自动检索并塞进提示**：改成 DSH 工具 `recall`，她不调就不出现。
   （更接近真人：想起来才浮现，不是每句话前念一遍日记。）
3. **重复写入**：账本只能有一个写入方（建议插件在 turn 结束写），
   否则 DSH 会话记一遍、runtime 再记一遍，记忆翻倍。

## 保留的

- 人格分区（core / character / style / principles）
- 此刻状态（情绪刻度、体力、时间）——这些是"身体事实"，每轮都要在
- 记忆工具：recall / remember / want / look / 表情
- 主动发言、心跳、QQ 收发（仍在 runtime 里）

## 提示词要求

**回答之前不要直接开口，先想一想以前有没有相关的事。**

写进人设：

> 别人问我事情的时候，我先想一下以前有没有相关的事，再回答。
> 想不起来才说不记得——不能什么都不想就答。

理由：她现在会直接回答（"不记得"），连一次检索都不发生。
先想再答，比"记得住"更接近人的习惯。

## 宿主里的实现陷阱（实测记录）

这几天的所有"静默失败"都记在这里，避免再踩：

### 1. 插件必须是 JS，不能是 .ts

DSH 从 `node_modules` 加载插件，Node 会对 `.ts` 报
`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`。

→ 用 esbuild 打包成单文件：`pnpm build:plugin` → `dist-plugin/index.js`

### 2. 插件要自带 bundle patch

profile 的 `cordis.patch.yml` 里写裸 entry 不生效。正确做法（照 `dsh-solaris`）：

```
package.json: { dsh: { bundle: { patch: "./cordis.patch.yml" } } }
cordis.patch.yml:
  - insert:
      - id: daughter-adapter
        name: "@daughter/adapter/plugin"
```

### 3. inject 只声明宿主确定存在的服务

声明了不存在的服务（或 smoke/测试宿主没提供的），
Cordis 会让插件**永远等待**，连 `apply` 都不进——表现为"什么都没发生"。

### 4. 定时器：用全局 `setInterval`，不要用 `ctx.interval`

实测对照：

```
全局 setInterval       每 5 秒触发     ✓
Cordis 的 ctx.interval 返回对象但从不调度 ✗
```

插件的定时器跑在主进程（`processType: null`、无 window），
环境没问题，纯粹是 `ctx.interval` 不走。

### 5. 会话 ID 带 `session-` 前缀

配置里存裸 UUID 时要兼容两种写法：比较前统一剥掉前缀。

### 6. 空闲时只有 tick 该花钱

```
每 60 秒：tick 推进情绪（不调模型）
情绪过阈值：才 followup 叫醒她（默认 15 分钟冷却）
```

平静时"活着"不产生 token。
