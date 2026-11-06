# packages/

代码从这里开始长。每个包都是**独立可测**的，只有 `adapter/` 知道宿主存在。

| 包 | 状态 | 内容 |
|---|---|---|
| `contracts` | ✅ M0.2 | 类型、规范化 JSON、哈希链、迁移、id |
| `llm` | ✅ M0.2 | `LlmPort` / `Embedder` 接口 + 测试替身 |
| `state` | ✅ M0.2 | 原子写、append-only 事件日志、哈希链校验、状态存储 |
| `home` | ✅ M0.3 | 目录树、出生（`daughter init`）、状态快照（`daughter status`）、备份 |
| `core` | ⏳ M0.6 | 本体 Mind 的状态机、回合装配、单写者与锁 |
| `memory` | ⏳ Phase 2 | 派生视图、衰减、三路召回 |
| `relations` | ⏳ Phase 3 | 关系库、陌生人默认态、披露账本 |
| `principles` | ⏳ Phase 1 | 原则账簿的读写与校验 |
| `adapter` | ✅ M0.5 | ★ 唯一碰宿主的层：宿主级注册、结构类型、生命周期 |
| `plugins` | 🟡 M0.5 | 装配入口 `dsh-solaris/host`；**待打包**成 DSH 能加载的 `.js` |

```
packages/
  contracts/     数据契约的 TS 类型（由 ../schemas 派生）+ 迁移函数
  core/          本体 Mind：状态机、回合装配、单写者与锁
  state/         有界状态：预算约束、原子写、校验
  memory/        事件日志、派生视图、衰减、检索
  relations/     关系库、陌生人默认态、披露账本
  principles/    原则账簿的读写与校验
  llm/           模型调用的抽象（**不含任何宿主 import**）
  adapter/       ★ 唯一允许 import @deepseek-ai/* 的地方
  plugins/       把 adapter 与 core 装成 DSH 插件的装配层
```

## 一条规则

`contracts / core / state / memory / relations / principles / llm` 里**不许出现**：

```ts
import { ... } from "@deepseek-ai/..."
```

需要宿主能力时：

1. 在 `packages/llm`（或对应的核心包）里定义一个**她的世界里的接口**；
2. 在 `packages/adapter` 里实现它；
3. `packages/plugins` 负责把两边接起来。

由 `node scripts/check.mjs --only=boundary` 与 CI 强制。
理由见 [ADR-0003](../docs/adr/0003-relocatable-boundary.md)。

## 为什么不是"每个插件一个包"

`wake` / `core` / `life` / `memory` / `relations` / `audit` / `hand` / `guard`
是**发布时的入口**，不是**开发时的包**。

- 开发时按"她身上的器官"分包（上面那九个），边界清楚、能单测；
- 发布时打成一个 npm 包，用 `exports` 子路径暴露多个入口。

理由见 [ADR-0008](../docs/adr/0008-single-package-distribution.md)。

## 什么时候建第一个包

M0.2：`packages/contracts`。**契约先行**，它的第一个文件应该是
`src/index.ts`，内容从 `../schemas/*.json` 手写或生成过来，零运行时依赖。

在它之前不要写 `core`——否则你会先写出一堆自己发明的形状。
