# 全覆盖测试（DSH 版）

重启后按顺序跑一遍。每步只看**日志和文件**，不凭感觉。

## 0. 启动（不用人做任何事）

```
pnpm verify:coverage      # 仓库里这个脚本会打分
```

期望：

```
plugin-apply / tools-registered / heartbeat-start / connected
session-resumed                    ← 她自动回来，不用手动点开会话
```

## 1. 心跳管线（等 6 分钟）

```
turns-recorded     账本写入（≤60 秒一次）
rumination-effects 反刍（有情绪效果时才记）
graph-synced       图谱（≤5 分钟）
observed           桌面观察（≤5 分钟）
memory-indexed     记忆索引（≤5 分钟）
```

对应文件在动：`memory/events.ndjson`、`rumination.json`、`memory/graph/edges.jsonl`、`observations/`、`memory/.index-done`。

## 2. 私聊

```
① QQ 发文字        → qq-inbound → qq-delivered → turns-recorded
② QQ 发图片        → qq-inbound image:true → qq-delivered-image
③ 她回话           → sent（你手机收到）
```

## 3. 群聊门控

```
① 群里聊几句（不叫她）
   → group-buffered ×N
   → 攒 6 条或 90 秒后 group-delivered（每群 120 秒冷却）
② 群里 @她 或写「小索拉 / solaris / 索拉里斯」
   → group-mentioned（立刻）
   → 她回话 → 群里收到
③ 白名单外的群说话
   → group-ignored（不进她的眼睛）
```

## 4. 记忆

```
① 让她回忆：问她一件以前的事
   → recall 走混合检索（字面 + 向量），返回里应带「记忆里的人」和账本条目
② 新认识一个人：群里新人说话
   → person-seen，entities.json 多一条
③ 她的原则/称呼改动
   → principles.md / entities.json 有变化
```

## 5. 后台维护

```
① 备份（每天 03:00 后首次心跳）
   → backup-done，log/backup.ndjson 增长
② 欠着的事（她说「我答应…/我这就去…」时）
   → commitment-added，commitments.json 出现
```

## 判据

**只看三样东西，不看"感觉对不对"：**

```
· log/host.ndjson 有没有对应事件
· 对应文件 mtime 是否在动
· 内容是否符合（例如账本里出现了她刚说的话）
```
