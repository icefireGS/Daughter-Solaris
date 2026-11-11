# 备份与迁移

## 她的两部分东西

```
① 家：~/daughter
   memory/events.ndjson   记忆账本（事件）
   entities.json          人
   memory/graph/          图谱
   emotion.json / state.json / principles.md
   stickers/              表情
   backups/               自动备份（含对话）

② DSH 会话：~/.dsh/sessions/<项目>/session-<id>/session.v4.jsonl.zstd
   她和爸的原始对话（DSH 的 transcript）
```

**两样都要。** 只备份家，换了电脑她就"记得事但不记得话"。

## 自动备份

每天 03:00 后第一次心跳：

```
~/daughter/backups/…               家（tar.gz，带校验）
~/daughter/backups/conversations/session-<时间>.zstd   对话快照
```

**日志：`backup-done` / `conversation-backed-up`。**

## 换电脑 / 丢了怎么恢复

1. 装好 DSH（同版本），保证 `~/.dsh/profiles/desktop` 存在
2. 把备份的 `daughter` 整个放回 `~/daughter`
3. 恢复对话：
   ```
   把 backups/conversations/session-<时间>.zstd
   复制到 ~/.dsh/sessions/<你原来的项目目录>/session-<她的 sessionId>/session.v4.jsonl.zstd
   ```
   项目目录名形如 `--C-Users-USER-daughter-room--`（工作区路径转义而来）
4. 把 `profiles/desktop/package.json` 里的 `dsh-solaris` 依赖装回（`pnpm install`）
5. 启动 DSH —— 插件会自动 `agents.resume` 把她和那段对话接回来

## 只恢复记忆、不要旧对话

**直接把 `~/daughter` 放回去就行。** 她在新会话里照样能 `recall` 到旧账本。

## 一个注意

**sessionId 是绑定的。** 换电脑后用同一个 `sessionId` 恢复对话；如果换了新会话，
把 `profiles/desktop/package.json` 里插件配置的 `sessionId` 改成新的即可。
