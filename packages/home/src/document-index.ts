/**
 * 文档索引：她自建的笔记、日记、周记也进向量库。
 *
 * 和事件索引分开记进度：memory/.doc-index.json 存 id → 内容指纹。
 * 内容没变就不重复 embedding；改过的覆盖同一个点；删掉的点也删掉。
 */
import type { FileSystemPort } from "@daughter/state";
import type { EmbeddingConfig, QdrantConfig } from "@daughter/senses";
import { deletePoint, embed, upsertPoints } from "@daughter/senses";

export interface DocIndexResult {
  pushed: number;
  total: number;
}

/** 把一篇文档切成和召回一致的小块。 */
export function documentChunks(text: string, max = 260): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    if (line.startsWith("#")) continue;
    if (current.length + line.length > max && current !== "") {
      chunks.push(current.trim());
      current = "";
    }
    current += line + " ";
  }
  if (current.trim() !== "") chunks.push(current.trim());
  return chunks.filter((chunk) => chunk !== "");
}

const fingerprint = (text: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  }
  return h.toString(16);
};

export interface DocSource {
  id: string;
  text: string;
  docPath: string;
}

const visit = async (
  fs: FileSystemPort,
  root: string,
  relative: string,
  out: DocSource[],
): Promise<void> => {
  const dir = relative === "" ? root : `${root}/${relative}`;
  let entries;
  try {
    entries = await fs.list(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
    if (entry.kind === "directory") {
      await visit(fs, root, child, out);
      continue;
    }
    if (!entry.name.endsWith(".md")) continue;
    const path = `${root}/${child}`;
    let text = "";
    try {
      text = await fs.readFile(path);
    } catch {
      continue;
    }
    for (const [index, chunk] of documentChunks(text).slice(0, 60).entries()) {
      out.push({ id: `doc:${child}:${index}`, text: chunk, docPath: child });
    }
  }
};

/** memory 下所有 .md，索引和召回共用同一份清单。 */
export async function listMemoryDocuments(
  fs: FileSystemPort,
  homeDir: string,
): Promise<DocSource[]> {
  const out: DocSource[] = [];
  await visit(fs, `${homeDir}/memory`, "", out);
  return out;
}

export async function indexDocuments(
  fs: FileSystemPort,
  homeDir: string,
  embedding: EmbeddingConfig | undefined,
  qdrant: QdrantConfig | undefined,
): Promise<DocIndexResult> {
  if (embedding === undefined || qdrant === undefined) return { pushed: 0, total: 0 };

  const sources = await listMemoryDocuments(fs, homeDir);

  const manifestPath = `${homeDir}/memory/.doc-index.json`;
  let manifest: Record<string, string> = {};
  try {
    manifest = JSON.parse(await fs.readFile(manifestPath)) as Record<string, string>;
  } catch {
    manifest = {};
  }

  const current = new Map<string, string>();
  for (const source of sources) current.set(source.id, fingerprint(source.text));

  // 文档删掉或变短：多余的旧点删掉
  for (const oldId of Object.keys(manifest)) {
    if (current.has(oldId)) continue;
    await deletePoint(qdrant, oldId).catch(() => false);
    delete manifest[oldId];
  }

  const wanted = sources.filter((source) => manifest[source.id] !== current.get(source.id));
  let pushed = 0;
  const BATCH = 32;
  for (let start = 0; start < wanted.length; start += BATCH) {
    const slice = wanted.slice(start, start + BATCH);
    const vectors = await embed(slice.map((item) => item.text.slice(0, 200)), embedding);
    const points = slice.flatMap((item, index) => {
      const vector = vectors[index] ?? [];
      if (vector.length === 0) return [];
      return [
        {
          id: item.id,
          vector,
          payload: { eventId: item.id, kind: "doc", docPath: item.docPath },
        },
      ];
    });
    if (points.length === 0) continue;
    const ok = await upsertPoints(qdrant, points);
    if (!ok) break;
    for (const point of points) {
      manifest[point.id] = current.get(point.id) ?? "";
      pushed += 1;
    }
    await fs.writeFile(manifestPath, JSON.stringify(manifest) + "\n");
  }

  if (wanted.length === 0) {
    await fs.writeFile(manifestPath, JSON.stringify(manifest) + "\n").catch(() => undefined);
  }

  return { pushed, total: Object.keys(manifest).length };
}
