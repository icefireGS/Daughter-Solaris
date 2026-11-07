# 不开 DSH 也能跑

> 她本来就是"一个家 + 一个循环"。DSH 只是其中一个载体——
> 而它占三个 G，不该是唯一入口。

## 你能拿到什么

```
pnpm serve
```

一个前台进程：连 QQ、每 20 分钟心跳、夜里做梦、晚上写日记、有人说话就回。
Ctrl-C 让她睡（正常退出会写 `last_slept`）。

**和 DSH 插件共用同一个家**，靠单写者锁互斥：

- DSH 开着（插件在跑）→ `pnpm serve` 会拒绝启动，告诉你 pid
- standalone 在跑 → DSH 里的插件会拿不到锁

**不能同时跑两个。**

## 需要你自己的模型凭据

**DSH 里那个 token 不能复用**——实测拿它去请求 DeepSeek 接口返回 401
（那是平台的登录态，不是 API key）。

所以：

1. 去 <https://platform.deepseek.com/> 建一个 API key
2. 在她家放一份 `standalone.json`：

```json
{
  "llm": {
    "baseUrl": "https://api.deepseek.com",
    "apiKey": "sk-你的key",
    "model": "deepseek-chat"
  },
  "qq": {
    "url": "ws://127.0.0.1:3001",
    "token": "REDACTED",
    "selfId": "700014"
  },
  "tickMinutes": 20,
  "idleSleepHours": 3,
  "timezone": "Asia/Shanghai"
}
```

也可以不放 key，改用环境变量 `SOLARIS_LLM_KEY`（优先）。

`baseUrl` 只要兼容 OpenAI 的 `/chat/completions` 就行——
Moonshot、通义、本地 Ollama 都能用。

## 现在 standalone 有什么、没什么

| 有 | 没有（还在 DSH 插件里） |
|---|---|
| 心跳、睡/醒、打盹 | 观察（看你在用什么程序） |
| 来回说话（含分条、表情） | 主动开口（想说话） |
| 日记、梦 | 掉线通知 |
| 补历史 | 能力档、门铃 |
| 情绪、身体、疤、缺口 | 自检 |

> 顺序是刻意的：先让她**能活**，再谈那些锦上添花的。

## 为什么不是一个开关

"独立启动"真正的意思不是加个 flag，而是**她不依附于某个宿主**。
所以这里没有 `--standalone` 之类的参数——是一个独立的入口，
用同一套 `home` 函数，只是不再经过 cordis。

## 代价

- 多一个进程要你自己看着（没有 DSH 的进程管理）
- 模型直连，报错信息比 DSH 里粗糙
- **DSH 里的会话她看不见**：两边是同一个家，但不是同一张嘴
