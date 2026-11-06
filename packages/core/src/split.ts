/**
 * 把一段话拆成几条消息发。
 *
 * 人在 QQ 上不会一次发一大段——会一句一句发。
 * 这个改动比调语气更直接：**看起来像是一个人在打字，而不是一个系统在输出**。
 *
 * 两条约束：
 *   1. 一条别长过 60 字；太长的一整段看着就假
 *   2. 最多拆三条；再多就是刷屏
 */

export interface SplitOptions {
  /** 短于这个总长度就不拆——一句「嗯」也拆就刻意了。 */
  minTotal?: number;
  /** 单条上限。 */
  maxChunk?: number;
  /** 最多几条。 */
  maxChunks?: number;
}

export const SPLIT_MIN_TOTAL = 24;
export const SPLIT_MAX_CHUNK = 60;
export const SPLIT_MAX_CHUNKS = 3;

/** 句末标点。保留在句子里。 */
const BREAK = /([。！？!?…]+|\.{3,})/;

export function splitMessage(text: string, options: SplitOptions = {}): string[] {
  const trimmed = text.trim();
  if (trimmed === "") return [];

  const minTotal = options.minTotal ?? SPLIT_MIN_TOTAL;
  const maxChunk = options.maxChunk ?? SPLIT_MAX_CHUNK;
  const maxChunks = options.maxChunks ?? SPLIT_MAX_CHUNKS;

  // 短话不拆
  if (trimmed.length < minTotal) return [trimmed];

  // 先把段落切开，再按句号切；句号跟着前半句走
  const sentences: string[] = [];
  for (const paragraph of trimmed.split(/\n+/)) {
    const parts = paragraph.split(BREAK);
    let buffer = "";
    for (const part of parts) {
      if (part === "") continue;
      buffer += part;
      if (BREAK.test(part)) {
        sentences.push(buffer);
        buffer = "";
      }
    }
    if (buffer.trim() !== "") sentences.push(buffer);
  }

  // 分几条：短话一条，中等两条，长的三条——按句子均匀分
  const clean = sentences.map((sentence) => sentence.trim()).filter((sentence) => sentence !== "");
  if (clean.length <= 1) return [clean.join("") || trimmed];

  const total = clean.reduce((sum, sentence) => sum + sentence.length, 0);
  const desired = total < minTotal ? 1 : total < maxChunk * 2 ? 2 : maxChunks;
  const count = Math.min(desired, clean.length);

  if (count <= 1) return [clean.join("")];

  const chunks: string[] = [];
  const target = total / count;
  let buffer = "";
  let used = 0;

  for (const sentence of clean) {
    buffer += sentence;
    used += sentence.length;

    const remaining = count - chunks.length;
    // 已经攒够一份，而且剩下的句子还够分
    if (used >= target && chunks.length < count - 1 && remaining > 1) {
      chunks.push(buffer);
      buffer = "";
      used = 0;
    }
  }

  if (buffer !== "") {
    if (chunks.length < count) chunks.push(buffer);
    else chunks[chunks.length - 1] = `${chunks[chunks.length - 1] ?? ""}${buffer}`;
  }

  return chunks.length === 0 ? [trimmed] : chunks;
}
