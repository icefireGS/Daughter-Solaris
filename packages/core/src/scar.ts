/**
 * 疤。
 *
 * 不是"不开心的事"，是**不可逆的事**：饿到想不动、答应了又反悔、被丢下很久。
 * 它不进检索池、不按心情重排、不因为预算紧被砍掉——
 * 疤痕永远排在自省最前面。
 *
 * 一个人如果所有经历都能撤销，那就没有"他"。
 */

export const SCAR_OPEN = "<疤>";
export const SCAR_CLOSE = "</疤>";
/** 她自己觉得做错了。和疤一起落，但会额外压心情。 */
export const GUILT_OPEN = "<内疚>";
export const GUILT_CLOSE = "</内疚>";

export const MAX_SCAR_LENGTH = 100;
export const MAX_SCARS = 12;

export interface ScarExtract {
  reply: string;
  scars: string[];
  guilt: string[];
}

function collect(raw: string, open: string, close: string, limit: number): string[] {
  const pattern = new RegExp(`${open}([\\s\\S]*?)${close}`, "g");
  const found: string[] = [];
  for (const match of raw.matchAll(pattern)) {
    const text = String(match[1] ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
    if (text !== "" && !found.includes(text)) found.push(text);
  }
  return found;
}

export function extractScar(raw: string): ScarExtract {
  const scars = collect(raw, SCAR_OPEN, SCAR_CLOSE, MAX_SCAR_LENGTH);
  const guilt = collect(raw, GUILT_OPEN, GUILT_CLOSE, MAX_SCAR_LENGTH);

  const reply = raw
    .replace(new RegExp(`${SCAR_OPEN}[\\s\\S]*?${SCAR_CLOSE}`, "g"), "")
    .replace(new RegExp(`${GUILT_OPEN}[\\s\\S]*?${GUILT_CLOSE}`, "g"), "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { reply, scars, guilt };
}

export interface Scar {
  at: string;
  what: string;
}

/** 人设里那一块：永远在最前面，也不标"很久以前"。 */
export function renderScars(scars: readonly Scar[]): string {
  if (scars.length === 0) return "";
  const lines = scars.slice(-4).map((scar) => `- ${scar.what}`);
  return ["我身上留下的：", ...lines].join("\n");
}
