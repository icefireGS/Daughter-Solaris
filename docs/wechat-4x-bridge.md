# 微信接入（4.x）：零焦点收发设计

> 状态：设计完成，明天验证并实现。
> 前置：现有 3.9 + wcferry 路线只做到“能发不能收”；本方案改用 微信 4.x + UI 自动化/本地数据库。
> 参考项目：[whale_girl](https://github.com/Banan1cee/whale_girl)（AGPL-3.0，只作行为参考，不复制代码）。

---

## 1. 为什么换方案

现有链路的问题：

```text
微信 3.9.12.56 32 位 + wcferry 39.6
  能注入、能登录、能发送
  收消息端口 50087 不监听
  联系人库 MicroMsg.db 读不出来
  → 只能当发送通道
```

wxauto 的补充问题：

```text
收/发都靠 UI
会切前台、抢焦点
不能和爸同时用电脑
```

目标：

```text
真后台收发
不抢前台
收消息带 wxid
不依赖 hook 注入
```

---

## 2. 方案总览

```text
┌────────────────────────────────────────────┐
│ 微信 4.x（Windows）                        │
│                                            │
│  收：本地数据库轮询                        │
│      xwechat_files/.../db_storage          │
│                                            │
│  发：PostMessage 零焦点                    │
│      SPI_SETSCREENREADER → UIA             │
│      WM_SETFOCUS + WM_CHAR                 │
│      PostMessage 点击发送                  │
└──────────────────┬─────────────────────────┘
                   │ Python sidecar
                   ▼
┌────────────────────────────────────────────┐
│ DSH 插件                                   │
│   packages/port-wechat（协议已就绪）       │
│   plugin.startWechat（已接入）             │
│   wechat_reply（已注册）                   │
│   entities / bindings（已绑定 wxid）       │
└────────────────────────────────────────────┘
```

复用现有：

```text
packages/port-wechat        WS 协议
packages/adapter/src/plugin.ts  startWechat / flushWechat
packages/adapter/src/tools.ts   wechat_reply
docs/wechat.md              实体、绑定、投递规则
```

---

## 3. 接收：数据库轮询

### 3.1 数据来源

```text
微信 4.x 本地目录
  xwechat_files/
    <账号>/db_storage/
      contact/contact.db
      message/message_*.db
      ...
```

`wechatauto-replica`（Apache-2.0）负责：

```text
定位微信数据目录
解密本地 SQLite
读取联系人、会话、消息
按账号区分
```

### 3.2 轮询

```text
间隔：约 0.4 秒
增量：按 message id / 时间游标
输出：sender wxid、senderName、内容、群/私聊、时间
```

接收不依赖 UI，不改微信文件，不注入，不抢前台。

### 3.3 与现有协议对齐

映射到 `packages/port-wechat/src/protocol.ts` 的 `WechatIncoming`：

```text
id            消息 id
kind          private / group
sender        wxid
senderName    昵称/备注
text          内容
mentionedSelf 群聊里是否 @ 她
roomId        群 id
ts            时间
images        图片路径/URL
```

---

## 4. 发送：零焦点 PostMessage

### 4.1 物化控件树

```text
SPI_SETSCREENREADER = TRUE
等待 1~1.5 秒
用 FindAll(Descendants)，不要用 TreeWalker
节点数应从 2 变为 150+
```

判据：

```text
不看 SPI_GETSCREENREADER 返回值
只看能否找到 chat_input_field
```

### 4.2 关键控件

```text
主窗口：按标题“微信”找，不用固定类名
输入框：AutomationId = chat_input_field
发送按钮：Name = “发送”
```

### 4.3 发送序列

```text
1. PostMessage WM_MOUSEMOVE（必须先发）
2. PostMessage 点击目标会话
3. PostMessage WM_SETFOCUS（伪造焦点，不改系统前台）
4. 逐字节投递 WM_CHAR
5. 等发送按钮 enabled（约 350ms）
6. PostMessage 点击发送按钮
7. PostMessage WM_KILLFOCUS
```

禁止：

```text
WM_ACTIVATE（会真的激活窗口）
SetForegroundWindow / SetFocus / SendInput
```

### 4.4 编码

```text
微信 4.1.x：GBK 字节，逐字节 WM_CHAR
微信 4.2.x：UTF-16LE 码元
```

采用参考项目的运行时探测：

```text
先按版本判断
再在空输入框实测“鲸”字回读
不对就换另一种编码
按窗口缓存结果
```

### 4.5 前提与失败条件

```text
窗口不能最小化；被遮挡可以
4.2 缩到托盘时用 ShowWindow(SW_SHOWNOACTIVATE) 显示但不激活
桥接与微信同完整性级别
  微信管理员 → 桥接管理员
  否则 PostMessage 返回 ERROR_ACCESS_DENIED(5)
安装路径必须 ASCII
```

---

## 5. 账号与实例

```text
一个微信客户端同一时间只能登一个号
```

方案：

```text
A. 电脑微信只给她用
   她的 4.x 小号常驻
   爸的主号放手机/其他设备

B. 需要同时登主号
   Windows VM / 第二个 Windows 用户
   VM 里跑微信 + sidecar
   DSH 通过 ws://VM:3002 连
```

不做：

```text
模拟器登微信（已有封号经历）
iPad 协议（风险更高）
```

---

## 6. 验证清单（明天第一步）

### 6.1 环境

```text
微信升级/安装到 4.1.12+
测试过：4.1.15.56、4.2.0.9
Windows 10/11
管理员运行探针
ASCII 安装路径
```

### 6.2 只读探针

不改代码，先证明三件事：

```text
1. 数据库能读到账号和联系人
2. SPI_SETSCREENREADER 后 UIA 节点数 > 100
3. 发一条测试消息，前后前台窗口号不变
```

通过标准：

```text
wechatauto 能列出账号
找到 chat_input_field
发到“文件传输助手”成功
发送前后 GetForegroundWindow 相同
```

### 6.3 接 sidecar

探针通过后：

```text
scripts/wechat-sidecar-4x.py（或 D:\daughter-wechat\sidecar_4x\server.py）
  收：DB 轮询 → port-wechat 协议
  发：零焦点发送 → ack
  继续监听 3002
```

### 6.4 接插件

```text
1. home/wechat.json enabled=true
2. 启动 sidecar
3. 插件 disable/enable
4. 主号发消息 → 日志 wechat-inbound / wechat-delivered
5. 她 wechat_reply → 主号收到
6. 验证未绑定联系人带 wxid + 微信名
```

---

## 7. 风险

```text
微信 ToS：UI 自动化和本地库读取仍可能违规
封号：低于 hook/iPad 协议，但不是零
版本升级：控件 ID、编码语义、数据库结构都可能变
编码：系统代码页须为中文（GBK 936）或按版本切 UTF-16
权限：桥接与微信完整性级别必须一致
窗口：不能最小化
```

控制：

```text
只用小号
保持拟人节奏，不群发
版本升级后先跑探针
不把 AGPL 的 whale_girl 代码直接复制进仓库
  wechatauto-replica 是 Apache-2.0，可作为依赖
  其余按公开的 Windows API 行为独立实现
```

---

## 8. 参考

- [whale_girl](https://github.com/Banan1cee/whale_girl)
- [whale_girl 零焦点发送文档](https://github.com/Banan1cee/whale_girl/blob/main/docs/%E5%BE%AE%E4%BF%A1%E6%B6%88%E6%81%AF%E5%90%8E%E5%8F%B0%E5%8F%91%E9%80%81.md)
- [wechatauto-replica](https://pypi.org/project/wechatauto-replica/)
- [微信 4.x 自动化说明](https://pypi.org/project/wechatauto-replica/1.2.1/)

---

## 9. 明天决策点

```text
1. 电脑微信是否可以只给她用？
   是 → 不装 VM，直接上
   否 → 先装 Windows VM

2. 微信升到 4.1.12+ 还是保留现有 4.1.10.31？
   4.1.10 低于 wechatauto 支持范围，建议升级

3. 先跑只读探针，还是直接起 sidecar？
   先探针，确认零焦点和数据库都能用
```
