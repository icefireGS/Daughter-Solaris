# 开发

> 现在还没有可运行的代码。本文定义**开始写代码时的约定**，以及 M0.1 要补齐的工具链。
> 如果你只想读设计，看 [设计文档](design/Daughter-Solaris-Design.md) 和 [评审](REVIEW.md) 就够了。

---

## 前置

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node | `>= 22.19.0` | DSH 的 `engines` 要求；本仓库同理 |
| pnpm | `>= 10` | workspace + 依赖管理 |
| DSH | `>= 0.2.1-rc.2` | 宿主。她是宿主级插件，没宿主跑不起来 |

三条常用命令：

```bash
pnpm install          # 装依赖 + 链接 workspace 包
pnpm check            # 文档检查 + tsc + vitest（CI 跑的就是这个）
pnpm daughter init    # 出生 / status 看她的状态
```

---

## 仓库布局

```
packages/
  contracts/     数据契约的 TypeScript 类型（由 schemas/ 派生）+ 迁移函数
  core/          本体 Mind：状态机、回合装配、单写者与锁
  state/         有界状态的读写、预算约束、原子写
  memory/        事件日志、派生视图、衰减、检索
  relations/     关系库、陌生人默认态、披露账本
  principles/    原则账簿的读写与校验
  llm/           模型调用的抽象（不含任何宿主 import）
  adapter/       ★ 唯一允许 import @deepseek-ai/* 的地方
  plugins/       把 adapter 与 core 装成 DSH 插件的装配层
scripts/         仓库自检、迁移、备份
schemas/         机器可读的数据契约（JSON Schema）
docs/            设计与决策
tests/           跨包集成测试（用 fake LLM，不启动 DSH）
```

### 边界规则（ADR-0003）

`packages/{core,state,memory,relations,principles,llm}` 里**不许出现**：

```ts
import { ... } from "@deepseek-ai/..."
```

由 `node scripts/check.mjs --only=boundary` 与 CI 强制。
需要宿主能力时，在 `packages/llm` 里定义一个**她的世界里的接口**，在 `adapter/` 里实现。

---

## M0.1 工具链（已装好）

一次性装好，之后 `pnpm check` 一条命令绿。

```bash
pnpm install        # 链接 workspace 包 + 装 devDeps
pnpm check          # = 文档检查 + tsc --noEmit + vitest run
```

已装：`typescript@5.9`、`vitest@5.1`、`@types/node@22`。
`tsdown`（打包）等真正要发布时再加——现在没有构建步骤，测试直接跑 TS 源码。

> **如果 `pnpm` 或 `node` 不在 PATH 里**：DSH 自带了一份运行时，
> 可以直接用绝对路径跑，例如
> ```
> "/c/Users/<你>/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe" \
>   "/c/Users/<你>/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.mjs" check
> ```
> 更省事的做法是装一个全局 Node 22 + pnpm 10/11。

---

## 本地联调（M0.4 之后）

DSH 的插件装载是通过 **profile**：`~/.dsh/profiles/desktop/`。

1. 在 profile 的 `package.json` 里加一条依赖，指向本仓库：

```jsonc
{
  "dependencies": {
    "dsh-solaris": "link:D:/Daughter-Solaris"
  },
  "dsh": {
    "profile": {
      "bundles": ["...", "dsh-solaris"]
    }
  }
}
```

2. 包内自带 `cordis.patch.yml`：

```yaml
- insert:
    - id: solaris-wake
      name: dsh-solaris/wake
    - id: solaris-core
      name: dsh-solaris/core
```

3. 重启 DSH（`cordis` 热重载不保证对宿主级服务安全，**改作用域相关的代码一律重启**）。
4. 在她的 profile 覆盖层里改配置，而不是改包里默认值：

```yaml
# ~/.dsh/profiles/desktop/cordis.patch.yml
- id: solaris-life
  name: dsh-solaris/life
  config:
    tick_minutes: 20
```

> 装在同一个 `dsh` 进程里的**其他插件**在宿主内没有沙箱。
> 本地联调只装自己信得过的包（[threat-model T12](threat-model.md)）。

---

## 调试

| 想知道 | 看哪里 |
|---|---|
| 她为什么这么说 | `~/daughter/memory/traces/<turn_id>.json`（装配快照 + 检索 id + 状态增量） |
| 她这一跳干了什么 | `~/daughter/log/YYYY-MM-DD.ndjson` |
| 她什么时候变的 | `~/daughter/changes.log` |
| 状态和历史对不对得上 | `node scripts/audit.mjs`（M0.2 之后） |
| 边界有没有被穿透 | `node scripts/check.mjs --only=boundary` |

**规矩：任何"她为什么这样"的问题，必须能只凭磁盘文件回答。**
如果答不上来，说明观测性还不够，先补 trace，再改代码。

---

## 代码约定

- ESM + TypeScript `strict`；不引入 CJS 兼容层。
- **不要 `export default`**（Cordis 插件除外，它按 `apply` 约定走）。
- 时间是注入的（`Clock` 接口），**不要在业务代码里直接 `Date.now()`**——
  否则你没法测"睡了三天"。
- 文件系统也是注入的（`Fs` 接口），测试用内存实现。
- 每个"写"操作都要能被 audit 追踪到来源。
- 中文注释可以，但**标识符、文件名、commit 主题用英文**。

---

## Definition of Done

一个 PR 只有在下面全绿时才算完成：

- [ ] `node scripts/check.mjs` 通过
- [ ] 新增/修改的行为有测试；涉及"她"的测试用 fake LLM，**不联网**
- [ ] 改了数据格式 → 同步改 `schemas/` 与 [data-contract.md](data-contract.md)，并写迁移
- [ ] 改了架构取舍 → 新增 ADR，或显式在 PR 里引用现有 ADR
- [ ] 没有引入控制面板、没有引入"参与度"类指标（§10 反模式清单）
- [ ] 如果它让某件事"看起来更好"但没让人格更自洽，**说清楚为什么还要做**

---

## 提交信息

```
<type>(<scope>): <subject>

why: <为什么>
how: <怎么做的，一句话>
refs: <ADR / design §>
```

`type` ∈ `feat|fix|refactor|test|docs|chore|data`。
`scope` 用包名（`core` / `memory` / `wake` / `adapter` …）。

例：

```
data(core): add derived_from to state.json

why: 恢复备份时必须能校验"状态与历史还指得着彼此"（T11）
how: state 增加可选字段，迁移 v1.0 -> v1.1 自动填最后一条事件 id
refs: docs/threat-model.md T11, docs/data-contract.md §7
```
