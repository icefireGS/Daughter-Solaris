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
import { readEntities, type Entity } from "./entities.js";
import { homePath } from "./layout.js";

const slug = (text: string): string =>
  `n:${text.trim().toLowerCase().replace(/\s+/g, "-").slice(0, 40)}`;

/** 一个人摊成一组三元组。 */
export function entityTriples(entity: Entity): Array<{ rel: string; to: string }> {
  if (entity.kind !== "person") return [];

  const triples: Array<{ rel: string; to: string }> = [];

  // 人节点本身就是她对他的称呼，不另建自环
  if (entity.identity?.qq !== undefined) triples.push({ rel: "QQ号", to: entity.identity.qq });
  if (entity.identity?.nickname !== undefined) triples.push({ rel: "QQ昵称", to: entity.identity.nickname });
  if (entity.identity?.remark !== undefined) triples.push({ rel: "备注", to: entity.identity.remark });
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
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const edges = graph.edges.map((edge) => ({ ...edge }));

  const touch = (name: string, type: GraphNode["type"]): string => {
    const id = slug(name);
    const existing = nodes.get(id);
    if (existing === undefined) {
      nodes.set(id, { id, type, name: name.trim(), first_seen: when, last_seen: when });
    } else if (existing.last_seen === undefined || when > existing.last_seen) {
      nodes.set(id, { ...existing, last_seen: when });
    }
    return id;
  };

  for (const entity of entities) {
    const personName = entity.preferred;
    if (personName.trim() === "") continue;

    const fromId = touch(personName, "person");

    for (const triple of entityTriples(entity)) {
      if (triple.to.trim() === "") continue;
      if (triple.to.trim() === personName) continue;
      const toId = touch(triple.to, triple.rel === "她叫他" || triple.rel === "QQ昵称" || triple.rel === "备注" || triple.rel === "他自称" ? "person" : "topic");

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
        provenance: triple.rel === '他自称' ? 'claim' : 'observed',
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
