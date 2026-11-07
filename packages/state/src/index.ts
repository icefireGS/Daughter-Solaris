/**
 * @daughter/state
 *
 * 有界状态的读写与审计：原子写、append-only 事件日志、哈希链、迁移。
 *
 * **不 import 任何 `@deepseek-ai/*`**（ADR-0003）。
 */
export { FileSystemError, type DirEntry, type FileSystemPort } from "./fs.js";
export { nodeFileSystem } from "./node-fs.js";
export { MemoryFileSystem, type MemoryFsOptions } from "./memory-fs.js";
export { atomicWriteText, updateJsonFile } from "./atomic.js";
export { EventLog, EventLogError, type EventLogOpenOptions, type EventLogSnapshot } from "./event-log.js";
export { StateStore, StateStoreError, type LoadResult, type StateStoreOptions } from "./state-store.js";
export {
  TarError,
  createTar,
  gunzipBytes,
  gzipBytes,
  readTar,
  type TarEntry,
} from "./tar.js";

export { withFileLock } from "./serialize.js";
