# 装进 DSH

> M0.5 的问题只有一个：**她能不能在宿主里活成单例，而不是碎成 N 份。**

---

## 现在到哪了

| 项 | 状态 |
|---|---|
| 宿主级注册的**代码** | ✅ `packages/adapter` |
| 在**真实 Cordis** 里验证单例 | ✅ 4 条测试通过 |
| 装进 DSH（profile + 重启） | ⏳ 需要打包 + 重启 |
| 打包成 Node 能加载的 `.js` | ❌ **还没做**（见文末） |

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

## 装进去的四步

前提：先把这个包装成 Node 能加载的 JS（见文末"缺口"）。

1. **加依赖**（`~/.dsh/profiles/desktop/package.json`）：

```jsonc
{
  "dependencies": {
    "dsh-solaris": "link:D:/Daughter-Solaris/packages/plugins"
  },
  "dsh": {
    "profile": {
      "bundles": ["...", "dsh-solaris"]
    }
  }
}
```

2. 跑一次 `pnpm install`（在 profile 目录里），让 `link:` 生效。

3. **重启 DSH**（Cordis 热重载对宿主级服务不保证安全，作用域相关的改动一律重启）。

4. 确认 `~/daughter/log/host.ndjson` 出现一行：

```json
{"ts":"…","event":"host-start","instanceId":"…","pid":12345,"homeDir":"C:/Users/USER/daughter"}
```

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

## 为什么现在没装

**重启 DSH 会中断你当前这个会话。**

装进去本身不可怕，可怕的是装了一个有问题的插件后再也起不来。
所以顺序是：先把包做成能加载的 `.js`，先在仓库里跑通，再找个你方便被打断的时间装。

---

## 缺口：打包

`packages/plugins` 现在的 `exports` 指向 `.ts`——仓库内能跑（tsx / vitest），
**但 DSH 用 Node 加载，不认 `.ts`**。

要补的：

1. 加 `tsdown`（DSH 生态里 `dsh-context` / `dsh-ops` 都用它）；
2. 把 `@daughter/adapter` 打进同一个 `dist/host.js`（workspace 依赖不能是裸标识符）；
3. `package.json` 的 `exports["./host"]` 改成 `./dist/host.js`；
4. `files: ["dist", "cordis.patch.yml"]`；
5. 加一个"构建产物能被打包"的测试（至少能 export 出 `apply`）。

做完这一步，`link:` 才真的能被 DSH 加载。

---

## 一条要说清的边界

即使装进去了，这一版**只注册一个服务、写一行启动日志**。
她不说话、不记事、不睡觉——那些是 M0.6 之后的事。

M0.5 只是把最危险的那个假设（"她能成为单例"）钉死。
