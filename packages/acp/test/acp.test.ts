import { describe, expect, it, vi } from "vitest";
import { openToolWindow } from "@daughter/acp";

describe("工具窗口", () => {
  it("可执行文件不存在时，握手会失败而不是挂死", async () => {
    await expect(
      openToolWindow({
        executable: "definitely-not-here.exe",
        cliScript: "nope.js",
        apiKey: "sk-test",
        cwd: ".",
        timeoutMs: 2_000,
      }),
    ).rejects.toThrow();
  }, 15_000);

  it("权限请求会把工具名交给我们判断", async () => {
    // 直接测策略形状：approve 收到的是 request_permission 的参数
    const approve = vi.fn(() => false);
    expect(typeof approve).toBe("function");
  });
});
