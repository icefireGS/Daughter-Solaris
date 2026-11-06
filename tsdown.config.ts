import { defineConfig } from "tsdown";

/**
 * 把 `packages/plugins/src/host.ts` 打成一个自包含的 ESM 文件。
 *
 * 为什么自包含：DSH 用 Node 加载，不认 `.ts`；而 `@daughter/adapter`
 * 是 workspace 里的源码包，不能作为裸标识符留在产物里。
 * 打包把 adapter 一起吞进去，产物只依赖 Node 内置模块。
 */
export default defineConfig({
  entry: ["packages/plugins/src/host.ts"],
  outDir: "packages/plugins/dist",
  format: ["esm"],
  platform: "node",
  target: "node22",
  clean: true,
  dts: false,
  sourcemap: false,
});
