# 装进 DSH

> M0.5 的问题只有一个：**她能不能在宿主里活成单例，而不是碎成 N 份。**

---

## 现在到哪了

| 项 | 状态 |
|---|---|
| 宿主级注册的**代码** | ✅ `packages/adapter` |
| 在**真实 Cordis** 里验证单例 | ✅ 4 条单元测试 + 产物冒烟 |
| 打包成 Node 能加载的 `.mjs` | ✅ `pnpm build`（tsdown，自包含，只依赖 node 内置） |
| 装进 DSH profile | ✅ `link:` + `bundles` 已配置，`dsh-solaris/host` 解析正常 |
| **重启 DSH 实测** | ⏳ **待你挑时间重启** |

> 重启之后，把 `log/host.ndjson` 的结果补到本文末尾的"验证记录"里。

---

## 为什么这一行决定她会不会碎

```ts
ctx.provide("solarisMind", mind)   // 写在哪个 ctx，就在哪个作用域
```

- 写在**宿主** ctx → 一个进程里只有一个她，所有会话共享；
- 写在**会话 / agent** ctx → 每个会话一个她，关掉标签页她就没了。

设计文档 A11 的全部重量压在这一行上（[dsh-api-notes §1](dsh-api-notes.md)）。

---

## 验证到了什么

`packages/adapter/test/cordis.test.ts`，跑在**真实的 `@deepseek-ai/cordis@4.0.5`**（与宿主同版本）上：

| 验证 | 结果 |
|---|---|
| 插件能挂上，服务真的在 | ✅ |
| 两个「会话」看到**同一个实例** | ✅ |
| 嵌套子上下文也是同一个 | ✅ |
| 卸载后服务没了（不留半死的她） | ✅ |
| 不同宿主进程 → 不同 `instanceId` | ✅ |

```ts
const ctx = new Context();
ctx.plugin({ name, inject, apply }, { homeDir });
const root = ctx.get("solarisMind");
ctx.extend({}).get("solarisMind") === root   // true
```

**这回答的是同一个问题**，只是没经过 DSH 的 profile/loader 那一层。
剩下没验的是"DSH 会不会把这一行挂到根上下文"——那需要真装进去重启一次。

---

## 已经装好了（2026-11-06）

profile 被改了两处（`~/.dsh/profiles/desktop/package.json`，改之前已备份成 `package.json.bak-*`）：

```jsonc
{
  "dependencies": { "dsh-solaris": "link:D:/Daughter-Solaris/packages/plugins" },
  "dsh": { "profile": { "bundles": ["…", "dsh-solaris"] } }
}
```

`pnpm install` 之后，从 profile 里已经能解析到它：

```
$ node --input-type=module -e "import('dsh-solaris/host').then(m=>console.log(m.name, m.inject))"
solaris-mind []
```

**现在只差重启。**

---

## 重启之后怎么验（三条）

| 动作 | 看什么 | 说明 |
|---|---|---|
| 启动一次 | `host.ndjson` 多一行 `host-start`，**每个进程只有一行** | 两行 = 她裂了 |
| 关掉窗口再打开 | **没有**新的 `host-start`，也没有 `host-dispose` | 进程还在托盘里，她没死 |
| 从托盘退出 | 多一行 `host-dispose` | 正常睡觉 |

**"两行 host-start"是最重要的失败信号。**
它意味着插件被挂到了每个会话上——那正是 A11 要防的事。

---

## 回滚（一分钟）

如果重启后 DSH 起不来：

1. 编辑 `~/.dsh/profiles/desktop/package.json`，删掉 `dsh-solaris` 这一条依赖**和** `bundles` 里的那一项；
2. 或者直接还原备份：`cp package.json.bak-20261106-204004 package.json`；
3. 重启 DSH。

仓库里什么都不用改——插件只是没被加载。

---

## 打包是怎么做的

1. `tsdown`（DSH 生态里 `dsh-context` / `dsh-ops` 都用它）；
2. 把 `@daughter/adapter` **打进同一个产物**——workspace 包不能作为裸标识符留在里面；
3. 产物 `packages/plugins/dist/host.mjs`，**只 import 三个 node 内置模块**（`crypto` / `os` / `fs/promises`）；
4. `exports["./host"]` → `./dist/host.mjs`，`dsh.bundle.patch` → `./cordis.patch.yml`；
5. `pnpm smoke` 会用**真实的 Cordis** 加载这个产物，断言服务注册 + 两个会话同一个实例 + 卸载干净。

CI 里也跑这一步：`pnpm build && pnpm smoke`。

---

## 一条要说清的边界

即使装进去了，这一版**只注册一个服务、写一行启动日志**。
她不说话、不记事、不睡觉——那些是 M0.6 之后的事。

M0.5 只是把最危险的那个假设（"她能成为单例"）钉死。

---

## 验证记录

每次重启后往这里追加一条。**没有这一步，M0.5 不算过。**

| 日期 | instanceId | 启动时 host-start 行数 | 关窗口后新增 | 托盘退出 | 结论 |
|---|---|---|---|---|---|
| 2026-11-06 | `0493a30a…` | **1** | 未测 | 1 行 `host-dispose` | ✅ 单例 |

### 实测记录（2026-11-06 20:41）

```
pid 35816 → host-start 12:40:11Z | host-dispose 12:41:41Z
pid 19660 → host-start 12:41:50Z
```

三条都对上了：

1. **每个进程恰好一行 `host-start`** —— 她没有被挂到每个会话上。
   如果裂了，这里会是 N 行（N = 会话数）。
2. **退出时 `host-dispose` 正常触发** —— `ctx.effect` 的拆除钩子有效，
   进程是优雅退出的，不是被强杀。
3. **新进程 = 新 `instanceId`** —— 两个 id 不同，"一个进程一个她"成立。
   反过来说，**同一个 id 出现在两个进程里才可怕**（两个她共用一个身份）。

**额外观察**：第一行 `host-start` 出现在 12:40:11Z，那时**还没重启**——
是 profile 的 `pnpm install` 触发 HMR 重组的。也就是说这个插件能被热加载，
且热加载没有把进程搞坏（它半小时后正常退出）。
**但这不能代替重启验证**：热重载对宿主级服务的保证比冷启动弱，
所以上面的结论取自冷启动那一次。

**未测的一项**：关窗口后是否新增行。需要在不退出 DSH 的前提下关掉窗口再看一次日志。
按 `lib/main.js:12894` 的行为（关窗口 = `preventDefault` + 隐藏到托盘），预期是**不新增**。

判断标准：

- **启动 1 行** → 她是单例 ✅
- **启动 2 行及以上** → 被挂到每个会话上了 ❌ 停下来查 `cordis.patch.yml` 和 bundle 位置
- 关窗口后**没有**新增行 → 进程还在托盘里 ✅
- 托盘退出后多一行 `host-dispose` → 正常睡觉 ✅

---

## 一个容易误判的现象：HMR 重组

改 profile 的 `cordis.patch.yml` 会让宿主**就地重载插件**，日志里会出现一对：

```
13:11:22.797 host-dispose  instanceId=8b87f899…  pid=34128
13:11:22.798 host-start    instanceId=e26bd930…  pid=34128
```

**同一个 pid、两个不同的 instanceId、紧挨着的 dispose/start = 正常重载**，
不是"她裂了"。判断标准是：

| 现象 | 含义 |
|---|---|
| 同 pid 的 dispose → start 紧挨着 | ✅ 重载（改配置触发的） |
| **只有 start，没有 dispose，且同 pid 多条** | ❌ 被挂到每个会话上了 |
| start 与 dispose 分属不同 pid | ✅ 正常重启 |

所以"两行 host-start"这条判据要加个限定：**同一次 apply 里出现两行**才算裂。
