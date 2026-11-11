# 合并成一个插件

## 目标

`@daughter/adapter` 从"人设注入插件"升级成**她唯一的宿主侧存在**。

```
@daughter/adapter
  ├─ 人格      systemPrompt 分区（core / character / style / principles）
  ├─ 状态      此刻的情绪、体力、时间（每轮算一次，作为事实）
  ├─ 情绪      状态机推进 + 事件评估（结束后落盘）
  ├─ 记忆      每轮写入账本（唯一写入方）+ recall/remember 工具
  ├─ 工具      recall / remember / want / look / 表情 / 存图
  └─ 桥        QQ 消息进出（或由 runtime 通过本地通道投递）
```

## 只剩一个写入方

**账本只能有一个写入方**，否则 DSH 会话记一遍、runtime 再记一遍，记忆翻倍。

结论：**插件写账本**；runtime 的写入全部下线。

## runtime 还留什么

```
QQ 连接、心跳、主动发言（她要主动开口时，仍需一个身体）
```

**如果插件也能拿到 QQ 通道，runtime 可以退到只剩"进程守护"。**

## 拆分顺序

1. 解包 app.asar，确认宿主工具注册 API
2. adapter 加 `tools` 能力，注册 recall
3. 插件接管账本写入（runtime 停写）
4. 情绪状态机搬进插件（复用 core 的纯函数）
5. QQ 桥：消息进 → 插件 → 回复出
6. runtime 瘦身：只留连接与守候

## 不做的事

- 不再维护两份上下文
- 不再让工具和标签并存
- 不再在 runtime 和插件之间各写一半记忆
