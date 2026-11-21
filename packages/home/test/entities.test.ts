import { describe, expect, it } from "vitest";
import {
  addEntityAccount,
  ensureAccount,
  findByAccount,
  mergeEntities,
  migrateEntityAccounts,
  readEntities,
} from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";

async function withLegacy(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await fs.mkdirp(`${DIR}/memory`);
  await fs.writeFile(
    `${DIR}/entities.json`,
    JSON.stringify([
      {
        id: "entity:person:700003",
        kind: "person",
        identity: { qq: "700003", nickname: "示例联系人A", saidNames: ["老爸"] },
        names: ["爸"],
        preferred: "爸",
        since: "2026-11-10T00:00:00.000Z",
      },
    ]),
  );
  return fs;
}

describe("人物实体多平台账号", () => {
  it("旧 identity.qq 读出来会变成 accounts，同时保留 identity 兼容视图", async () => {
    const fs = await withLegacy();
    const [father] = await readEntities(fs, DIR);
    expect(father?.accounts).toEqual([
      { platform: "qq", id: "700003", nickname: "示例联系人A" },
    ]);
    expect(father?.identity?.qq).toBe("700003");
    expect(father?.names).toContain("700003");
  });

  it("迁移会落盘成 accounts[]", async () => {
    const fs = await withLegacy();
    await migrateEntityAccounts(fs, DIR);
    const raw = JSON.parse(await fs.readFile(`${DIR}/entities.json`));
    expect(raw[0].accounts[0]).toEqual({
      platform: "qq",
      id: "700003",
      nickname: "示例联系人A",
    });
  });

  it("一个实体可以挂微信和 QQ 两个账号", async () => {
    const fs = await withLegacy();
    await migrateEntityAccounts(fs, DIR);
    const merged = await addEntityAccount(fs, DIR, "entity:person:700003", {
      platform: "wechat",
      id: "wxid_abc",
      nickname: "老灵魂",
    });
    expect(merged?.accounts?.map((account) => account.platform).sort()).toEqual(["qq", "wechat"]);
    expect(findByAccount(await readEntities(fs, DIR), "wechat", "wxid_abc")?.id).toBe(
      "entity:person:700003",
    );
  });

  it("只有微信的人会建一个新实体", async () => {
    const fs = await withLegacy();
    const created = await ensureAccount(
      fs,
      DIR,
      { platform: "wechat", id: "wxid_new", nickname: "新朋友" },
      new Date("2026-11-18T00:00:00Z"),
    );
    expect(created.id).toMatch(/^entity:person:wx_wxid_new$/);
    expect(created.accounts?.[0]).toMatchObject({ platform: "wechat", id: "wxid_new" });
  });

  it("能把微信新档案合并回已有的人，并删掉重复实体", async () => {
    const fs = await withLegacy();
    await migrateEntityAccounts(fs, DIR);
    const aunt = await ensureAccount(
      fs,
      DIR,
      { platform: "qq", id: "700019", nickname: "示例昵称" },
      new Date("2026-11-18T00:00:00Z"),
    );
    const duplicate = await ensureAccount(
      fs,
      DIR,
      { platform: "wechat", id: "甜甜", nickname: "甜甜" },
      new Date("2026-11-21T00:00:00Z"),
    );
    const merged = await mergeEntities(fs, DIR, duplicate.id, aunt.id);
    expect(merged?.id).toBe(aunt.id);
    expect(merged?.accounts?.map((account) => `${account.platform}:${account.id}`).sort()).toEqual([
      "qq:700019",
      "wechat:甜甜",
    ]);
    const list = await readEntities(fs, DIR);
    expect(list.some((entity) => entity.id === duplicate.id)).toBe(false);
    expect(list.find((entity) => entity.id === aunt.id)?.names).toContain("甜甜");
  });
});
