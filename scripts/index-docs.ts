#!/usr/bin/env node
/**
 * 重建文档索引（memory 下所有 .md → qdrant）。
 *
 *   tsx scripts/index-docs.ts          增量（按内容指纹）
 *   tsx scripts/index-docs.ts --full   先删光 doc 点再全量推
 */
import { readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { indexDocuments } from '../packages/home/src/index.ts';
import { nodeFileSystem } from '../packages/state/src/index.ts';

const home = join(homedir(), 'daughter');
const full = process.argv.includes('--full');
const config = JSON.parse(readFileSync(join(home, 'standalone.json'), 'utf8').replace(/^\uFEFF/, ''));

if (!config.embedding?.apiKey || !config.qdrant?.url || !config.qdrant?.apiKey) {
  console.log('缺 embedding 或 qdrant 配置（standalone.json）。');
  process.exit(1);
}

if (full) {
  const base = String(config.qdrant.url).replace(/\/$/, '');
  const headers = { 'api-key': String(config.qdrant.apiKey), 'content-type': 'application/json' };
  await fetch(`${base}/collections/${config.qdrant.collection}/index?wait=true`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ field_name: 'kind', field_schema: 'keyword' }),
  }).catch(() => undefined);
  await fetch(`${base}/collections/${config.qdrant.collection}/points/delete?wait=true`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ filter: { must: [{ key: 'kind', match: { value: 'doc' } }] } }),
  }).catch(() => undefined);
  rmSync(join(home, 'memory', '.doc-index.json'), { force: true });
}

const result = await indexDocuments(nodeFileSystem, home, config.embedding, config.qdrant);
console.log(`文档索引：推了 ${result.pushed} 块，总共 ${result.total} 块。`);
