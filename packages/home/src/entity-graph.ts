/**
 * 实体 → 图。
 *
 * 人身上挂的东西（qq、昵称、她怎么叫、关系）不该只躺在 JSON 里。
 * 图里能查"谁是谁的谁"，记忆检索也能顺着走。
 *
 * 单向同步：entities.json 是源，nodes/edges 是视图。改实体，图跟着变。
 */
import type { FileSystemPort } from "@daughter/state";
import type { Graph, GraphNode } from "./graph.js";
import { fromJsonl, toJsonl } from "./graph.js";
import { readEntities, writeEntities, type Entity } from "./entities.js";
import { homePath } from "./layout.js";

const slug = (text: string): string =>
  `n:${text.trim().toLowerCase().replace(/\s+/g, "-").slice(0, 40)}`;

/** 一个人摊成一组三元组。 */
export function entityTriples(entity: Entity): Array<{ rel: string; to: string }> {
  if (entity.kind !== "person") return [];

  const triples: Array<{ rel: string; to: string }> = [];

  // 身份属性（QQ号/昵称/备注）只留在 entities.json——
  // 放进图只会多出一堆和谁都没关系的节点。
  for (const call of entity.identity?.saidNames ?? []) triples.push({ rel: "他自称", to: call });
  for (const relation of entity.relations ?? []) triples.push({ rel: relation.rel, to: relation.to });

  return triples;
}

/** 并进图：人节点 + 属性节点 + 边（不写盘）。 */
export function mergeEntitiesIntoGraph(
  graph: Graph,
  entities: ReadonlyArray<Entity>,
  when: string,
): Graph {
  const list = entities;
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const edges = graph.edges.map((edge) => ({ ...edge }));

  const touch = (name: string, type: GraphNode["type"]): string => {
    const id =
      type === "person" && name === "我"
        ? "n:person:self"
        : type === "person"
          ? `n:person:${name.trim()}`
          : slug(name);
    const existing = nodes.get(id);
    if (existing === undefined) {
      nodes.set(id, { id, type, name: name.trim(), first_seen: when, last_seen: when });
    } else if (existing.last_seen === undefined || when > existing.last_seen) {
      nodes.set(id, { ...existing, last_seen: when });
    }
    return id;
  };

  for (const entity of entities) {
    const personName = entity.id === "entity:self" ? "我" : entity.preferred;
    if (personName.trim() === "") continue;

    const fromId = touch(personName, "person");

    for (const triple of entityTriples(entity)) {
      const target = list.find((item) => item.id === triple.to);
      if (target !== undefined) {
        triple.to = target.id === "entity:self" ? "我" : target.preferred;
      }
      if (triple.to.trim() === "") continue;
      if (triple.to.trim() === personName) continue;
      const toId = touch(
        triple.to,
        triple.rel === "他自称" || triple.rel.startsWith("是") ? "person" : "topic",
      );

      const exists = edges.some(
        (edge) => edge.from === fromId && edge.rel === triple.rel && edge.to === toId,
      );
      if (exists) continue;

      edges.push({
        from: fromId,
        rel: triple.rel,
        to: toId,
        when,
        source: 'entity',
        provenance: triple.rel === "他自称" ? "claim" : "hers",
        valid_to: null,
      });
    }
  }

  return { nodes: [...nodes.values()], edges };
}

/** 同步到磁盘：读现有图 → 并入实体 → 写回。返回三元组条数。 */
export async function syncEntitiesToGraph(fs: FileSystemPort, homeDir: string): Promise<number> {
  const entities = await readEntities(fs, homeDir);
  if (entities.length === 0) return 0;

  const nodesPath = homePath(homeDir, "memory/graph/nodes.jsonl");
  const edgesPath = homePath(homeDir, "memory/graph/edges.jsonl");

  const nodesText = (await fs.exists(nodesPath)) ? await fs.readFile(nodesPath) : "";
  const edgesText = (await fs.exists(edgesPath)) ? await fs.readFile(edgesPath) : "";
  const graph = fromJsonl(nodesText, edgesText);

  const merged = mergeEntitiesIntoGraph(graph, entities, new Date().toISOString());
  const jsonl = toJsonl(merged);

  await fs.writeFile(nodesPath, jsonl.nodes);
  await fs.writeFile(edgesPath, jsonl.edges);

  return entities.reduce((sum, entity) => sum + entityTriples(entity).length, 0);
}

/** 从实体上删掉关系，并把图里对应的边标成失效（不是从文件里抹掉）。 */
export async function removeEntityRelation(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  relation: { rel?: string; to?: string } = {},
): Promise<{ removed: number; invalidated: number }> {
  const entities = await readEntities(fs, homeDir);
  const entity = entities.find((item) => item.id === entityId);
  if (entity === undefined) return { removed: 0, invalidated: 0 };

  const before = entity.relations ?? [];
  const matches = (item: { rel: string; to: string }): boolean =>
    (relation.rel === undefined || item.rel === relation.rel) &&
    (relation.to === undefined || item.to === relation.to);
  const removed = before.filter(matches);
  if (removed.length === 0) return { removed: 0, invalidated: 0 };

  const kept = before.filter((item) => !matches(item));
  await writeEntities(
    fs,
    homeDir,
    entities.map((item) => (item.id === entityId ? { ...item, relations: kept } : item)),
  );

  const edgesPath = homePath(homeDir, "memory/graph/edges.jsonl");
  const nodesPath = homePath(homeDir, "memory/graph/nodes.jsonl");
  if (!(await fs.exists(edgesPath))) return { removed: removed.length, invalidated: 0 };

  const edgesText = await fs.readFile(edgesPath);
  const nodesText = (await fs.exists(nodesPath)) ? await fs.readFile(nodesPath) : "";
  const graph = fromJsonl(nodesText, edgesText);
  const when = new Date().toISOString();
  const fromIds = new Set<string>([
    entity.id === "entity:self" ? "n:person:self" : `n:person:${entity.preferred}`,
    ...entity.names.map((name) => `n:person:${name}`),
  ]);
  const targetIds = new Set<string>();
  for (const item of removed) {
    if (item.to === "entity:self") {
      targetIds.add("n:person:self");
      continue;
    }
    const target = entities.find((candidate) => candidate.id === item.to);
    if (target === undefined) continue;
    targetIds.add(`n:person:${target.preferred}`);
    for (const name of target.names) targetIds.add(`n:person:${name}`);
  }

  let invalidated = 0;
  const edges = graph.edges.map((edge) => {
    if (edge.valid_to !== null && edge.valid_to !== undefined) return edge;
    if (!fromIds.has(edge.from) || !targetIds.has(edge.to)) return edge;
    if (!removed.some((item) => item.rel === edge.rel)) return edge;
    invalidated += 1;
    return { ...edge, valid_to: when };
  });
  if (invalidated > 0) {
    await fs.writeFile(edgesPath, toJsonl({ ...graph, edges }).edges);
  }
  return { removed: removed.length, invalidated };
}
