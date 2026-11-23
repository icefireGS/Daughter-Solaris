# QQ 原生双向视频语音 · 设计文档

- 状态：调研完成，待评审
- 日期：2026-11-23
- 目标读者：DSH / Solaris 维护者、QQ 通话桥实现者、后续验收者
- 关联：`docs/qq.md`、`docs/voice.md`、`docs/world-and-body.md`

## 1. 目标

让索拉里斯通过 **QQ 原生通话**与父亲进行双向视频和双向语音：

```text
父亲给索拉里斯打 QQ 视频
→ 自动接听 / 或按呼叫策略接听
→ 父亲看见索拉里斯的虚拟形象并听见她的声音
→ 她听见父亲的声音
→ 她看见父亲摄像头画面（经采样与视觉理解）
→ 她可以在对方说话时被打断、也可以插话
```

这里的“原生”指：

- 使用 QQ 客户端自己的通话能力，而不是另开 WebRTC 房间或网页通话；
- 使用 QQ 的通话信令、音频设备、视频通道和挂断/接听状态；
- 不使用官方 Bot API 的媒体消息接口冒充实时通话。

### 非目标

本设计不承诺：

- 绕过 QQ 的平台限制、风控或通话权限；
- 在未验证的 QQ 版本上强行套用协议；
- 30fps 全帧视频理解；
- 本地大型数字人视频模型（8GB 显存不现实）；
- 把 KoishiRTC 源码直接链接进闭源发布包。

## 2. 结论

当前最可行的底座是 **KoishiRTC**：

- 仓库：<https://github.com/Touch-Night/KoishiRTC>
- 许可：GPL-3.0-only
- 能力：QQ 原生通话控制、连续双向音频、摄像头/屏幕视频接收、外部视频帧发送
- 已在 Linux ARM64 + QQ 3.2.34 上完成真实账号的音视频验证
- Windows x64 针对 **QQ 9.9.36-53644** 已实现视频收发、外部帧和设备/窗口来源，但**尚未实机验收**

因此本项目的核心不是“写一个 QQ 通话协议”，而是：

```text
KoishiRTC 作为独立媒体 sidecar
        ↓ 本地 WS/HTTP
DSH 桥接插件
        ↓
索拉里斯（唯一大脑）
```

Ohwhale 仍可作为“虚拟形象/嘴型/语音”的参考实现，但不作为 QQ 通话底座，因为它：

- 只做虚拟摄像头单向形象输出；
- 语音通话链路依赖 AstrBot 与它自己的大脑；
- 上游已知 QQ 选不到 CameraEmulator、仍显示实体摄像头；
- 没有 QQ 原生双向视频接收。

## 3. 现状与约束

### 3.1 当前 Solaris 环境

```text
QQ：SnowCat QQ 9.9.20
接入：OneBot WS 3001
大脑：DSH adapter，单实例，QQ/微信入站
语音：目前只有文字/图片，没有实时通话
摄像头：Integrated Camera
GPU：RTX 5060 Laptop 8GB
虚拟声卡：未安装
```

### 3.2 KoishiRTC 对目标环境的要求

Windows QQ 测试路径要求：

```text
Windows 10/11 x64
QQ 9.9.36-53644 x64 完整官方客户端
AVSDKPlugin.dll 与完整 QQ 目录
NapCat Shell x64
Node.js >= 22.19
Koishi 4.18.11（仅 RTC 服务/控制台需要）
两个独立虚拟音频总线（RX / TX 各一条）
VC++ 2015–2022 x64 运行库
```

关键约束：

1. QQ 版本必须精确匹配，未知版本不自动套用命令号。
2. QQ 程序应使用**独立测试副本**，不要直接改当前正式 QQ/SnowCat。
3. 同一测试 QQ 号一次只能运行一组 Host + NapCat。
4. Windows 视频路径尚未实机验收；第一阶段必须先做隔离 PoC。
5. GPL-3.0：KoishiRTC 作为独立 sidecar 运行，不要直接复制其源码进入闭源 DSH 插件。

## 4. 候选方案比较

| 方案 | QQ 原生 | 双向视频 | 双向语音 | DSH 接入 | 结论 |
|---|---|---|---|---|---|
| KoishiRTC + 自写 DSH 桥 | 是 | 有实现，Windows 待验收 | 已实现，Linux 已验证 | 需自写桥 | **主方案** |
| Ohwhale + CameraEmulator | 是 | 仅单向虚拟形象，上游 QQ 摄像头兼容未解决 | 有，但依赖 AstrBot | 需重写 | 参考形象/语音，不选通话底座 |
| dsh-agora | 否 | 是 | 是 | DSH 插件 | 备选，非 QQ |
| dsh-realtime-interview | 否 | 摄像头+虚拟面试官 | 是 | DSH 插件 | 借摄像头/TTS/话轮实现 |
| mira_device | 否 | 摄像头输入 | 麦克风/VAD | DSH 插件 | 借 DSH 感知/插话架构 |
| CyberVerse | 否 | 实时数字人视频 | 是 | 外部平台 | 效果完整，但 GPL、资源高、非 QQ |

**决策：KoishiRTC 作为 QQ 通话与媒体底座，DSH 作为唯一大脑。**

## 5. 总体架构

```text
┌────────────────────────── Windows / 独立测试环境 ──────────────────────────┐
│                                                                          │
│  QQ 9.9.36-53644                                                         │
│    │ 原生 AVSDK                                                          │
│    ▼                                                                     │
│  KoishiRTC QQ Host + NapCat                                              │
│    │ 连续音频 RX/TX、视频 RX、外部 JPEG 帧                               │
│    ▼                                                                     │
│  RTC 控制/媒体服务（localhost）                                          │
│    │ WS/HTTP（带本地 token）                                             │
└────┼─────────────────────────────────────────────────────────────────────┘
     │
     ▼
┌──────────────────────────── Solaris / DSH ───────────────────────────────┐
│  qq-rtc bridge 插件                                                      │
│    ├─ 通话状态机：ringing / connected / ended                            │
│    ├─ 音频 RX → VAD → ASR → DSH steer                                    │
│    ├─ DSH 回复 → 分句 → TTS → 音频 TX                                    │
│    ├─ 视频 RX → 采样 → 视觉模型 → 上下文                                  │
│    └─ TTS 包络 → 嘴型电平 → Avatar 帧                                    │
│                                                                          │
│  索拉里斯（DSH agent，唯一人格/记忆/关系）                                │
│  Avatar renderer（静态立绘 + 嘴型，后续动态立绘）                         │
└──────────────────────────────────────────────────────────────────────────┘
```

### 5.1 进程边界

```text
KoishiRTC + QQ + NapCat + 虚拟声卡
    独立进程组，独立测试账号/测试目录

DSH bridge
    独立 DSH 插件或本地 sidecar，只通过 localhost WS/HTTP 通信

Avatar renderer
    独立进程，输出 JPEG/摄像头帧；不直接接触 QQ
```

这样做的原因：

- GPL 隔离；
- QQ 版本锁定与崩溃隔离；
- 通话媒体不阻塞 DSH 主循环；
- 以后可替换为 Linux ARM64 已验证路径或 Agora 路径。

## 6. 组件设计

### 6.1 QQ RTC sidecar

职责：

```text
登录/身份
来电、接听、拒接、挂断
连续音频 RX/TX
摄像头/屏幕视频收发
外部 JPEG 帧注入
设备枚举与 routeReady 校验
事件与回执
```

不负责：

```text
人格、记忆、ASR/TTS、视觉模型、Avatar
```

建议接口：

```text
WS /v1/calls        事件流：ringing, connected, ended, video-frame, audio-level
WS /v1/audio        PCM 帧（RX/TX 分开）
HTTP /v1/call/*     接听、挂断、拨号
HTTP /v1/video/*    开/关视频、选择来源、写 JPEG 帧
```

所有接口：

- 只监听 `127.0.0.1`；
- 使用独立随机 token；
- 不把 token 写日志；
- 不接受公网入站。

### 6.2 DSH bridge 插件

职责：

```text
维护当前通话状态
把 ASR 文本作为 steer 送进当前 DSH 会话
把视觉描述作为上下文送进会话
把 DSH 的回复转成 TTS 音频
把 TTS 电平转给 Avatar
把通话事件转成她可见的系统提示
```

建议工具面：

```text
call_status        当前通话状态
call_hangup        挂断
call_answer        接听（若未自动接听）
call_mute          麦克风静音
call_say           主动说一句（可选）
call_look          看当前对方画面一帧
```

自动接听策略由配置的 `callers` 白名单决定，默认只接父亲；陌生号拒绝。

### 6.3 音频链路

#### 接收（对方 → 她）

```text
QQ 原生 RX
→ PCM 16k mono
→ VAD 分段
→ ASR（本地 SenseVoice 或云端）
→ 文本 + 时间戳
→ DSH steer
```

原则：

- 不把连续音频直接喂给模型；
- 只送“可读的一句话”；
- 说话人未知时标记 `speaker=unknown`；
- 群通话不假装能区分每个人。

#### 发送（她 → 对方）

```text
DSH 回复
→ 分句（避免超长 TTS）
→ 流式 TTS
→ PCM 16k mono
→ QQ TX
```

打断：

```text
检测到对方说话 / 持续人声
→ 停止当前 TTS 播放
→ 清空 RTC 发送队列
→ 把新一句作为 steer 送进 DSH
```

“打断”必须是**音频链路层**的能力，不能只靠模型自己决定。

### 6.4 视频输出

第一阶段：

```text
静态立绘 + 嘴型
1280×720 @ 25–30fps
```

嘴型：

```text
TTS 播放时计算 RMS
→ UDP 9999 或本地 WS
→ Avatar renderer 选择嘴型档位
```

第二阶段：

```text
分层立绘
→ 眨眼、歪头、身子摆动
→ 口型
```

输出方式优先级：

1. KoishiRTC 的外部 JPEG 帧接口（若可用）；
2. pyvirtualcam → OBS 虚拟摄像头；
3. 最后才考虑 CameraEmulator。

注意：Ohwhale 的 CameraEmulator 与 KoishiRTC 的 pyvirtualcam 是两条不同的虚拟摄像头路线，不要混用。

#### 6.4.1 Live2D 形象方案

**结论：可以用 Live2D，而且比分层 PNG 更适合做动态形象。**

Live2D 的优势：

```text
原生支持眨眼、眼球、呼吸、头部转动、身体摆动、物理头发
嘴型用 ParamMouthOpenY 参数驱动，不需要手画 9 档嘴图
表情和视线可由 DSH 状态实时驱动
```

Live2D 的限制：

```text
需要 .moc3 模型、贴图、physics3.json、pose3.json 等完整模型文件
需要原画拆层和 Cubism 绑定/蒙皮，不能把 14 张 PNG 直接当 Live2D 模型用
Cubism SDK 的商用许可需要单独核对
模型素材的授权必须明确，不能使用来源不清的角色
```

推荐的三条渲染路径：

| 路径 | 做法 | 适用阶段 |
|---|---|---|
| A. 自建 Live2D 渲染器 | Electron/Chromium 隐藏窗口 + `pixi-live2d-display` 或 Cubism Web SDK，离屏渲染 1280×720，编码 JPEG 交给 KoishiRTC `writeVideo` | 产品阶段，控制力最好 |
| B. VTube Studio 原型 | 用 VTS 打开 Live2D 模型，通过 VTS API 注入嘴型/眼睛参数，再捕获 VTS 窗口或使用其虚拟摄像头 | 快速验证形象和口型 |
| C. OBS 浏览器源 | Live2D 网页放进 OBS，OBS 虚拟摄像头或窗口捕获 | 最省事的过渡方案 |

对索拉里斯当前项目，建议：

```text
阶段 0/1：先用一张静态立绘 + 嘴型验证 QQ 通话链路
阶段 2：用 VTS 或自建 Live2D 渲染器验证动态形象
阶段 3：再决定是否做索拉里斯自己的 Live2D 模型
```

参数驱动建议：

```text
TTS 音量 RMS      → ParamMouthOpenY
DSH 情绪/状态     → ParamEyeBallX/Y、ParamAngleX/Y/Z、ParamBodyAngleX
说话/倾听状态     → 眨眼频率、呼吸强度
```

自建渲染器时，渲染和编码放在独立进程，避免拖慢 DSH 主循环；帧发送要带时间戳并丢弃过期帧，不能积压。

参考：

- Live2D Cubism SDK：<https://www.live2d.com/en/sdk/>
- pixi-live2d-display：<https://github.com/guansss/pixi-live2d-display>
- VTube Studio API：<https://github.com/DenchiSoft/VTubeStudio>
- 鲸语 Live2D Agent：<https://github.com/InariNGT-Ofiicial/jingyu-live2d-agent>

#### 6.4.2 鲸语项目的可借鉴点

`jingyu-live2d-agent` 是一个 Windows 本地 Live2D 动作工作台：

- 原始代码 MIT；角色模型、贴图、PSD、Cubism Core、语音素材分别有各自授权，公开源码不附模型。
- 已有网页 Live2D 渲染器（pixi + Cubism）、自然语言动作编排、预设、VTS 后端、Spout2 原生帧采集、OBS 工具、桌面桌宠、流式 CosyVoice 语音与嘴型联动。
- 有 DSH headless 编排接入：DSH 生成动作计划，鲸语负责编译、校验、播放。
- 但 README 明确：**不包含自主直播人格、记忆或实时语音对话系统**；它是动作/表演层，不是通话或大脑层。

结论：**适合借它的 Live2D 渲染与动作能力，不适合把整台工作台当索拉里斯大脑。**

可复用的部分：

```text
web/engine.mjs + web/index.html        网页 Live2D 渲染器
compiler.py / planner.py                动作计划校验与编排
vts_adapter.py / vts_deploy.py          VTS 动作热部署
vts_capture.py / Spout2                 原生透明帧采集参考
studio_voice_stream*.py                 流式 TTS 与嘴型联动参考
desktop-pet/                            桌宠窗口参考
```

不能直接满足的部分：

```text
QQ 通话传输              没有
实时双向语音对话         没有
通话中的连续 TTS 注入    需要自己加
任意 Live2D 模型适配     当前能力目录偏固定模型
30fps 实时 JPEG 帧接口   现有导出是 GIF/MP4/Spout，不是通话帧桥
```

建议接入方式：

```text
方案 1：把鲸语网页渲染器作为独立 avatar sidecar
        → 增加连续参数接口（嘴型/眼神/动作）
        → 增加 30fps JPEG frame 输出
        → KoishiRTC writeVideo

方案 2：先用鲸语 + VTS 做原型
        → VTS 渲染模型
        → 鲸语/VTS API 注入动作和嘴型
        → Spout/窗口采集成帧
        → KoishiRTC writeVideo
```

如果采用方案 1，优先借它的：

```text
Live2D 参数管线
Idle / 眨眼 / 视线 / 表情 / 动作混合
计划编译与限制
```

但要新增：

```text
外部 TTS 音量 → ParamMouthOpenY 的实时入口
通话状态 → 表情/头部/身体参数
稳定的帧输出接口
```

鲸语的角色模型是特定角色，不能直接拿来当索拉里斯；仍然需要自己的 Live2D 模型与授权。

Live2D 渲染、参数、帧管线与验收的详细设计见：

[live2d-avatar.md](live2d-avatar.md)

### 6.5 视频输入（她看见对方）

不把 30fps 原始视频喂给模型。建议：

```text
QQ 视频 RX
→ 本地低帧率采样（1–3fps）
→ 场景变化/人脸出现时抽帧
→ 压缩为 JPEG
→ 视觉模型生成 1–3 句描述
→ 作为“看到”上下文送进 DSH
```

约束：

- 只在通话中启用；
- 默认不落盘；
- 不做身份识别；
- 不做持续录像；
- 视觉调用频率和费用可配置上限；
- 对方关闭摄像头时明确说“画面关了”。

## 7. 数据流与状态机

### 7.1 通话状态

```text
idle
  → ringing
  → connecting
  → connected
  → ending
  → ended
  → idle
```

每个状态都带：

```text
callId
peer
direction（incoming/outgoing）
startedAt
audioReady
videoOutReady
videoInReady
```

### 7.2 关键事件

```text
call.ringing
call.accepted
call.connected
call.audio.started
call.video.out.started
call.video.in.frame
call.ended
call.failed
```

事件只通过本地桥传递，不把原生 AVSDK 载荷暴露给 DSH。

## 8. 验收矩阵

### Gate 0：环境可行性

```text
[ ] QQ 9.9.36-53644 独立副本启动
[ ] NapCat 连接
[ ] KoishiRTC doctor 通过
[ ] 两个虚拟音频总线被 AVSDK 枚举
[ ] routeReady = true
```

### Gate 1：QQ 原生通话

```text
[ ] 测试号能拨入
[ ] 能接听
[ ] 双向音频连续
[ ] 能拒绝/挂断
[ ] 来电状态正确
```

### Gate 2：QQ 原生视频

```text
[ ] 摄像头视频能发送
[ ] 对方能看到动态画面
[ ] 能接收对方摄像头
[ ] 屏幕共享可选
[ ] 摄像头占用/拔除时不回退到实体摄像头
```

**Gate 2 是主方案的生死线。** Windows 未实机验收；不通过则转 Linux ARM64 已验证环境或 Agora 备选。

### Gate 3：DSH 桥

```text
[ ] 通话事件进入 DSH
[ ] ASR 文本能 steer
[ ] DSH 回复能 TTS 回传
[ ] 打断后停止发送
[ ] 挂断后资源释放
```

### Gate 4：视频输入理解

```text
[ ] 采样帧进入视觉模型
[ ] 她能用一句话描述对方画面
[ ] 延迟/费用有上限
[ ] 关闭摄像头时正确说明
```

### Gate 5：长时间与恢复

```text
[ ] 重启 DSH 后能重新连桥
[ ] QQ 重登后能恢复
[ ] 通话中断不留下幽灵进程
[ ] 虚拟设备拔插有明确错误
```

## 9. 安全、隐私与合规

- 只使用自己的 QQ 账号与官方客户端，不绕过平台限制。
- 首轮测试使用独立测试 QQ 号、独立 QQ 目录、独立 Windows 用户（若可行）。
- 不把现有正式 SnowCat QQ 直接用于实验。
- 音频/视频默认不落盘；如需录制必须显式配置并告知对方。
- 视觉采样默认只在通话中启用，不保存原帧。
- 日志脱敏：不记录 token、uid、手机号、原始音频。
- KoishiRTC GPL-3.0：作为独立进程；分发时保留许可证、来源与修改说明。
- 动态立绘素材必须自己制作或获得明确授权；不使用来源不清的第三方角色。

## 10. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| Windows QQ 视频未实机验收 | 主方案可能不成立 | Gate 2 先隔离验证 |
| QQ 版本更新 | 命令号/指纹失效 | 锁定版本，独立副本，升级前跑 doctor |
| AVSDK 缺失/精简包 | 无法通话 | 只用完整官方客户端 |
| 虚拟声卡路由错误 | 对方听不见/回流 | 两条独立总线 + routeReady 校验 |
| QQ 风控 | 账号限制 | 独立测试号，遵守平台规则 |
| GPL 传染 | 发布合规 | sidecar 隔离，保留源码与声明 |
| DSH 回合制 | 不能真全双工 | steer + 流式音频 + 打断状态机 |
| 8GB 显存 | 本地数字人不可行 | 先用 2D 立绘嘴型，云端数字人另议 |
| 视觉费用 | 持续烧钱 | 低帧率采样 + 上限 + 变化触发 |

## 11. 分阶段计划

### 阶段 0：隔离 PoC（先做）

交付：

```text
D 盘独立 QQ 9.9.36 测试目录
NapCat Shell
KoishiRTC
两个虚拟音频总线
一份 doctor/status 截图与验收记录
```

不接 DSH，不碰正式 QQ。

### 阶段 1：QQ 通话 + 视频 PoC

交付：

```text
能拨入/接听
双向音频
摄像头视频收发
KoishiRTC 控制台验收记录
```

### 阶段 2：DSH 桥

交付：

```text
DSH 插件：音频事件、steer、TTS 回传
打断
挂断
```

### 阶段 3：Avatar

交付：

```text
静态立绘 + 嘴型
1280×720 30fps
QQ 视频能看到
```

### 阶段 4：视频输入理解

交付：

```text
低帧率采样
视觉描述进 DSH
费用/延迟上限
```

### 阶段 5：长期验收

交付：

```text
重启恢复
24 小时稳定性
设备拔插
账号风控观察
```

## 12. 待确认决策

1. **测试 QQ 号**：是否有独立测试号？首轮不能用索拉里斯正式号。
2. **测试环境**：独立 Windows 用户，还是另一台机器？考虑到 QQ 双开风险，建议独立用户/机器。
3. **虚拟音频**：是否接受安装两条虚拟音频总线（RX/TX 各一条）？
4. **DSH 接入位置**：新插件 `packages/port-qq-rtc`，还是独立 sidecar + 本地 WS？
5. **TTS/ASR 供应商**：本地 SenseVoice + GPT-SoVITS，还是先用云端 API 验证链路？
6. **Avatar 素材**：先用占位/静态立绘，还是直接做索拉里斯分层立绘？
7. **是否接受 Linux ARM64 兜底**：如果 Windows 视频不通过，是否有 Linux 设备可跑已验证路径？

## 13. 参考

- KoishiRTC：<https://github.com/Touch-Night/KoishiRTC>
- KoishiRTC 平台能力：<https://github.com/Touch-Night/KoishiRTC/blob/main/docs/platforms.md>
- KoishiRTC Windows：<https://github.com/Touch-Night/KoishiRTC/blob/main/docs/qq-windows.md>
- KoishiRTC QQ 视频：<https://github.com/Touch-Night/KoishiRTC/blob/main/docs/qq-desktop-video.md>
- Windows 语音通话包装：<https://github.com/oldhan13/napcat-qq-voice-call-win>
- Ohwhale：<https://github.com/chauko0423/ohwhale-deploy>
- DSH 摄像头/语音参考：<https://github.com/Stella-Mira/mira_device>
- DSH 摄像头/TTS 参考：<https://github.com/LiangshouX/dsh-realtime-interview>
- DSH Agora 备选：<https://github.com/AgoraIO-Community/dsh-agora>
- 全双工数字人备选：<https://github.com/lynpoint/cyberverse>
