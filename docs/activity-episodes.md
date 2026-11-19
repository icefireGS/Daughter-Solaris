# 活动片段与自动评估

> 2026-11-19。替代“按命令特征抓托儿所”的临时方案。

## 为什么

她可以自由地做任何事。按工具名或命令特征识别活动，既会漏，也是在限制路径。

改成：系统旁观她在会话里实际做了什么，把一段时间收成一个**活动片段**，片段结束时整体评估一次。

## 记录什么

从 `session/event` 收集，不需要她配合：

```text
tool/call     工具名 + 参数摘要
tool/result   成功/失败 + 结果摘要
assistant/message  她自己写的话
```

不记录完整请求体、token、整段输出。

## 怎么切片段

```text
开始：第一个非聊天工具调用
结束：连续 10 分钟没有新动作
     或 custom_event 结束 / 新事件开始
```

聊天类工具（qq_reply、group_appraise、send_sticker）不会单独开启片段。

## 评估

片段结束时，用评估器模型看一次：

```text
输入：片段标题 + 动作/结果摘要 + 当前情绪身体 + 性格刻度
输出：why + 六维情绪变化 + 体力/疲劳变化
```

上限和现有结算一致：

```text
情绪单项 -0.30~0.30
体力/疲劳 -0.25~0.25
负面变化按神经质缩放
```

## 存哪

```text
memory/traces/activity.ndjson   原始片段（本机、不进备份、不进索引）
memory/events.ndjson            一条 kind=activity 的摘要 note，可被召回
host.ndjson                     activity-episode / activity-settle-failed
```

## 去重和成本

```text
消息进来        → 消息评估器（已有）
活动片段        → 活动评估（新）
custom_event    → 不再单独结算，事件过程就是片段的一部分
```

```text
片段至少 2 个工具动作或 3 行记录才评估
两次评估至少隔 5 分钟
睡眠中不评估
评估器不可用时不结算
```

## custom_event 现在的职责

```text
request/list/start/end/cancel
定时与周期
到点提醒
爸的批准
批准前的效果预估
```

不再在结束的时候做第二套结算。结束只关闭片段，由活动评估统一算。
