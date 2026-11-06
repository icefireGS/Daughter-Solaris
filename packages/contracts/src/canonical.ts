/**
 * 规范化 JSON（RFC 8785 的子集）：对象键按字典序排列，无多余空白。
 *
 * 为什么必须规范化：哈希建立在文本上。同一份内容如果键顺序不同，
 * 直接 `JSON.stringify` 会得到不同字符串，链就会假性断裂。
 *
 * 支持 JSON 能表达的所有值；`undefined` 的键按 `JSON.stringify` 的语义丢弃。
 */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** 把任意 JSON 可表达的值转成规范化文本。 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(toCanonical(value));
}

function toCanonical(value: unknown): JsonValue {
  if (value === null) return null;

  switch (typeof value) {
    case "string":
    case "boolean":
      return value;

    case "number":
      if (!Number.isFinite(value)) {
        throw new TypeError("canonicalJson() 不支持 Infinity / NaN：它们不是 JSON 值");
      }
      return value;

    case "object": {
      if (Array.isArray(value)) return value.map((item) => toCanonical(item));

      const source = value as Record<string, unknown>;
      const ordered: Record<string, JsonValue> = {};
      for (const key of Object.keys(source).sort()) {
        const item = source[key];
        if (item === undefined) continue;
        ordered[key] = toCanonical(item);
      }
      return ordered;
    }

    default:
      throw new TypeError(`canonicalJson() 不支持的类型：${typeof value}`);
  }
}
