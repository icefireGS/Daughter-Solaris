import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical.js";

/**
 * 哈希链。用途是**检测**篡改，不是防止——同用户权限下防不住写盘的人，
 * 我们只要求"改了一定看得见"（见 docs/threat-model.md T6）。
 *
 * 约定（docs/data-contract.md §4.3）：
 *   hash = sha256(prev + "\n" + canonicalJson(记录去掉 hash 字段))
 */
export const GENESIS_HASH = "0".repeat(64);

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/** 字节级 sha256。备份清单用它校验每个文件。 */
export function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** 计算一条记录的哈希。记录里的 `hash` 字段会被忽略。 */
export function computeRecordHash(record: Record<string, unknown>): string {
  const body: Record<string, unknown> = { ...record };
  delete body.hash;
  const prev = typeof body.prev === "string" ? body.prev : GENESIS_HASH;
  return sha256Hex(`${prev}\n${canonicalJson(body)}`);
}

/**
 * 给一条还没有 `prev` / `hash` 的记录封口。
 * 不修改入参，返回新对象。
 */
export function sealRecord<T extends Record<string, unknown>>(
  body: T,
  prev: string,
): T & { prev: string; hash: string } {
  const withPrev = { ...body, prev };
  return { ...withPrev, hash: computeRecordHash(withPrev) };
}

export type ChainProblemKind = "missing-fields" | "genesis" | "link" | "hash";

export interface ChainProblem {
  /** 出问题的记录下标（从 0 开始）。 */
  index: number;
  kind: ChainProblemKind;
}

/**
 * 校验整条链。返回**所有**问题，而不是第一个——
 * 审计时更想知道"从哪开始坏、坏了多少条"。
 */
export function verifyChain(
  records: readonly Record<string, unknown>[],
): ChainProblem[] {
  const problems: ChainProblem[] = [];
  let expectedPrev = GENESIS_HASH;

  records.forEach((record, index) => {
    const { prev, hash } = record;

    if (typeof prev !== "string" || typeof hash !== "string") {
      problems.push({ index, kind: "missing-fields" });
      return;
    }

    if (prev !== expectedPrev) {
      problems.push({ index, kind: index === 0 ? "genesis" : "link" });
    }

    if (computeRecordHash(record) !== hash) {
      problems.push({ index, kind: "hash" });
    }

    expectedPrev = hash;
  });

  return problems;
}
