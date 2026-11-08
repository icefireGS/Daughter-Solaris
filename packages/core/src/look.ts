/**
 * 她想"看一眼"什么东西。
 *
 *   <看>B站</看>
 *
 * 这不是命令，是她自己起的念头：她想知道那个地方现在有什么。
 * 我们负责把眼睛转过去，看到什么就是什么。
 */

export const LOOK_OPEN = "<看>";
export const LOOK_CLOSE = "</看>";

export interface LookExtract {
  reply: string;
  /** 归一到 `b站` 这种写法。不认识的地方原样返回。 */
  places: string[];
}

export function normalizePlace(raw: string): string {
  const text = raw.trim().toLowerCase();
  // 一条具体的视频：BV号原样留着
  if (/^bv[0-9a-z]+$/i.test(text)) return text.toUpperCase().replace(/^BV/i, "BV");
  if (text === "b站" || text === "bilibili" || text === "哔哩哔哩" || text === "b站热榜") {
    return "b站";
  }
  return text;
}

export function extractLook(raw: string): LookExtract {
  const pattern = new RegExp(`${LOOK_OPEN}([\\s\\S]*?)${LOOK_CLOSE}`, "g");
  const places: string[] = [];

  const reply = raw.replace(pattern, (_match, body: string) => {
    const place = normalizePlace(String(body).replace(/\s+/g, " ").slice(0, 20));
    if (place !== "" && !places.includes(place)) places.push(place);
    return "";
  });

  return {
    reply: reply.replace(/\n{3,}/g, "\n\n").trim(),
    places: places.slice(0, 2),
  };
}
