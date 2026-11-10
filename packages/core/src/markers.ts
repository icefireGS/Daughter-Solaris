/**
 * 把她写给系统看的标记全部去掉。
 *
 * 这些标记是**给代码读的**，不该出现在她对人说的话里。
 * 以前只有各条路径自己 extract；第二遍思考又写了同样的标记就漏出去了。
 */

const PATTERNS: RegExp[] = [
  /<回忆>[\s\S]*?<\/回忆>/g,
  /<看>[\s\S]*?<\/看>/g,
  /<用>[\s\S]*?<\/用>/g,
  /<动手[^>]*>[\s\S]*?<\/动手>/g,
  /<想>[\s\S]*?<\/想>/g,
  /<记下>[\s\S]*?<\/记下>/g,
  /<心里>[\s\S]*?<\/心里>/g,
  /<读到>[\s\S]*?<\/读到>/g,
  /<名字>[\s\S]*?<\/名字>/g,
  /<不回复>/g,
];

/** 去掉所有标记，再收拾多余的空白。 */
export function stripMarkers(text: string): string {
  let out = text;
  for (const pattern of PATTERNS) out = out.replace(pattern, "");
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/** 她这句话里还剩标记吗（用来判断要不要再走一遍）。 */
export function hasMarkers(text: string): boolean {
  return PATTERNS.some((pattern) => pattern.test(text));
}

/** 她写 <交差>做了什么</交差> 表示这件事交出去了。 */
export const REPORT_OPEN = "<交差>";
export const REPORT_CLOSE = "</交差>";

export function extractReport(text: string): { reply: string; reported: string[] } {
  const reported: string[] = [];
  const reply = text.replace(/<交差>([\s\S]*?)<\/交差>/g, (_all, body: string) => {
    const item = String(body).trim();
    if (item !== "") reported.push(item);
    return "";
  });

  return { reply: reply.replace(/\n{3,}/g, "\n\n").trim(), reported };
}

/** 她选择不说的时候可以带一句理由：<不回复>怕添麻烦</不回复>。 */
export function extractSilence(text: string): { reply: string; silent: boolean; reason: string } {
  const matched = /<不回复>([\s\S]*?)<\/不回复>/.exec(text);
  const reason = matched === null ? "" : String(matched[1]).trim();

  const reply = text
    .replace(/<不回复>[\s\S]*?<\/不回复>/g, "")
    .replace(/<不回复>/g, "")
    .trim();

  return { reply, silent: matched !== null || reply === "", reason };
}

/** 她想主动找谁：<发给>张三</发给>。不写就默认发给爸。 */
export function extractRecipient(text: string): { reply: string; name: string | null } {
  const matched = /<发给>([\s\S]*?)<\/发给>/.exec(text);
  const name = matched === null ? null : String(matched[1]).trim();
  const reply = text.replace(/<发给>[\s\S]*?<\/发给>/g, "").trim();
  return { reply, name: name === "" ? null : name };
}

/**
 * 她怎么叫他：<叫他>老爸</叫他>。
 *
 * 跟 <名字> 分开：<名字> 是"他告诉我他叫什么"（事实），
 * <叫他> 是"我以后就这么叫他"（她的偏好）。
 */
export function extractCallName(text: string): { reply: string; call: string | null } {
  const matched = /<叫他>([\s\S]*?)<\/叫他>/.exec(text);
  const call = matched === null ? null : String(matched[1]).trim().slice(0, 16);
  const reply = text.replace(/<叫他>[\s\S]*?<\/叫他>/g, "").trim();
  return { reply, call: call === "" ? null : call };
}

/**
 * 她自己认定一条关系：<关系>爸</关系>。
 *
 * 判断"这是玩笑还是真话"是她的活，不是正则的活。
 * 她说记，才记。
 */
export function extractRelation(text: string): { reply: string; relations: string[] } {
  const relations: string[] = [];
  const reply = text.replace(/<关系>([\s\S]*?)<\/关系>/g, (_all, body: string) => {
    const item = String(body).trim().slice(0, 12);
    if (item !== "") relations.push(item);
    return "";
  });
  return { reply: reply.trim(), relations };
}
