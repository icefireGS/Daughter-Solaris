# Daughter-Solaris 开发交接（Antigravity）

> 交接时间：2026-11-26
> 当前分支：`main`
> 仓库：`D:\Daughter-Solaris`
> 她的家：`C:\Users\USER\daughter`
> DSH：`D:\DSH\resources\app.asar`，启动程序 `D:\DSH\DeepSeek Harness.exe`

这份文档是给接手开发用的，不替代设计文档。先读：

1. `AGENTS.md`：写任何她能看到的话之前的硬规则
2. `docs/host-integration.md`：DSH 宿主接入
3. `docs/wechat.md`：微信通道
4. `docs/qq.md`：QQ 通道
5. `docs/design/Daughter-Solaris-Design.md`：总体设计

---

## 0. 当前状态（接手先看）

| 项目 | 状态 |
|---|---|
| DSH 宿主插件 | 运行中，唯一入口 `dsh-solaris/host` |
| 她的 DSH 会话 | `session-00000000-0000-4000-8000-000000000001` |
| QQ 通道 | QQ 登录风控暂停中，暂停到 `2026-11-26 10:24`；看护会跳过启动 |
| 微信通道 | sidecar WS `127.0.0.1:3002`，PC 微信数据库接收 |
| 系统代理 | WinINET `127.0.0.1:7890`，mihomo 分应用规则 |
| 备份 | 百度网盘远程备份每天 03:00；本地 `D:\daughter-backups` 是 11/19 前的旧备份 |
| 看护 | `DaughterSolaris-QQ-Watchdog` 任务仍为 Ready；重复拉起 QQ 的问题已修 |

最近一次 QQ 异常：QQ 客户端内部报：

```text
没有可用的网络适配器发送消息
EventChecker Failed: NTEvent serviceAndMethod:NodeIKernelMsgService/sendMsg List
```

已通过重启 QQ 处理，当前等扫码。扫码入口：

```text
D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell\cache\qrcode.png
```

自动复制/放大版本：

```text
C:\Users\USER\daughter\made\qq-login-qr.png
```

二维码会自动刷新，过期重新复制，不要反复重启 QQ。

---

## 1. 运行拓扑

```text
DSH Desktop
  └─ dsh-solaris/host（packages/plugins/dist/host.mjs）
       ├─ 她的 DSH 会话（session-24db8f2c...）
       ├─ QQ 端口  ← ws://127.0.0.1:3001  ← SnowCat/NapCat
       ├─ 微信端口 ← ws://127.0.0.1:3002 ← Android sidecar
       ├─ PC 微信数据库（wechatauto）
       ├─ 生命周期/情绪/记忆/日记/身体
       └─ Dashboard 127.0.0.1:7788
```

关键进程：

| 进程 | 作用 | 当前入口 |
|---|---|---|
| `D:\DSH\DeepSeek Harness.exe` | DSH 主程序 | Start Menu / 桌面 |
| `QQ.exe` × N | SnowCat 便携 QQ，一个客户端含主进程 + GPU/网络/Node helper | `D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell\QQ.exe` |
| `python.exe` sidecar | 微信 Android sidecar | `D:\Daughter-Solaris\scripts\start-wechat-android-sidecar.ps1` |
| `python.exe` PC login watchdog | PC 微信掉登录检测 | `D:\Daughter-Solaris\scripts\wechat-pc-login.py` |
| `mihomo.exe` | 代理 | `C:\Users\USER\jp-proxy\mihomo.exe` |

端口：

| 端口 | 用途 |
|---|---|
| `3001` | QQ OneBot WebSocket |
| `3002` | 微信 sidecar WebSocket |
| `6031/6099` | SnowCat/NapCat 本地组件/WebUI（6099 是 WebUI） |
| `7788` | 她的状态 Dashboard |
| `7890` | mihomo HTTP/SOCKS mixed port |
| `65218` | 当前 DSH Web GUI（由 DSH 启动，地址可能变化） |

---

## 2. 目录与关键文件

### 仓库

```text
D:\Daughter-Solaris\
  packages\
    adapter\src\
      plugin.ts        ← 宿主服务主体（约 400KB，改动前先定位具体段）
      tools.ts         ← 她可调用的工具定义
      dashboard.ts     ← 7788 状态页
      web.ts           ← web_search / web_fetch（含 WinINET 兜底）
      qq-bridge.ts     ← OneBot 客户端
    plugins\
      dist\host.mjs    ← 实际被 DSH 加载的构建产物
      cordis.patch.yml ← 宿主插件插入 DSH 的配置
    core, home, llm, port-qq, port-wechat, senses, ...
  scripts\
    windows\start-solaris-qq.ps1
    windows\guard-solaris-qq.ps1
    wechat-android-sidecar.py
    start-wechat-android-sidecar.ps1
    wechat-pc-login.py
    backup-upload.mjs
  docs\
  AGENTS.md
```

### 她的家

```text
C:\Users\USER\daughter\
  core.md                  ← 她爸写的宪法，不能改
  state.json               ← 身体/情绪/体力
  memory\
    notes\                 ← 她自己的笔记
    pending-private.json   ← 微信/QQ 待投递队列
    recent-images.json
  log\
    host.ndjson            ← 主事件日志
    backup.ndjson          ← 远程备份成功记录
  made\                    ← 她生成的图片
  stickers\                ← 表情库
  room\                    ← 她的 DSH 会话 cwd
  wechat.json              ← 微信 sidecar 配置（token 不写进文档）
  standalone.json          ← 旧 standalone 配置（含敏感字段，勿外传）
```

### DSH profile

```text
C:\Users\USER\.dsh\profiles\desktop\
  package.json
  cordis.patch.yml
  cordis.yml
```

`package.json` 里：

```json
"dsh-solaris": "link:D:/Daughter-Solaris/packages/plugins"
```

`cordis.patch.yml` 的入口：

```yaml
- insert:
    - id: solaris-mind
      name: dsh-solaris/host
```

---

## 3. 启动、重启、验证

### 只重启 DSH 宿主插件（最常用）

先构建：

```bash
cd /d/Daughter-Solaris
export PATH="/c/Users/11969/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin:$PATH"
node node_modules/tsdown/dist/run.mjs --config packages/plugins/tsdown.config.ts
# 或：pnpm exec tsdown --config packages/plugins/tsdown.config.ts
```

然后请求宿主重载：

```bash
date -u +%Y-%m-%dT%H:%M:%SZ > /c/Users/11969/daughter/reload.request
```

等待约 60 秒，检查：

```bash
grep 'plugin-reloaded' /c/Users/11969/daughter/log/host.ndjson | tail -3
```

重载期间微信/QQ 的短缓冲会丢失，改群缓冲逻辑时注意。

### 启动/检查微信 sidecar

```powershell
# 手机必须解锁；ADB 串口 192.0.2.1:5555
powershell -ExecutionPolicy Bypass -File D:\Daughter-Solaris\scripts\start-wechat-android-sidecar.ps1
```

日志：

```text
D:\daughter-wechat\android-sidecar.log
```

检查连接：

```json
{"type":"ready","selfId":"..."}
```

发送测试不要直接往家庭群发，先确认目标。

### 启动/检查 QQ

当前 SnowCat 运行时：

```text
D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell
```

启动器：

```powershell
powershell -ExecutionPolicy Bypass -File D:\Daughter-Solaris\scripts\windows\start-solaris-qq.ps1
```

看护任务：

```text
DaughterSolaris-QQ-Watchdog
→ D:\NapCat\watchdog-hidden.vbs
→ D:\NapCat\watchdog.ps1
→ guard-solaris-qq.ps1
```

一次性结束所有 QQ：

```powershell
Set-Content D:\NapCat\kill-qq.flag ''
Start-ScheduledTask -TaskName 'DaughterSolaris-QQ-Watchdog'
```

看护任务需要管理员权限才能禁用；当前任务仍是 Ready。用户以为已经关闭，但任务实际仍启用。

已额外加一个“看护关闭标志”：

```text
D:\NapCat\qq-watchdog-off.flag
```

`D:\NapCat\watchdog.ps1` 一开头检查这个文件；存在就直接退出，不运行 guard、不碰 QQ。删除该文件即恢复看护。当前这个文件存在，所以即使计划任务每 5 分钟触发，也不会启动 QQ。

### QQ 登录风控保护（重要）

登录/扫码尝试禁止短时间重复。现在有两层闸：

```text
D:\NapCat\qq-last-launch.txt    最近一次真正启动 QQ 的时间
D:\NapCat\qq-login-pause-until.txt   风控暂停截止时间
```

行为：

- 每次真正启动 QQ 后写 `qq-last-launch.txt`；
- 启动脚本默认 **60 分钟内不允许再次启动**；
- `qq-login-pause-until.txt` 存在且未到期时，启动脚本和看护都直接跳过，不碰 QQ；
- 结束 QQ 的一次性 `kill-qq.flag` 不受暂停影响，仍可清理进程。

当前因风控暂停到：

```text
2026-11-26 10:24
```

恢复方式：

1. 确认风控期已过；
2. 删除或改小 `D:\NapCat\qq-login-pause-until.txt`；
3. 最多手动启动一次，扫码只扫当前这一张；
4. 失败也至少等 60 分钟再试，不要连续重启。

### QQ 二维码

```text
D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell\cache\qrcode.png
```

复制成可直接打开的文件：

```powershell
Copy-Item 'D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell\cache\qrcode.png' `
  'C:\Users\USER\daughter\made\qq-login-qr.png' -Force
```

二维码自动轮换，过期重新复制即可。

---

## 4. 收发链路与当前规则

### QQ

```text
SnowCat/NapCat (QQ 客户端)
  → OneBot WS 127.0.0.1:3001
  → packages/port-qq
  → adapter/plugin.ts
  → 她的 DSH 会话
  → qq_reply / send_image / send_sticker
```

规则：

- QQ 私聊缓冲 6 秒；同一发送者连续消息合并。
- 群里默认 `10 条 / 3 分钟` 才投递；`@她`/叫名字立即整批投递。
- QQ 群白名单是 `cordis.patch.yml` 的 `qq.groups`，空数组表示群聊关闭。
- 全部发送工具强制 `to`，不允许回退到“最近会话”。
- `send_image(to=QQ号)` 明确目标走 QQ，不会因为最近一条是微信而改道。
- 群图/表情附件必须在消息里带 `[图N]` token；表情 XML 的 `cdnurl = "..."` 带空格也要兼容。
- QQ 掉登录提醒每次掉线只发一次，恢复后重置。
- QQ 启动器有文件锁并识别已有 QQ 进程，避免看护每 5 分钟重复拉起。
- 二维码路径和刷新方法已写进掉登录提醒。

### 微信

```text
Android 微信 UI（uiautomator2）
  → sidecar WS 127.0.0.1:3002
  → PC 微信数据库（接收）
  → adapter/plugin.ts
  → 她的 DSH 会话
  → wechat_reply / send_image / send_sticker
```

规则：

- sidecar 在 `D:\Daughter-Solaris\scripts\wechat-android-sidecar.py`。
- 发送前会检查并解锁手机；手机停机/锁 PIN 时仍可能失败。
- 微信私聊缓冲 6 秒；同一发送者连续消息合并。
- 微信普通群白名单来自 `C:\Users\USER\daughter\wechat.json`：
  - `groups`：允许的群 id/群名。
  - `premiumGroups`：高级群。
- 家庭群 `群聊示例 / 700099@chatroom` 当前是高级群：
  - 5 条或 15 秒投递；
  - 取消回复退避。
- 普通微信群：10 条 / 3 分钟，保留回复退避。
- 微信新好友还没有会话行时，从通讯录进入聊天。
- 群标题带人数（如 `群聊示例(12)`）要匹配。
- 微信表情图 URL 兼容 `cdnurl="..."` 和 `cdnurl = "..."`。
- `send_sticker(channel="wechat")` 发的是图片版表情，不是微信原生表情。
- 微信发送工具同样强制 `to`。

### 共同规则

- 所有发送工具：`qq_reply`、`wechat_reply`、`send_image`、`send_sticker` 必须写 `to`。
- `send_sticker` 第一次调用只预览，确认后才发送；发送成功后清空预览确认。
- 群缓存按“合并投递”处理；@ 或点名强制刷整批。
- 图片预览用压缩 JPEG，不要把大 GIF 原图塞进工具结果，会压垮会话传输。

---

## 5. 最近已修问题（避免重复踩坑）

| 问题 | 修复 |
|---|---|
| 微信锁屏导致 sidecar 断 WS | 发送前 `screen_on + unlock`，发送异常不再断 WS |
| 微信聊天页 Activity 也是 LauncherUI | 用标题是否为空判断会话列表 |
| 新好友无会话行 | 通讯录 → 联系人 → 发消息 |
| 群聊标题带人数 | `群聊示例(12)` 兼容匹配 |
| 微信群白名单读错配置源 | `wechatRuntimeConfig` 读取 `wechat.json` |
| 微信表情图 URL 带空格 | 正则兼容空格 |
| 群图延迟 | 高级群 5 条 / 15 秒，不退避 |
| QQ 图被改道到微信 | 明确 QQ 目标一律走 QQ |
| 发送工具不写 `to` 发错人 | 所有发送工具强制 `to` |
| 看护重复拉起 QQ | 启动器加锁 + 已运行进程检查 |
| 多次登录触发 QQ 风控 | 60 分钟启动冷却 + 风控暂停文件，看护跳过 |
| QQ 掉登录提醒反复发 | 每次掉线只提醒一次 |
| 备份网页停在 11/19 | Dashboard 改读 `log/backup.ndjson` |
| web 搜索代理规则冲突 | 直连失败时自动读 WinINET 7890 重试 |
| 看护/QQ 二维码拿不到 | 掉登录提醒里附带二维码路径与复制命令 |

---

## 6. 构建、测试、重载

### 环境

DSH 自带运行时：

```text
C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe
C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs
```

如果 PATH 没有 node/pnpm，使用绝对路径：

```bash
NODE='/c/Users/11969/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin'
"$NODE/node.exe" "$NODE/../pnpm/bin/pnpm.mjs" check
```

### 检查

```bash
cd /d/Daughter-Solaris
export PATH="/c/Users/11969/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin:$PATH"
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vitest/vitest.mjs run
node scripts/check.mjs
```

注意：`core.md` 有历史哈希告警，未经用户明确同意不要执行 `node scripts/core-md.mjs --approve`。

当前 `node scripts/check.mjs` 的已知输出（不是本次改动引入）：

```text
voice: heartbeat.ts:64 / memory-space.ts:194 有疑似替她想的话
core-md: core.md 当前哈希与钉住值不一致
```

处理原则：

- `voice` 告警：先确认是否是事实/纪律；不要为了变绿放宽全局规则。
- `core-md` 告警：只有在用户本人确认后，才允许 `node scripts/core-md.mjs --approve`。

### 构建宿主插件

```bash
cd /d/Daughter-Solaris
export PATH="/c/Users/11969/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin:$PATH"
node node_modules/tsdown/dist/run.mjs --config packages/plugins/tsdown.config.ts
```

产物：

```text
packages/plugins/dist/host.mjs
packages/plugins/dist/dist-*.mjs
```

然后写 `reload.request`，等 `plugin-reloaded`。

### Dashboard

```text
http://127.0.0.1:7788/?token=...
```

token 在 `C:\Users\USER\daughter\memory\.dashboard-token`，不要写进文档或提交。

---

## 7. 调试手册

| 想看什么 | 看哪里 |
|---|---|
| 宿主事件/收发 | `C:\Users\USER\daughter\log\host.ndjson` |
| 微信 sidecar | `D:\daughter-wechat\android-sidecar.log` |
| QQ OneBot/SnowCat | `D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell\logs\*.log` |
| QQ 启动 | `D:\NapCat\solaris-qq.log` |
| 备份 | `C:\Users\USER\daughter\log\backup.ndjson` |
| 她的 DSH 会话 | `C:\Users\USER\.dsh\sessions\--C-Users-USER-daughter-room--\session-24db8f2c...` |
| PC 微信登录告警 | `D:\daughter-wechat\pc-login-alert.json` |

常用排查：

```powershell
# 微信 sidecar
Get-NetTCPConnection -State Listen -LocalPort 3002
Get-Content D:\daughter-wechat\android-sidecar.log -Tail 30

# QQ
Get-NetTCPConnection -State Listen -LocalPort 3001,6099
Get-Process QQ | Select Id,StartTime,Path

# 系统代理
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' |
  Select ProxyEnable,ProxyServer
```

---

## 8. 代理与网络

当前系统代理：

```text
WinINET http://127.0.0.1:7890
```

代理程序：

```text
C:\Users\USER\jp-proxy\mihomo.exe
```

规则：

```text
QQ.exe / QQ / NapCat / Weixin.exe / WeChat.exe / WechatAppEx.exe → DIRECT
qq.com / tencent.com / gtimg.com / qpic.cn / wechat.com / servicewechat.com → DIRECT
反重力 Antigravity → 启动脚本注入 HTTP_PROXY/HTTPS_PROXY/ALL_PROXY=127.0.0.1:7890
MATCH → PROXY
```

`packages/adapter/src/web.ts`：

- 先直连；
- 直连失败后读 WinINET `ProxyEnable/ProxyServer`；
- 用系统代理重试；
- 不主动启动代理，不使用 r.jina.ai 阅读器。

如果系统代理改成 PAC 模式，这段代码不解析 PAC；优先用 TUN 或保留静态代理。

旧的 `D:\Daughter-Solaris\tools\mihomo` 进程已停止，但 exe 文件可能还在；不要再让它抢 7891。

---

## 9. 备份

当前备份不是本地留档：

```text
打包到 %TEMP%
→ AES-256-GCM 加密
→ 上传百度网盘 /apps/daughter-backup
→ 删除临时文件
→ 本机不留副本
```

脚本：

```text
D:\Daughter-Solaris\scripts\backup-upload.mjs
```

计划任务：

```text
DaughterSolarisBackup
每天 03:00
```

成功记录：

```text
C:\Users\USER\daughter\log\backup.ndjson
```

Dashboard 的“备份”时间已改为读这个日志。  
`D:\daughter-backups` 里的 11/19 文件是旧版本地留档，不代表备份中断。

---

## 10. 红线与用户偏好

### 不能动

- `C:\Users\USER\daughter\core.md`：她爸写的宪法，除非用户明确要求。
- `principles.json`、`relations/people.json`、`scars.json`、`gaps.json`：她自己的东西。
- 不要打印/提交任何 token、密码、API key、备份密钥。
- 不要为了“看起来更好”加控制面板、参与度指标或替她判断的提示词；先看 `AGENTS.md` 和 `docs/ethics.md`。
- 不要安装到 C 盘；大文件/工具放 D 盘。
- 不要绕过 UAC。CameraEmulator 安装需要用户批准，当前未完成。

### 用户明确偏好

- QQ 和微信机制保持一致。
- 不设硬性发言频率上限；只节奏化投递/唤醒。
- 普通群缓存 10 条 / 3 分钟；@ 或点名强刷；家庭高级群 5 条 / 15 秒且不退避。
- 提醒不要反复轰炸；掉线一次只提醒一次。
- 所有发送必须写清 `to`，不允许猜最近会话。
- 表情发送前必须预览。
- 目标提醒不要用第二人称心理描述，不替她判断。
- 新实体提醒只合并事实，不直接断言候选关系。
- 梦要真的生成，不能写“没有”。
- PC 微信掉登录必须通知她。
- QQ/微信图片发送失败要明确返回原因，不能静默。

---

## 11. 尚未完成 / 下一步

优先级从高到低：

1. **QQ 扫码登录**：等用户扫码；登录后验证 `3001`、`qq_reply`、QQ 图片。
2. **QQ 掉线自动恢复**：看护任务当前仍 Ready；启动器已加锁。若要彻底关闭看护，需要管理员权限禁用任务。
3. **微信家庭群验证**：高级群 5/15 规则、群图/表情、群内回复。
4. **Live2D 形象**：设计在 `docs/design/live2d-avatar.md`，尚未实现/验证。
5. **QQ 原生双向视频/语音**：设计在 `docs/design/qq-native-video.md`；KoishiRTC 方案需要 Windows QQ 9.9.36 测试副本，生产目前是 SnowCat 9.9.37-54395，不能直接升级生产。
6. **CameraEmulator**：`D:\OhWhale\CameraEmulator-0.1.0a1` 已复制，COM 注册需要 UAC；用户不在时不操作。
7. **Dream 机制**：醒来自动做梦已接入，但尚未观察到真实生成结果，需要验证。
8. **清理未跟踪文件**：
   - `packages/adapter/src/plugin.ts.bak-tdz-20261119-222730`
   - `scripts/__pycache__/`
   - `scripts/start-wechat-services.cmd`
   - `tools/mihomo/`（旧代理残留，确认不再使用后清理）

---

## 12. 交接检查清单

- [ ] `git status` 干净或明确知道未提交文件
- [ ] `pnpm check` 通过（注意 core.md 历史告警不要擅自 approve）
- [ ] 宿主插件已构建，`plugin-reloaded` 日志已出现
- [ ] 微信 sidecar 3002 连着，手机解锁
- [ ] QQ 3001 连着且账号在线
- [ ] Dashboard 7788 能看到微信/QQ 队列
- [ ] 系统代理 7890，QQ/微信规则为 DIRECT
- [ ] 远程备份 `backup.ndjson` 最新成功时间正常
- [ ] 没有把 secrets 写进文档/提交
