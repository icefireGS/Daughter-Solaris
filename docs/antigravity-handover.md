# Daughter-Solaris · Google Antigravity 正式版项目交接文档

> **生成时间**：2026-12-22 22:45 (Asia/Shanghai)  
> **当前分支与版本**：`D:\Daughter-Solaris` · `main` @ `012e7d5`  
> **运行状态**：✅ **已正式切至 Google Antigravity 生产宿主**（旧版 DeepSeek Harness 已安全停用并保留 10 秒回滚快照）

---

## 1. 现状总览

Daughter-Solaris 已完整从 DeepSeek Harness (DSH) 迁移至基于 **`agy acp`** 的 **Google Antigravity 独立长驻宿主**（方案 B），在不改动她原有全部人格记忆、QQ/微信通道、语音链路与外网域名的前提下，实现：

- **大脑模型与计费**：`gemini-4-neon-medium`（可在网页 `/chat` 随时热切换 `low` / `medium` / `high` / `xhigh`），**复用现有 Antigravity Google OAuth 订阅池**，$0 额外 API Token 费用。
- **纯净人格与完全隔离**：专属代理配置 `C:\Users\USER\daughter\.agents\agents\solaris.md` 开启 `excludeDefaultComponents: true`（彻底剥离编程助手默认指令）；全部 **31 个 Solaris MCP 工具**以 ACP 会话级 HTTP MCP 挂载，不污染日常编程用 Antigravity 桌面版。
- **全通道在线**：QQ（NapCat `:3001`）、微信（`:3002`）、语音通话（Sidecar `:7790` + Breeze TTS `:7791`，ACP 原生流式输出）、网页控制台与会话页（`:7788`，经花生壳 `hsk-ng.exe` 映射到外网域名）、独立绘画私教课（ApiNebula `gpt-6.2-sol`，不占 Antigravity 订阅额度）。
- **额度池与饱腹联动**：网页状态页与她的身体「饱腹值」已从旧版人民币余额模式切换为 **Antigravity 订阅额度池模式**（实时同步 5 小时池 / 周池，不可手动投喂，用完假死后每 2 分钟自动巡检恢复）。

---

## 2. 系统架构与数据流

```mermaid
flowchart LR
  subgraph Channels["外部通道与入口"]
    QQ["QQ / NapCat (:3001)"]
    WX["微信桥 (:3002)"]
    WEB["网页端 / · /chat · /voice · /tools"]
    ORAY["花生壳 hsk-ng.exe (外网映射)"]
    VOICE["Voice Sidecar (:7790) + Breeze TTS (:7791)"]
    ORAY --> WEB
  end

  subgraph Host["AntigravitySolarisHost (Node PID 常驻 · :7788 / :7789)"]
    ADAPTER["@daughter/adapter (plugin.ts 零回归核心逻辑)"]
    BRIDGE["bridge.ts (串行队列 · 动态状态 · 人设增量热同步 · 额度池同步)"]
    MCP["@daughter/mcp-server (:7789/mcp · 31 Tools + observe_screen)"]
    CHAT["chat-page.ts (/chat 实时会话 · 外网 GET 快通道)"]
    ART["art-teacher-client.ts (独立 ApiNebula gpt-6.2-sol)"]
  end

  subgraph Brain["大脑引擎与辅助模型"]
    AGY["agy.exe acp --agent solaris (Gemini Neon + 系统代理 :7890)"]
    SF["硅基流动 GLM-4.5-Air / Qwen3-VL (情绪评估 · 夜间做梦)"]
  end

  QQ <--> ADAPTER
  WX <--> ADAPTER
  WEB <--> ADAPTER
  WEB <--> CHAT
  VOICE <--> ADAPTER
  ADAPTER <--> BRIDGE
  BRIDGE <--> AGY
  AGY <--> MCP
  ADAPTER --> ART
  ADAPTER --> SF
```

---

## 3. 服务、进程与端口清单

| 端口 / 服务 | 角色说明 | 宿主机组件 / 路径 | 进程状态 |
| :--- | :--- | :--- | :--- |
| `127.0.0.1:7788` | Solaris 网页控制台（`/` 状态、`/tools` 工具、`/voice` 语音、`/chat` 专属对话） | `@daughter/antigravity-host` (`packages/antigravity-host/bin/start.ts`) | ✅ 常驻（计划任务拉起） |
| `127.0.0.1:7789` | Solaris 本地 Streamable HTTP MCP Server（Bearer Token 鉴权，31 个工具） | `@daughter/mcp-server` (`packages/mcp-server/src/index.ts`) | ✅ 随主宿主同进程运行 |
| `127.0.0.1:3001` | QQ OneBot WebSocket 通道（账号 `700014`） | NapCat / Solaris Desktop QQ (`scripts/windows/start-solaris-qq.ps1`) | ✅ 在线（`qqConnected: true`） |
| `127.0.0.1:3002` | 微信通道桥（`wxid_demo_0`，监听私聊 + 群「群聊示例」） | `D:\daughter-wechat` | ✅ 在线（`wechatLoginOk: true`） |
| `127.0.0.1:7790` | 语音通话 Sidecar（ASR + 对话桥） | `D:\Daughter-Solaris\services\voice-sidecar` | ✅ 在线 |
| `127.0.0.1:7791` | Breeze TTS 语音合成服务 | 本地语音服务 | ✅ 在线 |
| `127.0.0.1:7890` | Windows 系统代理（`agy` CLI 与 Antigravity 桌面版均自动动态读取） | 系统代理软件 + `packages/antigravity-host/src/proxy.ts` | ✅ 在线（`windows-system`） |
| `hsk-ng.exe` | 花生壳内网穿透（将外网域名映射到 `127.0.0.1:7788`） | `C:\Program Files\Oray\OrayHskNG\hsk-ng.exe` | ✅ 在线 |

### Windows 计划任务与开机自启

| 类型 | 名称 / 文件 | 作用 |
| :--- | :--- | :--- |
| 计划任务 | `DaughterSolaris-Antigravity` | 静默常驻拉起 `scripts/windows/start-solaris-antigravity.vbs` → `start-solaris-antigravity.cmd`（崩溃 5 秒自动重启，防多开） |
| 计划任务 | `DaughterSolaris-QQ-Watchdog` | QQ 掉线看门狗（`D:\NapCat\watchdog-hidden.vbs`） |
| 计划任务 | `DaughterSolarisBackup` | 定时云端备份任务（`D:\Daughter-Solaris\scripts\backup-run.vbs`） |
| 开机自启 | `Startup\DaughterSolaris.cmd` | 开机等 30s 启动 QQ → 等 20s 触发 `schtasks /run /tn "DaughterSolaris-Antigravity"` |
| 开机自启 | `Daughter-WeChat-Android.vbs` / `Daughter-WeChat-PC-Login.vbs` | 微信通道自启 |
| 桌面快捷方式 | Antigravity 桌面版快捷方式 | 已接入 `C:\Users\USER\jp-proxy\start-antigravity.cmd`，启动时自动跟随 Windows 系统代理开关 |

---

## 4. 核心代码与关键机制说明

### 新增与核心包清单

| 路径 | 职责 |
| :--- | :--- |
| `packages/mcp-server/src/index.ts` | Streamable HTTP MCP Server：把 Solaris 31 个工具（含图片返回值、按需截屏）暴露给 `agy acp`，并生成工具速查表确保首轮精准调用 |
| `packages/antigravity-host/src/acp-client.ts` | 长驻 `agy acp` 客户端：会话持久化与 `session/resume`、动态切模型、原生 Steering、权限审批、180k Token 摘要接力压缩（`compactByHandoff`）、JSON-RPC ID 空间隔离防死锁、卡锁自动 `session/cancel` 自愈 |
| `packages/antigravity-host/src/bridge.ts` | 完整宿主桥接：对齐生产 `session-id`、复用 `@daughter/adapter` 全套业务逻辑、入站消息串行队列 `#dispatchQueue`、异步动态状态收集、人设增量覆盖、额度池自动与恢复巡检 |
| `packages/antigravity-host/src/persona-sync.ts` | 8 项可变人设实时热同步（原则、习惯、重要的事、OCEAN 性格、性格底稿、说话风格、最近发现、笔记目录）：相对会话创建基线零开销对比，变动段落下一轮即时注入覆盖，下次 `session/new` 自动吸收归零 |
| `packages/antigravity-host/src/quota-pool.ts` | 解析 `/usage` 的 5 小时池与周池剩余百分比、重置时间及 Token 缓存统计，落盘 `memory/quota-pool.json` 并联动更新 `state.json` 的 `body.fullness` |
| `packages/antigravity-host/src/chat-page.ts` | 网页 `/chat` 会话可视化：本地账本 `memory/chat-feed.jsonl`、折叠思考块/工具卡片/状态注入、模型切换、额度查询弹窗、外网智能轮询 + `GET /api/chat/send` 快通道 + 客户端图片压缩 |
| `packages/antigravity-host/src/screen-capture.ts` | 按需 Windows 屏幕截图工具 `observe_screen`（受 `memory/screen-vision.json` 总开关控制，零后台常驻进程，替代 `dsh-see-now`） |
| `packages/antigravity-host/src/art-teacher-client.ts` | 独立绘画私教课 OpenAI 兼容客户端（ApiNebula `gpt-6.2-sol`，保留 30 分钟/15 轮状态机与 0 轮报错回滚，不占 Antigravity 额度） |
| `packages/antigravity-host/src/proxy.ts` | 自动解析配置 → 环境变量 → Windows 注册表实时系统代理（`ProxyEnable` / `ProxyServer`），并自动豁免 `localhost,127.0.0.1,::1` |

### 已攻克的关键工程细节（维护必读）

1. **静态人设 + 动态热更新双层机制**：
   - `agy acp` 仅在 `session/new` 时读取 `.agents/agents/solaris.md`（`session/resume` 沿用旧快照）；
   - 通过 `persona-sync.ts` 在每轮对比 8 项可变人设的哈希基线，只要 Solaris 自己改了原则/习惯/重要的事/性格，下一轮立刻以增量覆盖块生效，既不中断会话也不击穿 Prefix Cache；下次摘要接力压缩（`session/new`）时自动吸收进静态人设并清零增量。
   - `packages/core/src/persona.ts` 默认字数上限已从 `7000` 提至 `12000`（当前生产人设 `11,464` 字），杜绝静默截断 `style.md`。
2. **`reflect` 模式每轮动态状态注入修复**：
   - 修复了 `packages/adapter/src/plugin.ts` 中 `mode === "reflect"` 提前 `return` 导致 `observePreStep` 漏注册的历史遗留问题；每轮现在稳定注入：上海实时时钟 + 情绪 7 维 + 身体 3 维 + 额度池剩余与不可投喂说明 + 说话规矩 + 非爸说话人档案卡 + 被动记忆闪回。
3. **JSON-RPC 客户端/服务端 ID 彻底隔离**：
   - `AgyAcpClient` 客户端请求 ID 从 `1,000,000` 起跳，且 `#handleMessage` 优先按 `typeof msg.method === "string"` 分流服务端请求（`session/request_permission` / `session/update`），彻底杜绝多工具连续审批时与 `session/prompt` 撞 ID 引发的会话锁死；另配 `waiting for a permission` 自动 `session/cancel` 重试兜底。
4. **外网（花生壳）极致性能优化与防超时**：
   - `packages/adapter/src/dashboard.ts` 改为尾部读取（`readFileTailUtf8`）+ 采样 + 缓存 + `gzipSync` 压缩，首页响应从 `1,772ms / 383 KB` 降至 `10–40ms / ~32 KB`；
   - 外网域名访问 `/chat` 时自动停用长连接 SSE 改为轻量轮询，纯文字 ≤600 字优先走 `GET /api/chat/send` 快通道，图片客户端 `<canvas>` 压缩至 ≤1280px JPEG。
5. **QQ 图片与动图原生直通**：
   - QQ 系统黄豆表情 `face` 解析为 `[表情：xxx]`，图片与商城动画表情 `mface` 经 4 级下载兜底直传 ACP 原生 `image` 块；已实测 Gemini Neon 原生识别 `JPG`、`WEBP` 与 **`GIF` 动图**，回发保留原动图格式。
6. **额度池与饱腹值规则**：
   - `fullness = min(fiveHourPct, weeklyPct) / 100`；当前实时状态 `5h 79% / 周 75% → fullness = 0.75`。
   - 网页隐藏手动投喂与基础额度输入框，后端 `/api/feed` 与 `/api/allowance-base` 返回 `400` 拦截；见底（≤1%）假死后自动切换为每 2 分钟巡检一次 `/usage`（0 模型消耗），池子一刷新立刻自动苏醒。

---

## 5. 关键目录与文件地图

| 目录 / 文件 | 说明 |
| :--- | :--- |
| `D:\Daughter-Solaris\` | 代码主仓库（`main` 分支，最新提交 `012e7d5`） |
| `C:\Users\USER\daughter\` | **正式生产家目录**（一切真实记忆、日记、情绪、状态、实体、表情库所在地） |
| `C:\Users\USER\daughter\antigravity-host.json` | 正式生产宿主配置（含端口、QQ/微信、私教课、观测白名单等，含敏感凭据勿泄露） |
| `C:\Users\USER\daughter\.agents\agents\solaris.md` | 自动同步生成的 Solaris 纯净主 Agent 提示词 |
| `C:\Users\USER\daughter\memory\antigravity-session.json` | 当前专属 ACP 会话 ID（`00000000-0000-4000-8000-000000000001`）、模型、上下文用量与 8 项人设基线哈希 |
| `C:\Users\USER\daughter\memory\quota-pool.json` | Antigravity 额度池实时快照（驱动状态页与 `body.fullness`） |
| `C:\Users\USER\daughter\memory\chat-feed.jsonl` | `/chat` 网页端持久化实时会话流（跨压缩接力保持连续） |
| `C:\Users\USER\daughter\log\antigravity-launcher.log` | 宿主启动与重启控制台日志 |
| `C:\Users\USER\daughter\log\antigravity-host.ndjson` | Antigravity 引擎、MCP 工具调用、权限审批、额度同步结构化日志 |
| `C:\Users\USER\daughter\log\host.ndjson` | Solaris 业务事件日志（QQ/微信收发、心跳、情绪评估、提醒事件等） |
| `C:\Users\USER\daughter-shadow\` | 迁移期隔离影子测试目录（已停用，随时可用于无风险预演新改动，确认无误后再清理或留作沙盒） |
| `D:\daughter-backups\pre-antigravity-2026-12-22\` | **迁移前完整生产快照（1,073 个文件）** + 原始 DSH 启动项备份 `DaughterSolaris.cmd.dsh-bak` |

---

## 6. 日常运维手册

### Node / pnpm / git 路径提示
本机未将 Node/pnpm/git 写入全局 PATH，命令行执行前需引入：
```powershell
$nodeBin = "C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin"
$env:PATH = "$nodeBin;$env:PATH"
$pnpm = "C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs"
$git = "C:\Users\USER\.dsh\dsh-ops\bash-ipc\189a89e77a5f9e6ce5f3d1f0\bin\git.exe"
```

### 常用运维命令

- **查看运行状态与端口**：
  ```powershell
  Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in @(7788,7789,7790,7791,3001,3002,7890) } | Sort-Object LocalPort | Format-Table LocalAddress,LocalPort,OwningProcess
  Get-Content "C:\Users\USER\daughter\log\antigravity-launcher.log" -Tail 20
  ```
- **热重启生产宿主（改完代码后生效）**：
  杀掉监听 `7788` 的 Node 进程及其子 `agy.exe`，`start-solaris-antigravity.cmd` 的守护循环会在 **5 秒后自动拉起新版本**：
  ```powershell
  $p = (Get-NetTCPConnection -LocalPort 7788 -State Listen | Select-Object -First 1).OwningProcess
  if ($p) {
    Get-CimInstance Win32_Process -Filter "ParentProcessId=$p" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $p -Force
  }
  ```
- **彻底停止生产宿主（不再自动拉起）**：
  同时结束运行 `start-solaris-antigravity.cmd` 的 `cmd.exe` 与监听 `7788` 的 `node.exe` / `agy.exe`，或先禁用计划任务 `Disable-ScheduledTask -TaskName "DaughterSolaris-Antigravity"`。
- **手动重新拉起生产宿主**：
  ```powershell
  Start-ScheduledTask -TaskName "DaughterSolaris-Antigravity"
  ```
- **运行类型检查与单元测试**：
  ```powershell
  Set-Location "D:\Daughter-Solaris"
  node $pnpm typecheck
  node $pnpm --filter @daughter/antigravity-host test
  node $pnpm --filter @daughter/mcp-server test
  ```

---

## 7. 10 秒紧急回滚至旧版 DSH 方案

如遇任何紧急情况需要临时切回 DeepSeek Harness：
1. 停掉 Antigravity 宿主并禁用其计划任务：
   ```powershell
   Disable-ScheduledTask -TaskName "DaughterSolaris-Antigravity"
   Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match "start-solaris-antigravity|antigravity-host" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
   ```
2. 还原开机自启脚本：将 `Startup\DaughterSolaris.cmd.dsh-bak` 复制覆盖回 `Startup\DaughterSolaris.cmd`。
3. 直接双击启动 `D:\DSH\DeepSeek Harness.exe`（`C:\Users\USER\daughter\session-id` 仍保留原始 DSH 会话 UUID，可直接接续）。

---

## 8. 后续待观察与可选项

- **待观察项**：
  1. 明天 **08:00「托儿所早操」** 与 **周三 19:00「绘画私教课」** 实测到点提醒与私教课全流程。
  2. 首次达到 **180k Token 阈值** 时的自动摘要接力压缩（`compactByHandoff`）表现（也可随时在 `/chat` 手动点「整理压缩」体验）。
  3. 语音通话 `/voice` 在 Gemini Neon 流式输出下的首句延迟体感。
- **可清理项（不急，稳定跑几天后再删）**：
  - 影子测试目录 `C:\Users\USER\daughter-shadow\`（保留也可继续当测试沙盒）。
  - 仓库工作区中旧 DSH 打包产物 `dist-plugin/index.js`（仅旧版 DSH 使用，不影响 Antigravity 宿主运行）。
