# Live2D 虚拟形象层 · 详细设计

- 状态：设计稿，待评审
- 日期：2026-11-23
- 上游设计：[QQ 原生双向视频语音](qq-native-video.md)
- 目标：为索拉里斯提供可用于 QQ 原生视频通话的 Live2D 动态形象

## 1. 目标

在 QQ 原生视频通话中，让对方看到：

```text
索拉里斯的 Live2D 形象
会呼吸、眨眼、轻微摆动
说话时嘴型跟随 TTS
倾听/思考/被打断时有不同状态
```

本设计只负责**形象层**，不负责：

- QQ 通话协议和媒体传输（由 KoishiRTC 负责）；
- ASR、LLM、TTS 的具体实现；
- 人格、记忆、关系；
- 视频输入理解。

## 2. 总体位置

```text
TTS PCM ──► 音量包络 ──┐
                        ├──► AvatarController ──► 参数流 ──► Live2D Renderer
DSH 状态/事件 ──────────┘                                      │
                                                               ▼
                                                         RGBA/JPEG 帧
                                                               │
                                                               ▼
                                                    KoishiRTC writeVideo
                                                               │
                                                               ▼
                                                         QQ 视频通话
```

Live2D 渲染器是独立进程，不阻塞 DSH 主循环，也不直接接触 QQ。

## 3. 方案选择

### 3.1 主方案：自建 Live2D 渲染器

技术栈：

```text
Electron / Chromium 隐藏窗口
pixi.js + pixi-live2d-display
Live2D Cubism Core（Web）
1280×720，30fps
```

职责：

```text
加载 .model3.json
渲染模型
接收参数
输出帧
```

优点：

```text
参数和帧完全可控
可精确做口型/表情/视线
不依赖 VTS/OBS
容易和 DSH 状态联动
```

缺点：

```text
需要自己做渲染/采集/编码
需要处理 WebGL 上下文丢失、模型加载失败
```

### 3.2 原型方案：VTube Studio

```text
VTS 打开 Live2D 模型
→ VTS API 注入参数
→ Spout / 窗口捕获
→ JPEG 帧
→ KoishiRTC
```

用途：

```text
最快验证“Live2D 在 QQ 视频里能不能动、嘴型能不能跟上”
```

不作为长期唯一依赖，因为：

```text
多一个外部应用
VTS 授权/版本/Spout 依赖
帧率和透明通道需实测
```

### 3.3 借鉴方案：鲸语渲染器

参考 [jingyu-live2d-agent](https://github.com/InariNGT-Ofiicial/jingyu-live2d-agent)：

可借：

```text
web/engine.mjs 的参数管线、待机、眨眼、视线、表情混合
compiler.py 的动作计划编译
vts_adapter.py / vts_capture.py 的 VTS/Spout 采集思路
studio_voice_stream*.py 的流式语音与嘴型联动
```

不直接使用：

```text
它的完整工作台/角色模型/固定能力目录
它的 DSH 编排作为索拉里斯大脑
```

## 4. 组件

### 4.1 AvatarController

位置：DSH 侧或独立 sidecar 内的控制模块。

输入：

```text
TTS 音频流（PCM）
TTS 播放状态
DSH 情绪/身体/注意力事件
通话状态（listening / speaking / thinking / interrupted）
```

输出：

```text
Live2D 参数帧（每 16–33ms）
状态切换
表情/动作计划
```

参数优先级：

```text
基础待机 < 状态姿态 < 表情 < 嘴型 < 动作计划
```

嘴型必须最后覆盖，避免被待机动作压低。

### 4.2 Live2D Renderer

接口建议：

```http
POST /avatar/model/load
{ "modelDir": "...", "width": 1280, "height": 720 }

POST /avatar/params
{ "values": { "ParamMouthOpenY": 0.42, ... }, "at": 1795... }

POST /avatar/state
{ "state": "speaking", "emotion": { "valence": 0.4, "energy": 0.7 } }

POST /avatar/speech/level
{ "level": 0.63, "at": 1795... }

GET /avatar/frame.jpg
返回当前 JPEG 帧（调试/低频拉取）

POST /avatar/video/start
{ "fps": 30, "quality": 82, "sink": "rtc" }

POST /avatar/video/stop
```

说明：

- 参数接口必须轻量，不能每帧 HTTP 一次；正式路径用本地 WS 或共享内存。
- `GET /avatar/frame.jpg` 只用于调试，正式视频走推帧回调。
- 渲染器不保存通话音频或视频。

### 4.3 VideoSink

两种实现：

```text
A. KoishiRTC writeVideo：直接送 JPEG/帧
B. pyvirtualcam → OBS 虚拟摄像头 → QQ
```

优先 A；B 只作为兼容回退。

帧契约：

```text
分辨率：1280×720
帧率：25–30fps
格式：JPEG，quality 78–85
时间戳：毫秒
最大在途：2 帧
过期帧：直接丢弃，不排队
```

### 4.4 SpeechEnvelope

从 TTS PCM 计算音量包络：

```text
每 20–40ms 取窗口
RMS → 0..1
平滑：attack 20ms / release 120ms
映射：ParamMouthOpenY = f(level)
```

注意：

- 使用**播放端**的实际 PCM，不能用“已发送”时间估算；
- TTS 被取消/打断时 envelope 归零；
- 静音时嘴自然闭合，不抖动。

## 5. 参数映射

| Live2D 参数 | 来源 | 规则 |
|---|---|---|
| `ParamMouthOpenY` | TTS 音量 | 0–1，平滑，说话时驱动 |
| `ParamMouthForm` | 情绪/语气 | 微笑/平静/难过，小幅 |
| `ParamEyeBallX/Y` | 注意力/凝视 | 看对方/看画面/思考 |
| `ParamEyeLOpen` / `ParamEyeROpen` | 眨眼系统 | 随机 + 说话时略频繁 |
| `ParamAngleX/Y/Z` | 头部姿态 | 倾听、思考、点头、歪头 |
| `ParamBodyAngleX` | 身体摆动 | 低频正弦 + 状态偏移 |
| `ParamBreath` | 待机 | 持续呼吸 |
| 表情参数 | 情绪状态 | 开心/害羞/困/专注 |
| 动作计划 | DSH 事件 | 预设手势/表演 |

状态映射：

```text
idle        呼吸、慢眨眼、轻微摆动
listening   视线看向对方、点头、眨眼
thinking    视线偏开、头微歪、嘴闭合
speaking    嘴型跟随 TTS、头部小幅动作
interrupted 嘴立即闭合、视线回对方、身体轻微后仰
happy/shy   表情参数切换
```

## 6. 帧管线与时序

```text
TTS PCM 20ms
→ envelope
→ AvatarController 参数帧
→ Renderer tick 33ms
→ canvas 1280×720
→ JPEG encode
→ VideoSink
→ KoishiRTC → QQ
```

目标延迟：

```text
音频到嘴型：< 80ms
渲染到发送：< 50ms
总形象延迟：< 150ms
```

约束：

```text
渲染慢于 30fps 时降级到 20/15fps，不能积压
编码在独立线程/进程
CPU 编码优先用 libjpeg-turbo/Sharp，避免阻塞渲染
```

## 7. 模型与素材

Live2D 模型需要：

```text
.model3.json
.moc3
贴图
physics3.json
pose3.json
表情文件
动作文件（可选）
```

制作流程：

```text
角色原画
→ 拆层
→ Cubism Editor 建模/绑定
→ 物理/表情/动作
→ 导出 runtime 模型
```

不能把 ohwhale 的 14 张 PNG 直接当 Live2D 模型；只能作为原画参考。

索拉里斯自己的模型需要：

```text
明确的外观设定
原画师
Live2D 建模师
模型使用授权
```

## 8. 授权

代码：

```text
自研代码按仓库许可证
鲸语原创代码 MIT（保留声明）
Cubism SDK 按 Live2D 官方许可
pixi-live2d-display 按其许可证
VTube Studio / Spout / OBS 各自许可
```

素材：

```text
角色模型、贴图、PSD、语音素材分别授权
不使用来源不清的第三方角色
不重新分发别人的 Live2D 模型
```

商用/分发前单独核对 Cubism SDK 的许可条件。

## 9. 进程与故障

```text
DSH 主进程
  └─ AvatarController（轻量）
       └─ Avatar Renderer（独立进程）
            └─ VideoSink（RTC 或 pyvirtualcam）
```

故障策略：

| 故障 | 行为 |
|---|---|
| 模型缺失 | 显示静态占位图，明确记录错误 |
| Cubism Core 缺失 | 不启动渲染器，回退静态立绘 |
| WebGL 上下文丢失 | 重建窗口，最多重试 3 次 |
| 帧超时/卡住 | 停止发送，避免 QQ 黑屏，回退静态图 |
| TTS 中断 | 嘴型归零，状态回 listening |
| 渲染进程崩溃 | 重启进程，通话继续但画面回退静态 |

禁止：

```text
发送黑帧冒充成功
渲染失败时静默继续
把真实摄像头画面当虚拟形象
```

## 10. 性能目标

```text
分辨率：1280×720
帧率：30fps（最低 15fps）
渲染 CPU：< 15% 单核（不含编码）
编码 CPU：< 15% 单核
GPU：RTX 5060 8GB 足够
内存：< 500MB
```

如果 8GB 显存同时跑 TTS/ASR/渲染紧张，优先：

```text
降低渲染分辨率到 960×540
降低帧率到 24fps
编码改为硬编/更高质量参数
```

## 11. 验收

### Gate A：渲染器独立验收

```text
[ ] 模型能加载
[ ] 待机呼吸/眨眼正常
[ ] 参数注入能实时改变嘴/眼/头
[ ] 1280×720 30fps 稳定
[ ] 无 WebGL 错误
```

### Gate B：嘴型同步

```text
[ ] TTS 播放时嘴型跟随
[ ] 静音时闭合
[ ] 打断时立即闭嘴
[ ] 音画延迟可接受
```

### Gate C：QQ 视频输出

```text
[ ] KoishiRTC writeVideo 收到帧
[ ] 对方在 QQ 看到动态画面
[ ] 30 分钟不黑屏/不漂移
[ ] 摄像头设备选择不串到实体摄像头
```

### Gate D：状态联动

```text
[ ] 倾听时看对方
[ ] 思考时视线偏开
[ ] 说话时有表情和头部动作
[ ] 被打断时有反应
```

## 12. 分阶段

```text
阶段 0：静态立绘 + 嘴型，验证 QQ 视频链路
阶段 1：VTS/鲸语原型，验证 Live2D 在 QQ 视频中的效果
阶段 2：自建渲染器，接 TTS envelope 和 DSH 状态
阶段 3：索拉里斯自己的 Live2D 模型
阶段 4：动作计划/表情/表演
```

## 13. 待确认

1. 索拉里斯自己的 Live2D 模型由谁制作？
2. 先用 VTS 原型，还是直接自建渲染器？
3. 渲染器放在 DSH 进程内，还是独立 Electron sidecar？
4. TTS 先用哪个：本地 GPT-SoVITS，还是云端流式？
5. QQ 视频链路先走 KoishiRTC，还是先用静态图 + 虚拟摄像头验证？
6. 是否需要透明背景/绿幕以外的合成场景？

## 14. 参考

- Live2D Cubism SDK：<https://www.live2d.com/en/sdk/>
- pixi-live2d-display：<https://github.com/guansss/pixi-live2d-display>
- VTube Studio API：<https://github.com/DenchiSoft/VTubeStudio>
- 鲸语 Live2D Agent：<https://github.com/InariNGT-Ofiicial/jingyu-live2d-agent>
- KoishiRTC：<https://github.com/Touch-Night/KoishiRTC>
