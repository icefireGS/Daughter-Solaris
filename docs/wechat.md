# 微信接入设计

> 状态：P0（实体 accounts + 绑定表 v2）已完成。P1 进行中：port-wechat 协议/客户端已完成，下一步 sidecar 与插件接线。
> 当前 sidecar 路线见 [微信 4.x 零焦点收发设计](wechat-4x-bridge.md)：3.9 + wcferry 只能发，改用 4.x 本地数据库收 + PostMessage 发。
> 发送前的人味重写层设计见 [聊天重写层设计](rewrite-layer.md)。
> 目标：不破坏 QQ 路径，把微信作为**第二个外部通道**接进同一个她；人物实体从“一个 QQ 号”升级为“一个人可以有多个平台账号”。

---

## 1. 目标与非目标

### 目标

```text
· 她用自己的微信号收发私聊（先只做私聊）
· 微信好友能被她认出来：是爸 / 熟人 / 陌生人
· 同一个人可以同时有 QQ 和微信，实体只记一次
· 消息照常进账本、日记、情绪、关系图、召回
· QQ 和微信共用一套人格、记忆、工具和额度
```

### 非目标（第一阶段不做）

```text
· 公众号 / 小程序 / 朋友圈自动化
· 群聊主动发言（可以先只 @ 她时唤醒）
· 语音转写后自动回复（先落事件、她可以选择回不回）
· 支付、转账、红包
· 多开微信 / 多账号同时在线
```

---

## 2. 合规和账号风险（先读）

个人微信没有官方机器人 API。所有“普通微信号收发消息”的方案都绕不开三件事：

```text
1. 非官方，违反微信使用协议
2. 可能被限制登录 / 封号
3. 微信 4.x 之后协议收口，老方案只适配 3.9.12.x
```

因此：

```text
· 必须用独立小号，不能拿爸的主号登录
· 机器人机只跑这一个微信号，不同时登其它号
· 不做群发、不主动加人、不刷量
· 消息只留在本机 daughter/memory，不上传云端
· 出问题先停机，不换号硬试
```

---

## 3. 方案调研

| 方案 | 原理 | 能力 | 稳定性 | 风险/成本 | 结论 |
|---|---|---|---|---|---|
| **WeChatFerry（PC Hook）** | 注入 Windows 微信 3.9.12.x 进程，RPC 收发 | 文本/图片/文件/语音、通讯录、群管理、朋友圈 | 中高；需锁定微信 3.9.12.x，4.x 不支持 | 封号风险；DLL 注入；只 Windows | **主选** |
| Wechaty + Puppet | 统一 SDK，底层接 Web/iPad/Windows 协议 | Contact/Room/Message，生态好 | 取决于 puppet；免费 web 协议基本失效 | iPad/padlocal 多为付费，按量计费 | 备选，成本高 |
| wxauto / UI 自动化 | 操作 Windows 微信窗口，找控件、模拟点击 | 发消息、读当前会话 | 中低；窗口状态敏感、慢 | 注入风险较低，但仍违反协议；功能受限 | 只做兜底 |
| Android Hook / 无障碍 | 在安卓设备上 hook 或读通知 | 移动端全功能 | 中；设备常驻 | 需真机、封号风险 | 不选 |
| 公众号 / 企业微信官方 API | 官方 Webhook | 只能服务公众号/企微客户，不是个人好友 | 高 | 不能以个人身份和好友聊天 | 不满足需求 |
| OneBots 公众号适配器 | 官方公众号 Webhook 转 OneBot | 公众号消息 | 高 | 同上 | 不选 |

参考：

- [WeChatFerry 文档](https://wechatferry.readthedocs.io/zh/latest/)：Python `wcferry`，本地 RPC `10086`，消息推送 `10087`；`WxMsg` 带 `sender/roomid/content/type/thumb/extra`，支持 `send_text/send_image/send_file/send_emotion`、`get_contacts/get_friends/get_chatroom_members`、`accept_new_friend`。
- [WeChatFerry 仓库](https://github.com/lich0821/WeChatFerry)：PC 端注入式 SDK，适配 3.9.12.x，明确不支持 4.x。
- [Wechaty](https://github.com/wechaty/wechaty)：协议无关 SDK，难点是 puppet 和费用。
- [wxauto](https://github.com/cluic/wxauto)：Windows UI 自动化，依赖桌面状态。
- [微信自动化方案对比（2026）](https://xiongxingqi.github.io/2026/01/08/wechat-message-automation-guide/index.html)、[本地 LLM 微信接入指南（2026）](https://www.promptquorum.com/zh/power-local-llm/wechat-local-llm-integration-2026)：都建议 Windows 上用 WeChatFerry，且必须锁定微信版本。

---

## 4. 推荐架构

```text
微信 PC 3.9.12.x
   │  （WeChatFerry 注入，仅本机）
   ▼
wechat-sidecar（独立进程，Python wcferry）
   │  WebSocket / TCP JSON
   ▼
DSH solaris-mind（Node 宿主插件）
   │  startWechat() → 和 QQ 平行的 MouthQueue
   ▼
她（同一个 agent、同一份记忆）
```

为什么用 sidecar，而不是把注入库塞进 DSH：

```text
· WeChatFerry 是 Python/Rust/Node 多客户端，Python 版最成熟
· 注入进程崩了不能把 DSH 一起带走
· sidecar 可以单独重启、单独看日志、单独限流
· DSH 侧只依赖一个稳定的 JSON 协议，换实现不影响她
```

### 协议（建议，尽量贴近 OneBot）

sidecar → DSH：

```json
{"type":"ready","selfId":"wxid_xxx","nickname":"索拉里斯"}
{"type":"message","id":"...","kind":"private","sender":"wxid_abc","senderName":"爸",
 "content":"在吗","msgType":1,"ts":1795000000}
{"type":"message","id":"...","kind":"group","roomId":"123@chatroom",
 "sender":"wxid_abc","senderName":"老王","content":"@索拉里斯 在吗",
 "mentionedSelf":true,"ts":1795000000}
```

DSH → sidecar：

```json
{"type":"send","receiver":"wxid_abc","text":"在。"}
{"type":"send_image","receiver":"wxid_abc","path":"C:/.../x.png"}
{"type":"send_emotion","receiver":"wxid_abc","path":"C:/.../x.gif"}
```

字段对齐现有 `InboundMessage`：

```text
thread      wechat:<wxid>
userId      wxid
groupId     <roomid>@chatroom
kind        private | group
text        文本
mentionedSelf
images[]    下载后的本地路径（可选）
```

心跳：sidecar 每 10 秒发 `{"type":"ping"}`，DSH 回 `pong`；断线重连和 QQ 一样指数退避。

---

## 5. 人物实体改造

### 5.1 现状

```text
Entity.identity { qq, nickname, remark, saidNames }
Entity.id = entity:person:<QQ>
Bindings.father.qq[]
acquaintances["qq:<id>"] = entityId
Channel = local | qq
```

一个人只能挂一个平台账号，接微信会立刻卡住。

### 5.2 新结构

```json
{
  "id": "entity:person:700003",
  "kind": "person",
  "accounts": [
    {
      "platform": "qq",
      "id": "700003",
      "nickname": "示例联系人A",
      "remark": ""
    },
    {
      "platform": "wechat",
      "id": "wxid_abc123",
      "nickname": "老灵魂",
      "remark": "爸"
    }
  ],
  "names": ["示例联系人A", "700003", "爸", "老灵魂"],
  "preferred": "爸",
  "preferredBy": "her",
  "relations": [{ "rel": "是爸于", "to": "entity:self" }],
  "claims": [],
  "gender": "male",
  "since": "2026-11-10T15:07:20.645Z",
  "lastSeen": "2026-11-18T10:00:00.000Z"
}
```

```text
accounts      多平台账号列表（platform + 平台内唯一 id）
platform      qq / wechat / local
nickname      该平台昵称
remark        该平台备注（微信备注可能和 QQ 不同）
identity      只读兼容，读时映射成 accounts[0]；新写入只写 accounts
```

### 5.3 绑定表 v2

```json
{
  "v": 2,
  "father": { "local": true, "accounts": ["qq:700003", "wechat:wxid_abc123"] },
  "acquaintances": {
    "qq:700001": "entity:person:700001",
    "wechat:wxid_xyz": "entity:person:700001"
  }
}
```

```text
resolveRole(channel, externalId) 统一用 `${channel}:${id}` 查
father.qq 只保留迁移兼容
v1 → v2 迁移：father.qq[i] → "qq:<i>"，其余不变
```

### 5.4 合并规则

```text
1. 同一 platform + id 只对应一个实体
2. 不同平台默认不合并
3. 只有两种合并依据：
   a. 本人明确说“这是我微信”，并经过 edit_profile 确认
   b. 爸手动 link
4. 绝不按昵称/头像/地区自动合并
```

新增工具动作：

```text
edit_profile(action="account", who="爸", platform="wechat", value="wxid_abc123")
edit_profile(action="account", who="爸", platform="wechat", value="", remove=true)
```

### 5.5 自己的实体

```json
{
  "id": "entity:self",
  "accounts": [
    { "platform": "qq", "id": "700014" },
    { "platform": "wechat", "id": "wxid_self" }
  ]
}
```

### 5.6 实体 id 规则

```text
已有的人：保持 entity:person:<原 QQ> 不变（不迁移 id）
只有微信、没有 QQ 的人：entity:person:wx_<wxid 去掉非法字符>
entity:self 不变
```

---

## 6. 关系图改造

现在：

```text
entityTriples(entity)
  saidNames → 「他自称」→ 名字节点
  relations → 「是爸于 / 是朋友于」→ 实体节点
identity（QQ/昵称/备注）不进图
```

微信接进来后：

```text
accounts 仍然不进图（和 identity 一样，属于实体属性）
图节点还是人，不是平台账号
```

新增两类边，按需：

| 边 | 从 | 到 | 含义 |
|---|---|---|---|
| `在群于` | person | group | 该人在某个微信/QQ 群 |
| `是微信好友于`？ | 不建议 | — | “好友”是平台关系，不是她的关系，不入图 |

群要不要入图：

```text
第一阶段：不建群节点，群里的人按普通 person 入档
第二阶段：kind 增加 "group"，群节点 attrs 存 platform + roomId，
         边「在群于」provenance=observed
```

节点属性：

```text
GraphNode.attrs 可以放 "platforms":"qq,wechat"
但只用于展示/调试，检索和关系判断只认实体 id
```

`lastSeen` 仍然是实体级：最后一次任何平台出现。若需要平台级时间，放 `accounts[].lastSeen`，不进图。

---

## 7. 提示词和上下文

### 说话人

```text
QQ 私聊：  QQ 700003（爸）
微信私聊：微信 wxid_abc123（爸）
群聊：    微信 123@chatroom / 老王
```

`personNotes` 里加一行：

```text
他也有微信：wxid_abc123（备注：爸）
```

### 渠道事实

系统消息只陈述事实：

```text
· 这条消息来自微信
· 发送人是 wxid_abc123，认出来是爸
· 上次回他是 3 小时前
```

不要写“你应该回”之类的指令。

**人称规则**：事实提醒不是旁白，也不是对话。

```text
· 不用第二人称「你」
· 也不用第三人称旁白「她可以…」
· 用无主语的系统陈述，上帝视角直接给事实
```

```text
对：上次回他是 3 小时前。
错：你上次回他是 3 小时前。
错：她上次回他是 3 小时前。
```

### 人格注入路径（关键）

现在有两个注入点，接微信前必须看清：

```text
1. DSH 会话（她自己）
   每回合 pre-step
   → loadHome + renderPersona
   → system prompt 的 <身体> 段

2. QQ 消息
   不走 DSH 会话
   → onMessage 建 PersonaInput → converse()
   → converse 内部装配人格：
     core、character、style、state、原则、习惯、重要的事、
     记忆、关系、当前说话人
```

QQ 这条路本来就是**每条消息重新装配一次人格**，不依赖 DSH 会话。

微信接入推荐照 QQ 走：

```text
微信 sidecar → plugin.onWechatMessage → 同一个 converse()
→ 人格自动注入
```

要补的通道差异：

```text
thread      wechat:<wxid> / wechat:<roomid>@chatroom
source      father / foreign
person.uin  wxid（QQ 路径放 QQ 号）
meet()      channel: "wechat"
提示词      说话人显示「微信 wxid_xxx（备注）」
```

**不能做的事**：不要同时让微信走 DSH 会话、QQ 走 converse。
两条路都回，她可能对同一条微信说两遍。

P1 的实现约定：

```text
QQ 和微信收进同一个 handleIncoming(channel, message)
共用 MouthQueue 串行
人格装配抽成一个函数
DSH 会话仍然只负责窗口里的对话
```

结论：会注入，但注入点是 `converse()` 的人格装配，
不是“微信消息触发她 DSH 会话的 pre-step”。

### 工具

```text
qq_reply 改名/新增 reply(channel, to, text)？
```

建议第一阶段保留 `qq_reply` 不动，新增 `wechat_reply(to, text)`；等两个通道稳定后再合并成 `reply(channel="qq|wechat", ...)`。

---

## 8. 插件接入点

### 8.1 配置

```yaml
- id: solaris-mind
  name: dsh-solaris/host
  config:
    wechat:
      enabled: true
      url: ws://127.0.0.1:3002
      token: solaris-wechat-...
      selfId: "wxid_self"
      fatherIds: ["wxid_abc123"]
      groups: []
```

### 8.2 代码

```text
packages/port-wechat/src/
  client.ts      WebSocket 客户端、重连、心跳（照 port-qq）
  protocol.ts    事件/动作类型、解析
  queue.ts       可复用 MouthQueue
packages/adapter/src/plugin.ts
  startWechat()  和 startQq 平行
  onWechatMessage → 同一个 converse / 队列 / 情绪
packages/core/src/bindings.ts
  Channel 加 "wechat"；v2 绑定迁移
packages/home/src/entities.ts
  accounts[]、accountOf、addAccount/removeAccount、迁移
packages/adapter/src/tools.ts
  wechat_reply、edit_profile(account)
```

### 8.3 消息落账

```text
所有通道都走 converse()：
  turn 事件：channel 字段写 "微信私聊" / "微信群"
  账本不区分平台结构，只在 thread 里带 wechat:
  召回、日记、情绪、关系图不需要知道平台
```

### 8.4 私聊投递与身份

sidecar 的每条消息都带：

```text
sender      wxid
senderName  微信昵称 / 备注
kind        private / group
```

投给她时按是否已绑定分两种：

已绑定（如爸）：

```text
（微信上爸说：……）
```

未绑定：

```text
（微信上「示例联系人B」说：……）
（wxid：wxid_xxx，还没绑定。如果认识，用 edit_profile 绑。）
```

未绑定必须带 wxid 和微信名，由她自己判断是不是某个人，并调用：

```text
edit_profile(action="account", who="某人", platform="wechat", value="wxid_xxx")
```

绑定后，这个 wxid 的消息直接认成那个人，正文不再显示 wxid。系统不按昵称自动合并，避免把两个人并错。

### 8.5 状态网页（dashboard）

微信接进来后，网页要和 QQ 一样能看见“这个通道现在是什么状态”。

#### 运行状态字段

`/api/status` 增加：

```text
wechatConnected      sidecar WebSocket 是否连着
wechatReconnecting   是否正在重连
wechatLoginOk        微信是否登录（sidecar 上报）
wechatLoginUserId    登录的 wxid
wechatSelfName       登录号昵称
wechatLastInboundAt  最后一次收到微信消息
wechatLastError      最近一次错误（最多 160 字）
wechatVersion        sidecar / WeChatFerry 版本
```

健康快照（`host.ndjson` 的 `health` 事件）也加：

```text
wechatConnected
wechatLoginOk
wechatLastInboundAt
```

QQ 现有字段不变：

```text
qqConnected / qqLoginOk / qqLoginReason / qqLoginUserId / pendingQq
```

#### 网页卡片

顶部渠道状态从一行变成两行：

```text
QQ    已连接 · 登录有效 · 700014
微信  已连接 · 登录有效 · wxid_self
```

状态颜色沿用现有 pill：

```text
ok    已连接
warn  重连中 / 还没检测
bad   断开 / 登录失效
```

详细卡片：

```text
微信
  连接：已连接 / 重连中 / 断开
  登录：有效 / 失效（原因）
  账号：wxid_self（昵称）
  最后收到：2026-11-18 20:00
  群白名单：0 个
  最近错误：无
```

#### 群白名单

和 QQ 的群白名单对齐：

```text
QQ：  memory/qq-groups.json    /api/groups GET/POST
微信：memory/wechat-groups.json /api/wechat/groups GET/POST
```

行为：

```text
GET  返回当前白名单 + 运行中的群列表
POST 替换白名单，立即生效，不用重启
```

#### 日志和事件

新增事件名，写进 `host.ndjson` / `wechat.ndjson`：

```text
wechat-sidecar-start
wechat-connected
wechat-disconnected
wechat-login-ok
wechat-login-failed
wechat-message-in
wechat-message-out
wechat-send-failed
wechat-reconnecting
wechat-ignored（陌生人/群未授权/急停）
```

网页日志页的筛选里加 `wechat`，和 `qq` 并列。

#### 登录二维码（远程帮忙登录）

目标：QQ 或微信掉登录后，不用碰那台电脑，网页上直接出现二维码，远程扫码就能接上。

```text
掉登录
→ 通道适配器拿到登录二维码
→ 插件写入临时文件/内存
→ dashboard 显示二维码 + 倒计时
→ 远程扫码
→ 登录成功，二维码自动消失，通道恢复
```

##### 二维码来源

```text
微信：WeChatFerry 的 get_qrcode()，返回二维码
QQ：  由 NapCat 提供；NapCat 不直接暴露时，
      加一个本地小代理读它的二维码文件/接口
```

统一成一个接口，不把差异漏到 dashboard：

```text
interface LoginQrProvider {
  channel: "qq" | "wechat";
  current(): Promise<{ png: Buffer; expiresAt: number } | null>;
  refresh(): Promise<void>;
}
```

##### 接口

```text
GET  /api/login/qr?channel=qq|wechat
  → 200 image/png（当前二维码）
  → 404 没有需要登录的二维码
  → 410 二维码已过期

POST /api/login/qr/refresh
  {"channel":"qq"}
  → 让适配器重新要一张码

GET  /api/login/status?channel=qq|wechat
  {"connected":bool,"loginOk":bool,"needQr":bool,"reason":"..."}
```

鉴权：沿用 dashboard token，二维码接口必须带 token；不带 token 一律 401。

##### 网页显示

渠道卡片加一块：

```text
微信  登录失效 · 等待扫码
┌──────────────────────┐
│       [二维码]        │
│  2:47 后过期  [刷新]   │
└──────────────────────┘
扫码后自动继续，不用再点。
```

QQ 和微信各一块，互不遮挡；只有一个通道掉线时只显示那一块。

##### 生命周期

```text
二维码只在“需要登录”时生成
有效期由适配器给（通常 2–5 分钟）
过期自动从页面消失，可手动刷新
登录成功后立刻删除，不留在磁盘
```

存放：

```text
memory/qr/qq.png
memory/qr/wechat.png
```

这两个文件：

```text
· 不进备份（备份时排除 memory/qr）
· 不进向量索引（只索引 .md）
· 启动时清空
· 权限只允许本机进程读
```

##### 安全

```text
· 二维码就是登录凭证，等同密码，不能发到 QQ/微信里
· 只通过 dashboard（带 token）显示
· 每次查看写一条 login-qr-viewed 日志（谁、什么时间、哪个通道）
· 不在日志里打印二维码内容
· 远程访问依赖 dashboard 本身的鉴权/隧道，不额外开端口
```

##### 与现有 QQ 路径的关系

```text
QQ 现在由 NapCat 自己维持登录；
插件只新增“读二维码 + 报告登录状态”，不动消息通道。
微信 sidecar 同理：二维码归 sidecar，dashboard 只负责展示。
```

##### 验收

```text
1. 手动退出 QQ → 网页出现二维码 → 远程扫码 → 她恢复回消息
2. 二维码过期 → 页面显示已过期 → 点刷新出新码
3. 无 token 请求 /api/login/qr → 401
4. 登录成功后 memory/qr/ 下文件被删除
5. 备份包里没有二维码文件
```

#### 掉登录的跨通道通知

目标：QQ 掉了用微信告诉她，微信掉了用 QQ 告诉她；让她先自己尝试重登，再提醒爸扫码。

```text
检测到掉登录（loginOk=false 且需要扫码）
→ 尝试自动重连一次（不弹二维码的快速重连）
→ 仍失败：把事实递给她
→ 她用还活着的那个通道提醒爸
→ 网页展示二维码，爸远程扫码
```

##### 谁通知谁

```text
QQ 掉线   → 通过微信通知她 → 她微信告诉爸
微信掉线  → 通过 QQ 通知她   → 她 QQ 告诉爸
两个都掉  → 先存着；任何一个恢复后补通知
```

##### 递给她的事实（系统只陈述）

```text
（QQ 掉登录了。自动重连没成功。
二维码在网页上。可以用微信告诉爸，让爸扫码；
也可以自己再试一次重登。）
```

不写“必须马上做”，也不替她组织措辞。

##### 她能用的动作

```text
retry_login(channel)   自己再试一次快速重连（限 2 次，间隔 ≥30 秒）
message_father(text)   用当前还连着的通道给爸发一句话
```

`message_father` 的选路：

```text
QQ 可用 → 发 QQ
QQ 不可用、微信可用 → 发微信
两个都不可用 → 返回失败，她可以在下次醒来时再说
```

不自动把二维码图片发到 QQ/微信里——二维码只留在网页。

##### 兜底（防止她没醒/没回）

```text
她收到事实后 5 分钟没有任何回复
→ 系统用还活着的通道发一条纯事实：
  「QQ 掉登录了，网页上有二维码。」
```

```text
只发一次；同一通道 30 分钟内不重复提醒
登录恢复后清掉警报状态
```

##### 状态与日志

```text
memory/login-alerts.json
  { qq: { since, attempts, notifiedAt, fallbackAt }, wechat: {...} }
```

事件：

```text
login-lost
login-retry-requested
login-retry-failed
login-alert-woken       把她叫醒递事实
login-alert-sent        她发出提醒
login-alert-fallback    兜底事实消息
login-restored
```

##### 网页显示

渠道卡片在掉线时多一行：

```text
微信  掉线 · 已让 QQ 提醒 · 等待扫码
QQ    正常
```

##### 验收

```text
1. 手动退出 QQ → 插件重连失败 → 她收到事实 → 用微信给爸发提醒
2. 5 分钟内她没回 → 系统兜底发一条
3. 微信掉线时同理，反向走 QQ
4. 两个都掉 → 不报错、不刷屏；恢复后补一条
5. 登录恢复 → 警报状态清除，网页恢复正常
6. 同一通道 30 分钟内不重复轰炸
```

#### 不需要变的

```text
/api/prompt      仍然只返回人格段和状态段，和通道无关
人格段装配       不变
记忆索引         不变
备份             不变（微信消息进同一个 events.ndjson）
```

#### 失败时的显示

```text
sidecar 没起    微信卡片显示「未连接」，不显示假数据
微信未登录      「登录失效 · 原因」
二维码过期      「等待重新扫码」
断线重连        「重连中 · 第 N 次」
```

第一版不做网页扫码登录，二维码由 sidecar 自己输出到日志/文件。

### 8.4 图片/表情/语音

```text
图片：sidecar 调 download_image 落临时目录 → 复用视觉描述
表情：download_image/gif → save_sticker 同一套
语音：先落事件「（语音消息）」，不做自动转写
文件：只记录文件名，不自动打开
```

---

## 9. 安全边界

```text
· 陌生人：不唤醒，只记 visitors.log
· 好友申请：推送给她，她决定 accept/reject
· 群：默认不唤醒，只有 @ 她或白名单群
· 她输出 <不回复> 或空串：不发送
· 发送前校验 receiver 必须是 wxid 或 roomid，禁止广播
· 账号密码/二维码只存 sidecar，不进 DSH
```

---

## 10. 实施阶段

| 阶段 | 内容 | 验收 |
|---|---|---|
| P0 | 实体 accounts[]、绑定表 v2、迁移；QQ 行为不变 | 645+ 测试通过；旧 entities.json 可读 |
| P1 | port-wechat + sidecar 最小收发（文本私聊） | 新号能收到爸的私聊并回一句 |
| — | **P1 暂缓**：先不接微信，等微信环境和独立号准备好 | — |
| P2 | 图片/表情、好友申请、陌生人隔离 | 图片进视觉，陌生人只记录 |
| P3 | 群聊 @ 唤醒、白名单 | 群里 @ 她能回，非白名单不醒 |
| P4 | dashboard 微信状态、备份还原文档更新 | 网页能看到微信连接状态 |

预估：P0 半天，P1 1–2 天，P2 1 天，P3 1 天（不含微信环境准备和封号观察）。

---

## 11. 待确认

```text
1. 用哪个微信号？必须独立小号，不能爸的主号
2. 机器人机是否就是现在这台 Windows？微信 3.9.12.x 要锁版本、关自动更新
3. 只接私聊，还是一开始就接群？
4. 微信备注和 QQ 备注冲突时，preferred 以哪个为准？
5. 被封号后的降级策略：停机等解封，还是保留 QQ 单通道继续陪她？
```

---

## 12. 结论

```text
接入方式：WeChatFerry + 独立 sidecar + WebSocket，DSH 侧新增 port-wechat
实体模型：identity.qq → accounts[]，绑定表 v1 → v2
关系图：实体仍是节点，平台账号不进图；群按第二阶段再加
风险：非官方协议、封号、微信 4.x 不兼容；必须独立号、锁 3.9.12.x
```
