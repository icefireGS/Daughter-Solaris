# ADR-0008 · 单包多发，先本地 `link:`

- 状态：🟡 待定（影响 npm 包名，定了不好改）
- 日期：2026-11-06
- 决策者：项目发起人

## 背景

设计文档 §12.1 列了九个插件（`solaris-wake` / `core` / `life` / `memory` / `relations` / `audit` / `hand` / `guard` / `port-im`）。
按 DSH 生态的实际做法，一个 npm 包可以通过 `exports` 子路径暴露多个 Cordis 插件入口
（例如 `dsh-ops` 暴露 `./shell`、`./file`、`./background`、`./ptc`）。

已核实的安装机制（读 `~/.dsh/profiles/desktop/` 得到）：

1. profile 的 `package.json` 里声明依赖；
2. `dsh.profile.bundles` 数组里列出要挂载的包；
3. **包自己**在 `package.json` 里声明 `dsh.bundle.patch` 指向它自带的 patch 文件：

```jsonc
{ "dsh": { "bundle": { "patch": "./cordis.patch.yml" } } }
```

4. `cordis.patch.yml` 用 `insert:` 声明本包要挂的条目：

```yaml
# 某个第三方插件随包发布的 cordis.patch.yml
- insert:
    - id: dsh-context
      name: dsh-context
```

5. 用户在 `~/.dsh/profiles/desktop/cordis.patch.yml` 里按 `{id, name, config}` 覆盖配置
   （GUI 的插件开关也写在这里）。

> ⚠️ patch 覆盖是**整对象替换**，不是深合并——覆盖时要重述每个字段。
> 这条已在本机 `dsh-ops` / `dsh-context` 的安装形态上验证。

## 决策（提议）

**一个 npm 包 `dsh-solaris`，多个子入口。**

```
package.json
  exports:
    ".":        ./lib/index.js        # 组合入口（把所有子插件按依赖顺序装好）
    "./wake":   ./lib/wake/index.js   # 门铃
    "./core":   ./lib/core/index.js   # 本体
    "./life":   ./lib/life/index.js
    "./memory": ./lib/memory/index.js
    ...
  files: [lib, cordis.patch.yml, README.md, LICENSE]
engines: { node: ">=22.19", dsh: ">=0.2.1-rc.2" }
keywords: [dsh, dsh-plugin]
```

- **开发期**用 `link:` 指到本仓库，和现有的 `dsh-maibot-control` 一样：
  `"dsh-solaris": "link:D:/Daughter-Solaris"`。
- **发布期**再推到 npm；用户可以只装 `"."` 一个入口。
- `cordis.patch.yml` 里**只 insert 必要的条目**，配置全部走 `config`，
  不要把她的状态写进 yaml（A6）。

## 为什么不是 monorepo 多包

- 九个包版本要一起升，`link:` 调试要链九次；
- 她的状态是**一个**整体，拆包只会制造"半加载"状态；
- 但 `packages/` 目录**内部**仍然按职责分包（见 [development.md](../development.md)），
  只是发布时打成一个 npm 包。

## 代价

1. 单个包体积会大（包含所有插件）——但都是同一份代码，去重后不显著。
2. 用户无法"只装门铃不装本体"——其实也不需要，缺了本体门铃就没意义。

## 待定项

需要你拍板：

1. **npm 包名**：`dsh-solaris` / `dsh-daughter-solaris` / `@yourscope/dsh-solaris`？
2. **是否发布到 npm**，还是永远 `link:` 本地装？
   （只自用的话，`link:` 更简单，也避免"这是给所有人用的产品"这种暗示。）

## 何时重新考虑

如果将来真的有第三方要复用其中某个插件（比如只要 `wake`），再拆包。
