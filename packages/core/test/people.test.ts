import { describe, expect, it } from "vitest";
import {
  EMPTY_PEOPLE,
  describePerson,
  normalizePeople,
  personKey,
  recordEncounter,
  relationFor,
} from "@daughter/core";

const AT = "2026-11-06T22:49:00+08:00";

function meetOnce(people = EMPTY_PEOPLE, id = "700012", at = AT) {
  return recordEncounter(people, {
    channel: "qq",
    externalId: id,
    nickname: "阿哲",
    where: "group:700031",
    at,
  });
}

describe("她见过的人", () => {
  it("第一次见还是陌生人", () => {
    const people = meetOnce();
    expect(relationFor(people, "qq", "700012")).toBe("stranger");
    expect(people.people["qq:700012"]?.times).toBe(1);
  });

  it("见够三次才算认识", () => {
    let people = meetOnce();
    people = meetOnce(people);
    expect(relationFor(people, "qq", "700012")).toBe("stranger");

    people = meetOnce(people);
    expect(relationFor(people, "qq", "700012")).toBe("acquaintance");
  });

  it("记着第一次和最后一次", () => {
    let people = meetOnce();
    people = meetOnce(people, "700012", "2026-11-08T09:00:00+08:00");

    const record = people.people["qq:700012"];
    expect(record?.firstMet).toBe(AT);
    expect(record?.lastSeen).toBe("2026-11-08T09:00:00+08:00");
    expect(record?.where).toBe("group:700031");
  });

  it("换昵称不丢历史", () => {
    let people = meetOnce();
    people = recordEncounter(people, {
      channel: "qq",
      externalId: "700012",
      nickname: "改名了",
      where: "group:700031",
      at: "2026-11-09T10:00:00+08:00",
    });

    const record = people.people["qq:700012"];
    expect(record?.nickname).toBe("改名了");
    expect(record?.times).toBe(2);
    expect(record?.firstMet).toBe(AT);
  });

  it("不同通道的人不会混", () => {
    const people = meetOnce();
    expect(relationFor(people, "qq", "999")).toBe("stranger");
    expect(personKey("qq", " 700012 ")).toBe("qq:700012");
  });

  it("熟人那句话带着次数", () => {
    let people = meetOnce();
    people = meetOnce(people);
    people = meetOnce(people);
    expect(describePerson(people.people["qq:700012"])).toContain("见过 3 次");
  });

  it("见过一次的人也有话说", () => {
    const people = meetOnce();
    expect(describePerson(people.people["qq:700012"])).toContain("见过一次");
  });

  it("没记录就没有那句话", () => {
    expect(describePerson(undefined)).toBeNull();
  });
});

describe("坏数据不能让她认错人", () => {
  it("整个文件坏了 = 谁都不认识", () => {
    expect(normalizePeople(null)).toEqual(EMPTY_PEOPLE);
    expect(normalizePeople("乱码")).toEqual(EMPTY_PEOPLE);
  });

  it("单条坏了就丢掉那一条", () => {
    const people = normalizePeople({
      people: {
        "qq:1": { times: 0 },
        "qq:2": { times: 2, nickname: "好人" },
      },
    });
    expect(people.people["qq:1"]).toBeUndefined();
    expect(people.people["qq:2"]?.times).toBe(2);
  });
});
