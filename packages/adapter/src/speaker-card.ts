/**
 * 从当前轮的进消息文本里识别“此刻在说话的人”，并拼出极短的实时档案卡。
 *
 * 为什么要放在 prestep 的动态尾注（solaris-state）而不是改 System Prompt：
 * 1. DSH 在会话创建/压缩后固定 system/message，在 prestep 里改静态 personaCache 不会重写本轮系统提示词；
 * 2. 放进消息末尾每轮 100% 即时生效，且完全不击穿 System Prompt 的 Prompt Cache。
 */

export interface InboundSpeaker {
  platform: "qq" | "wechat";
  id?: string;
  label: string;
  others?: string[];
}

export interface SpeakerEntityLike {
  id: string;
  names: string[];
  preferred?: string;
  gender?: "male" | "female" | "unknown";
  lastSeen?: string;
  identity?: {
    qq?: string;
    saidNames?: string[];
  };
  accounts?: Array<{
    platform: string;
    id: string;
    nickname?: string;
  }>;
  relations?: Array<{
    rel: string;
    to: string;
  }>;
}

/**
 * 从最新一条进消息里识别非父亲说话人（QQ 私聊 / 微信私聊 / QQ 群聊 / 微信群聊）。
 * 爸自己说话或内部系统提醒返回 null（系统提示词里已有爸的档案）。
 */
export function parseInboundSpeaker(text: string): InboundSpeaker | null {
  if (!text || text.trim() === "") return null;

  // 1. QQ 私聊：（QQ 上示例联系人F（QQ 700001）说：早）
  const qqPriv = text.match(/（QQ 上([^（\n]+)（QQ (\d+)）说：/);
  if (qqPriv !== null) {
    const label = String(qqPriv[1] ?? "").trim();
    const qq = String(qqPriv[2] ?? "").trim();
    if (label !== "" && label !== "爸" && qq !== "") {
      return { platform: "qq", id: qq, label };
    }
    return null;
  }

  // 2. 微信私聊：（微信上小红（wxid_xxx）说：...）
  const wxPriv = text.match(/（微信上([^（\n]+)（([^）\n]+)）说：/);
  if (wxPriv !== null) {
    const label = String(wxPriv[1] ?? "").trim();
    const wxid = String(wxPriv[2] ?? "").trim();
    if (label !== "" && label !== "爸" && wxid !== "") {
      return { platform: "wechat", id: wxid, label };
    }
    return null;
  }

  // 3. QQ / 微信群聊：包含「刚才这些话：」
  if (text.includes("刚才这些话")) {
    const isWechatGroup = text.includes("微信群里");
    if (!isWechatGroup) {
      const called: Array<{ label: string; qq: string }> = [];
      for (const m of text.matchAll(/^\d+\.\s*【叫我】([^（\n]+)（QQ (\d+)）：/gm)) {
        const label = String(m[1] ?? "").trim();
        const qq = String(m[2] ?? "").trim();
        if (label !== "" && qq !== "" && label !== "爸") called.push({ label, qq });
      }
      const counts = new Map<string, { label: string; qq: string; n: number }>();
      const others: string[] = [];
      for (const m of text.matchAll(/^\d+\.\s*(?:【叫我】)?([^（\n]+)（QQ (\d+)）：/gm)) {
        const label = String(m[1] ?? "").trim();
        const qq = String(m[2] ?? "").trim();
        if (label === "" || qq === "" || label === "爸") continue;
        if (!others.includes(label)) others.push(label);
        const cur = counts.get(qq);
        counts.set(qq, { label, qq, n: (cur?.n ?? 0) + 1 });
      }
      const picked =
        called[called.length - 1] ??
        [...counts.values()].sort((a, b) => b.n - a.n)[0];
      if (picked !== undefined) {
        const rest = others.filter((name) => name !== picked.label);
        return {
          platform: "qq",
          id: picked.qq,
          label: picked.label,
          ...(rest.length === 0 ? {} : { others: rest }),
        };
      }
      return null;
    }

    // 微信群：行格式常见为 `1. 名字（wxid_xxx）：内容` 或 `1. 名字：内容`
    const counts = new Map<string, { label: string; id?: string; n: number }>();
    const others: string[] = [];
    for (const m of text.matchAll(/^\d+\.\s*(?:【叫我】)?([^：\n]+)：/gm)) {
      const raw = String(m[1] ?? "").trim();
      if (raw === "" || raw === "爸") continue;
      const withId = raw.match(/^([^（]+)（([^）]+)）$/);
      const label = (withId ? withId[1] : raw)?.trim() ?? "";
      const id = withId?.[2]?.trim();
      if (label === "" || label === "爸") continue;
      if (!others.includes(label)) others.push(label);
      const key = id || label;
      const cur = counts.get(key);
      counts.set(key, { label, ...(id ? { id } : {}), n: (cur?.n ?? 0) + 1 });
    }
    const picked = [...counts.values()].sort((a, b) => b.n - a.n)[0];
    if (picked !== undefined) {
      const rest = others.filter((name) => name !== picked.label);
      return {
        platform: "wechat",
        ...(picked.id ? { id: picked.id } : {}),
        label: picked.label,
        ...(rest.length === 0 ? {} : { others: rest }),
      };
    }
  }

  return null;
}

/** 按平台账号 ID 优先、其次姓名/偏好名，从实体档案中匹配说话人。 */
export function matchSpeakerEntity<T extends SpeakerEntityLike>(
  entities: readonly T[],
  speaker: InboundSpeaker,
): T | undefined {
  if (speaker.id !== undefined && speaker.id !== "") {
    if (speaker.platform === "qq") {
      const byQq = entities.find(
        (e) =>
          String(e.identity?.qq ?? "") === speaker.id ||
          (e.accounts ?? []).some((a) => a.platform === "qq" && a.id === speaker.id),
      );
      if (byQq !== undefined) return byQq;
    } else {
      const byWx = entities.find((e) =>
        (e.accounts ?? []).some((a) => a.platform === "wechat" && a.id === speaker.id),
      );
      if (byWx !== undefined) return byWx;
    }
  }
  const label = speaker.label.trim();
  if (label === "") return undefined;
  return entities.find(
    (e) =>
      e.preferred === label ||
      e.names.includes(label) ||
      (e.accounts ?? []).some((a) => (a.nickname ?? "").trim() === label),
  );
}

/**
 * 拼出追加到每轮 solaris-state 末尾的人物档案卡（仅事实与已记录档案，绝不代写心理活动）。
 */
export function formatSpeakerCard(params: {
  speaker: InboundSpeaker;
  entity?: SpeakerEntityLike;
  warmthText?: string;
  impressions?: readonly string[];
}): string {
  const { speaker, entity, warmthText, impressions } = params;
  const preferred = entity?.preferred?.trim() || "";
  const displayName = preferred !== "" ? preferred : speaker.label;
  const idTag =
    speaker.id !== undefined && speaker.id !== ""
      ? speaker.platform === "qq"
        ? `（QQ ${speaker.id}）`
        : `（${speaker.id}）`
      : "";

  const lines: string[] = ["【此刻在说话的人】"];
  if (preferred !== "") {
    lines.push(`我习惯叫他：${preferred}${idTag}。`);
  } else {
    lines.push(`说话的人：${displayName}${idTag}（还没定偏好称呼）。`);
  }

  const facts: string[] = [];
  if (entity?.gender === "male") facts.push("性别：男");
  else if (entity?.gender === "female") facts.push("性别：女");
  const knownNames = (entity?.names ?? []).filter(
    (name) => name !== preferred && name !== "" && !/^\d+$/.test(name),
  );
  if (knownNames.length > 0) facts.push("也被叫做：" + knownNames.slice(0, 5).join("、"));
  const said = (entity?.identity?.saidNames ?? []).filter((s) => s.trim() !== "");
  if (said.length > 0) facts.push("自己说过叫：" + said.slice(0, 4).join("、"));
  const toSelf = (entity?.relations ?? [])
    .filter((rel) => rel.to === "entity:self")
    .map((rel) => rel.rel.replace(/于$/, ""));
  if (toSelf.length > 0) facts.push("跟我：" + toSelf.join("、"));
  if (warmthText !== undefined && warmthText.trim() !== "") {
    facts.push(`我们之间：${warmthText.trim()}`);
  }
  if (facts.length > 0) {
    lines.push(facts.join("；") + "。");
  }

  const cleanImpressions = (impressions ?? []).map((s) => s.trim()).filter((s) => s !== "").slice(0, 2);
  if (cleanImpressions.length > 0) {
    lines.push("印象：" + cleanImpressions.join("；"));
  }

  if (speaker.others !== undefined && speaker.others.length > 0) {
    lines.push("此刻群里还有：" + speaker.others.slice(0, 8).join("、") + "。");
  }

  return lines.join("\n");
}
