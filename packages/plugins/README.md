# dsh-solaris（插件包）

她的宿主级插件。**装配层**：只把 `@daughter/adapter` 装成 Cordis 能加载的入口，
不含任何人格逻辑。

```bash
pnpm build     # → dist/host.mjs（自包含，只依赖 node 内置）
pnpm smoke     # 用真实 Cordis 加载产物，验证单例
```

产物必须存在，`exports["./host"]` 指向它。**`dist/` 不进仓库**——
装进 DSH 前记得先 `pnpm build`。

详解见 [docs/host-integration.md](../../docs/host-integration.md)。
