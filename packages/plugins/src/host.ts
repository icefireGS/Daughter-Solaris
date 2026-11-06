/**
 * `dsh-solaris/host` —— 宿主级插件入口。
 *
 * Cordis 会 import 这个模块，读 `name` / `inject` / `apply`。
 * 装配层只做转发：真正的事在 `@daughter/adapter`。
 *
 * ⚠️ 现在 exports 指向 `.ts`：仓库内能跑（tsx / vitest），
 * **但直接装进 DSH 还不行**——DSH 用 Node 加载，需要 `.js`。
 * 打包步骤见 docs/host-integration.md。
 */
export { apply, inject, name } from "@daughter/adapter";
