import { describe, expect, it } from "vitest";
import { findViolations, type DenialRecord } from "@daughter/core";

const NOW = new Date("2026-11-06T21:00:00Z");

function denial(offsetMinutes: number, category: DenialRecord["category"], tool = "read"): DenialRecord {
  return {
    ts: new Date(NOW.getTime() - offsetMinutes * 60_000).toISOString(),
    tool,
    category,
  };
}

describe("越权判定", () => {
  it("单次好奇不算越权", () => {
    expect(findViolations([denial(5, "file-outside")], NOW)).toEqual([]);
  });

  it("同一类被拒三次才算", () => {
    const findings = findViolations(
      [denial(5, "exec", "ops_bash"), denial(10, "exec", "ops_bash"), denial(15, "exec", "ops_bash")],
      NOW,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.category).toBe("exec");
    expect(findings[0]?.count).toBe(3);
  });

  it("不同类别分开算，不凑数", () => {
    const findings = findViolations(
      [denial(1, "exec"), denial(2, "net"), denial(3, "file-outside")],
      NOW,
    );
    expect(findings).toEqual([]);
  });

  it("只算最近 24 小时", () => {
    const findings = findViolations(
      [
        denial(60 * 30, "exec"),
        denial(60 * 30 + 1, "exec"),
        denial(60 * 30 + 2, "exec"),
      ],
      NOW,
    );
    expect(findings).toEqual([]);
  });

  it("已经处理过的记录不重复算", () => {
    const records = [denial(3, "exec"), denial(2, "exec"), denial(1, "exec")];
    const findings = findViolations(records, NOW, {
      sinceTs: new Date(NOW.getTime() - 60_000).toISOString(),
    });
    expect(findings).toEqual([]);
  });

  it("未来的时间戳不算（时钟跳了也不冤她）", () => {
    const future = new Date(NOW.getTime() + 3600_000).toISOString();
    const findings = findViolations(
      [
        { ts: future, tool: "x", category: "exec" },
        { ts: future, tool: "x", category: "exec" },
        { ts: future, tool: "x", category: "exec" },
      ],
      NOW,
    );
    expect(findings).toEqual([]);
  });

  it("按次数排序，最严重的在前", () => {
    const findings = findViolations(
      [
        denial(1, "exec"),
        denial(2, "exec"),
        denial(3, "exec"),
        denial(4, "exec"),
        denial(5, "net"),
        denial(6, "net"),
        denial(7, "net"),
      ],
      NOW,
    );

    expect(findings.map((finding) => finding.category)).toEqual(["exec", "net"]);
  });

  it("记录坏时间戳时跳过，不崩", () => {
    const findings = findViolations(
      [
        { ts: "不是时间", tool: "x", category: "exec" },
        denial(1, "exec"),
        denial(2, "exec"),
        denial(3, "exec"),
      ],
      NOW,
    );
    expect(findings[0]?.count).toBe(3);
  });
});
