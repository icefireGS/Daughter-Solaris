/**
 * 收到的图：下载成 base64，让她自己看。
 *
 * QQ 的图有两个来源：url（可以直接下）和 file://（本机路径）。
 * 取不到就不传——她至少还知道"有张图"。
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export interface LoadedImage {
  data: string;
  mediaType: string;
  name?: string;
  /** 原始字节，偷表情时直接存。 */
  bytes: Buffer;
}

const MAX_BYTES = 8 * 1024 * 1024;

function mediaTypeOf(source: string): string {
  const lower = source.toLowerCase();
  if (lower.includes(".png")) return "image/png";
  if (lower.includes(".gif")) return "image/gif";
  if (lower.includes(".webp")) return "image/webp";
  return "image/jpeg";
}

async function bytesOf(source: string): Promise<Buffer | null> {
  try {
    if (source.startsWith("file://")) {
      const bytes = await readFile(fileURLToPath(source));
      return bytes.length > MAX_BYTES ? null : bytes;
    }
    if (source.startsWith("http://") || source.startsWith("https://")) {
      const response = await fetch(source);
      if (!response.ok) return null;
      const buffer = Buffer.from(await response.arrayBuffer());
      return buffer.length > MAX_BYTES ? null : buffer;
    }
    // 相对路径当作本地文件
    const bytes = await readFile(source);
    return bytes.length > MAX_BYTES ? null : bytes;
  } catch {
    return null;
  }
}

/** 把一条消息里的图都下下来（最多三张，多了也没意义）。 */
export async function loadImages(sources: readonly string[]): Promise<LoadedImage[]> {
  const loaded: LoadedImage[] = [];

  for (const source of sources.slice(0, 3)) {
    const bytes = await bytesOf(source);
    if (bytes === null) continue;
    loaded.push({
      bytes,
      data: bytes.toString("base64"),
      mediaType: mediaTypeOf(source),
    });
  }

  return loaded;
}
