/**
 * 把实体（人）并进图：她叫他 / QQ号 / QQ昵称 / 他自称 / 关系。
 *
 *   pnpm exec tsx scripts/sync-entities.ts
 */
import { nodeFileSystem } from "@daughter/state";
import { homedir } from "node:os";
import { join } from "node:path";
import { syncEntitiesToGraph } from "../src/entity-graph.js";

const homeDir = join(homedir(), "daughter");
const fs = nodeFileSystem;
const count = await syncEntitiesToGraph(fs, homeDir);
console.log(`实体三元组：${count} 条已并进图`);
