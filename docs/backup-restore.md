# 备份与还原

这份文档的目标：**换一台新电脑，只看这份文档 + 备份文件，就能把她重建出来。**

## 源码与接手开发

```text
仓库：git@github.com:icefireGS/Daughter-Solaris.git
分支：main
克隆：git clone git@github.com:icefireGS/Daughter-Solaris.git D:\Daughter-Solaris
```

没有 SSH key 就用 HTTPS：

```powershell
git clone https://github.com/icefireGS/Daughter-Solaris.git D:\Daughter-Solaris
```

### 代码地图

```text
packages/core/       人格、情绪机、关系、规则、能力档
packages/home/       记忆、档案、日记、索引、备份、反思
packages/adapter/    DSH 宿主插件：心跳、工具、dashboard、QQ 桥、自定义事件
packages/port-qq/    OneBot v11 解析和 WebSocket 客户端
packages/senses/     embedding / qdrant
packages/plugins/    dsh-solaris bundle 和 cordis.patch.yml
packages/runtime/    旧的独立运行时（DSH 路径基本不用）
docs/                设计、API、备份还原、开发说明
```

### 接手先跑

```powershell
cd D:\Daughter-Solaris
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

期望：

```text
typecheck 无错误
641 个测试通过
build 成功
```

### 改完怎么生效

```text
插件热重载：DSH 里关一次 include:solaris-mind 再开
或：pnpm reload:plugin
改宿主级/作用域相关代码：重启 DSH
```

### 开发时不要提交

```text
standalone.json（含所有 key，已在 .gitignore）
daughter-backup-key.txt
~/.dsh/sessions/ 下的会话文件
daughter/ 下的运行数据
```

---

## 0. 先确认三样东西

```text
1. 备份文件
   远程：百度网盘 /apps/daughter-backup/*.enc
   本地：D:\daughter-backups\daughter-*.tar.gz

2. 密钥文件
   C:\Users\<你>\\daughter-backup-key.txt
   64 位十六进制，AES-256-GCM 的密钥。
   远程备份没有它解不开；它不在任何备份里，必须单独保存。

3. standalone.json 里的凭据
   LLM、embedding、qdrant、百度网盘。
   它在备份包里，但恢复远程备份时又需要它先存在（见 3.1）。
   建议另存一份到密码管理器。
```

---

## 1. 两种备份

### 远程（加密）

```text
每天 03:00，Windows 计划任务 DaughterSolarisBackup
→ wscript scripts/backup-run.vbs
→ node scripts/backup-upload.mjs
→ 压缩整个 daughter → AES-256-GCM → 百度网盘
→ 本机不留明文
```

- 位置：`/apps/daughter-backup/daughter-YYYYMMDD-HHMM.enc`
- 日志：`daughter/log/backup.ndjson`（`ok:true` 才算成功）
- 跳过/失败可能不写日志，以网盘文件列表为准

### 本地（未加密）

```text
插件每天 03:00 + 启动时
→ D:\daughter-backups\daughter-YYYYMMDD-HHMMSS.tar.gz
→ 保留 14 份，自动校验
```

不打包：

```text
log/
memory/traces/
room/diary、room/weekly、room/notes（junction，真实文件在 memory）
standalone.json（明文凭据不进 tar）
*.broken-*
```

凭据会以密文形式一起备份：

```text
daughter/credentials.enc
→ standalone.json 的 AES-256-GCM 密文
→ 和远程备份用同一把密钥
→ 本地 tar 和远程 .enc 里都有
```

---

## 2. 新电脑准备

```text
Windows 10/11
DeepSeek Harness（DSH）已安装并能启动
Git
Node.js 22+（或直接用 DSH 自带 runtime 的 node）
NapCat（QQ 登录，OneBot v11）
```

推荐路径（和旧机一致能少改配置）：

```text
仓库：D:\Daughter-Solaris
她的家：C:\Users\<新用户>\daughter
她的 cwd：C:\Users\<新用户>\daughter\room
NapCat：D:\NapCat
```

---

## 3. 还原她的家

### 3.1 先放好 standalone.json

`scripts/restore.mjs` 需要从 `~/daughter/standalone.json` 读百度网盘 token。

新电脑上先建目录并放一份 `standalone.json`（可以从密码管理器/旧机复制）。

如果手里有本地 tar 或 `credentials.enc`，可以直接解出凭据：

```powershell
# 已从 tar 解出 daughter/ 到家里
node scripts/credentials.mjs decrypt --to C:\Users\<新用户>\daughter\standalone.json --force
```

`credentials.enc` 和远程 `.enc` 用同一把 `daughter-backup-key.txt`；没有密钥同样解不开。

里面是这台机器的**外部服务凭据**，不是人格数据：

| 字段 | 用途 | 是否密钥 |
|---|---|---|
| `llm.baseUrl` / `llm.model` | 她自己的模型接口 | 否 |
| `llm.apiKey` | DeepSeek API key | **是** |
| `embedding.baseUrl` / `embedding.model` | 向量化（默认 BAAI/bge-m3） | 否 |
| `embedding.apiKey` | SiliconFlow API key | **是** |
| `qdrant.url` | 云端向量库地址 | 否 |
| `qdrant.apiKey` | Qdrant API key | **是** |
| `qdrant.collection` | 集合名，默认 `solaris_memory` | 否 |
| `baidu.appId` / `appKey` / `secretKey` | 百度网盘应用 | **是** |
| `baidu.accessToken` / `refreshToken` | 百度网盘授权 | **是** |
| `baidu.remoteDir` | 远程备份目录，默认 `/apps/daughter-backup` | 否 |

另外两组凭据不在这个文件里：

```text
QQ 的 ws url / token / selfId / fatherId
→ packages/plugins/cordis.patch.yml 的 qq 段

DSH 自己的模型 provider / API key
→ ~/.dsh/profiles/<profile>/cordis.patch.yml
```

**这些 key 都不进 Git。** `standalone.json` 已在 `.gitignore`；恢复时从密码管理器或旧机单独拿。

模板：

```json
{
  "llm": { "baseUrl": "...", "apiKey": "...", "model": "deepseek-flash" },
  "embedding": { "baseUrl": "https://api.siliconflow.cn/v1", "apiKey": "...", "model": "BAAI/bge-m3" },
  "qdrant": {
    "url": "https://...cloud.qdrant.io",
    "apiKey": "...",
    "collection": "solaris_memory"
  },
  "baidu": {
    "appId": "...",
    "appKey": "...",
    "secretKey": "...",
    "accessToken": "...",
    "refreshToken": "...",
    "remoteDir": "/apps/daughter-backup"
  }
}
```

### 3.2 从远程恢复

先把仓库 clone 下来（恢复脚本在仓库里）：

```powershell
git clone git@github.com:icefireGS/Daughter-Solaris.git D:\Daughter-Solaris
cd D:\Daughter-Solaris
pnpm install
```

把密钥放到：

```text
C:\Users\<新用户>\daughter-backup-key.txt
```

跑：

```powershell
# 先看网盘上有什么
pnpm memory:list

# 解到临时目录（默认不覆盖现有家）
pnpm memory:restore latest --to D:\restore

# 确认真的是她，再覆盖到家里（会先把现有家挪走）
pnpm memory:restore latest --to C:\Users\<新用户>\daughter --force
```

或者换家（新目录，写迁移记录）：

```powershell
pnpm memory:migrate --to C:\Users\<新用户>\daughter
```

### 3.3 从本地 tar 恢复

tar 里的路径前缀是 `home/`：

```powershell
mkdir D:\restore
tar -xzf D:\daughter-backups\daughter-20261117-030011.tar.gz -C D:\restore
# 解出来是 D:\restore\home
move D:\restore\home C:\Users\<新用户>\daughter
```

检查：

```text
core.md / character.md / style.md / state.json / entities.json
memory/events.ndjson
memory/diary/  memory/weekly/  memory/notes/
memory/principles.md  memory/habits.md  memory/important.md
room/（脚本、图片）
skills/
```

---

## 4. 装 DSH 插件

### 4.1 profile 依赖

编辑 `C:\Users\<新用户>\.dsh\profiles\solaris\package.json`（没有就新建 profile）：

```json
{
  "name": "dsh-profile-solaris",
  "private": true,
  "dependencies": {
    "dsh-solaris": "link:D:/Daughter-Solaris/packages/plugins",
    "@daughter/adapter": "file:D:/Daughter-Solaris/packages/adapter"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "dsh-solaris",
        "@daughter/adapter"
      ]
    }
  }
}
```

然后：

```powershell
cd C:\Users\<新用户>\.dsh\profiles\solaris
pnpm install
```

### 4.2 插件配置

改仓库里的 `packages/plugins/cordis.patch.yml`：

```yaml
- insert:
    - id: solaris-mind
      name: dsh-solaris/host
      config:
        mode: reflect
        wake:
          mode: persona
        sessionId: <新的会话 id>
        sessionTitle: 索拉里斯
        qq:
          enabled: true
          fatherId: "700003"
          groups: []
          url: ws://127.0.0.1:3001
          token: <QQ_TOKEN>
          selfId: "700014"
        life:
          statusPort: 7788
          dashboardToken: "<自己设一个>"
        model:
          provider: deepseek
          model: deepseek-flash
```

### 4.3 会话 id

旧机是：

```text
00000000-0000-4000-8000-000000000001
```

新电脑第一次打开她的会话会生成新 id，填进 `sessionId` 即可。

要保留旧对话文件，可以把：

```text
旧：C:\Users\USER\.dsh\sessions\--C-Users-USER-daughter-room--\session-24db8f2c-.../
新：C:\Users\<新用户>\.dsh\sessions\--C-Users-<新用户>-daughter-room--\session-<同一 id>/
```

复制 `session.v4.jsonl.zstd` 进去，并让 `sessionId` 保持旧 id。

**注意**：DSH 会话目录名跟 cwd 路径有关；路径不同，目录名就不同。

---

## 5. 重建向量索引

原文都在本地，云端索引丢了可以重算：

```powershell
cd D:\Daughter-Solaris

# 账本事件
pnpm memory:index --full

# memory 下的文档（日记、周记、笔记、important、principles、habits、dreams）
pnpm memory:index:docs --full
```

正常运行时不用手动跑，插件每 15 分钟 / 每 5 回合自动增量索引。

检查 qdrant：

```text
collection: solaris_memory
向量维度: 1024
距离: Cosine
```

---

## 6. QQ / NapCat

```text
1. 安装 NapCat，用她自己的号登录：700014
   不要用爸的号登录，否则她会把自己的回执当成别人说的。
2. NapCat WebUI 开 WebSocket 服务器：127.0.0.1:3001
   access_token 和配置里的 token 一致。
3. NapCat 需要管理员权限，否则 worker 会一直崩、3001 不监听。
4. 计划任务自启 + 提权 + 无窗口：
   task: DaughterSolaris-QQ-Watchdog
   action: wscript.exe "D:\NapCat\watchdog-hidden.vbs"
```

启动后看：

```text
daughter/log/host.ndjson
  qq-bridge-start / qq-login-ok
dashboard 7788 的 QQ 登录状态
```

给她发一条私聊，确认能回。

---

## 7. 计划任务

### 备份

```text
名称：DaughterSolarisBackup
触发：每天 03:00
操作：wscript.exe "D:\Daughter-Solaris\scripts\backup-run.vbs"
权限：当前用户即可
```

重建命令（管理员 PowerShell）：

```powershell
schtasks /Create /TN "DaughterSolarisBackup" /SC DAILY /ST 03:00 ^
  /TR "wscript.exe \"D:\Daughter-Solaris\scripts\backup-run.vbs\"" /F
```

### QQ 看门狗

```text
名称：DaughterSolaris-QQ-Watchdog
触发：登录时 + 每 5 分钟
操作：wscript.exe "D:\NapCat\watchdog-hidden.vbs"
权限：最高
```

---

## 8. 验证清单

```powershell
cd D:\Daughter-Solaris
pnpm typecheck
pnpm test
pnpm build
```

启动 DSH 后：

```text
1. http://127.0.0.1:7788 能打开
2. /api/prompt 能看到人格段和状态段
3. 人格段包含：core、原则、习惯、重要的事、style、关系、当前说话人档案
4. 给她发 QQ 私聊，能收到回复
5. host.ndjson 有 qq-login-ok、persona-injected、heartbeat
6. memory/events.ndjson 在增长
7. dashboard 记忆索引不是“还没建”
8. 手动跑一次 pnpm memory:backup，网盘出现新 .enc
```

---

## 9. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 有消息但不回 | sessionId 不对，插件没装到她会话 | 填对 sessionId，重载插件 |
| 人格段是空的 | profile bundle 没加载 / sessionId 不匹配 | 看 host.ndjson 的 persona-miss |
| QQ 连不上 | NapCat 没管理员启动 / token 不对 | 查 3001 监听和 access_token |
| 云端检索报 401 | qdrant apiKey 错 | 改 standalone.json |
| 文档索引空 | 没跑 memory:index:docs | 跑一次，或等插件自动索引 |
| 备份解不开 | 密钥文件丢了/不对 | 只能找本地 tar 或旧副本 |
| 恢复后日记看不到 | 日记已迁到 memory/diary | 不要再找 daughter/diary |

---

## 10. 底线

```text
GitHub 仓库          → 代码和文档
daughter-backup-key  → 单独保存，丢了远程备份作废
standalone.json      → 凭据，单独保存一份
最近的 .enc / tar.gz → 她的全部记忆
```

有这四样，新电脑就能把她重新装起来。
