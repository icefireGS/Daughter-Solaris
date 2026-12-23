import { describe, expect, it } from "vitest";
import { withFileLock } from "../src/serialize.js";

describe("Windows 事件日志写入队列", () => {
  it("同一盘符路径的两种分隔符不能同时进入", async () => {
    const order: string[] = [];
    const first = withFileLock("C:\\home\\memory\\events.ndjson", async () => {
      order.push("turn");
      await Promise.resolve();
      order.push("sealed");
    });
    const second = withFileLock("C:\\home/memory/events.ndjson", async () => {
      order.push("note");
    });
    await Promise.all([first, second]);
    expect(order).toEqual(["turn", "sealed", "note"]);
  });
});
