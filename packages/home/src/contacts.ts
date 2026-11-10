/**
 * 她认识的人。
 *
 * 唯一的硬边界：**她不知道存在的人，她不会想起。**
 * 所以这份表只回答"她认识谁"，不回答"她能找谁"——
 * 找不找、说什么，是她的事。
 *
 * 事实都可以记（他说过别发消息、上次问过没答），但不由我们用来降权。
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

export interface Contact {
  id: string;
  /** 她知道的叫法（备注优先）。 */
  name: string;
  /** 第一次出现在她生活里的时间。 */
  metAt: string;
  /** 说过话没有。 */
  talked: boolean;
  /** 要不要主动找他，是她的事；这里只记事实。 */
  facts?: string[];
}

const FILE = "contacts.json";

export async function readContacts(fs: FileSystemPort, homeDir: string): Promise<Contact[]> {
  const path = homePath(homeDir, FILE);
  if (!(await fs.exists(path))) return [];
  try {
    return JSON.parse(await fs.readFile(path)) as Contact[];
  } catch {
    return [];
  }
}

export async function writeContacts(
  fs: FileSystemPort,
  homeDir: string,
  list: Contact[],
): Promise<void> {
  await fs.writeFile(homePath(homeDir, FILE), `${JSON.stringify(list, null, 2)}\n`);
}

/** 好友列表对一遍：新出现的人就是"有人加了我"。 */
export async function syncFriends(
  fs: FileSystemPort,
  homeDir: string,
  friends: ReadonlyArray<{ userId: string; name: string }>,
  now: Date,
): Promise<Contact[]> {
  const list = await readContacts(fs, homeDir);
  const known = new Set(list.map((item) => item.id));
  const added: Contact[] = [];

  for (const friend of friends) {
    if (known.has(friend.userId)) continue;
    added.push({
      id: friend.userId,
      name: friend.name,
      metAt: now.toISOString(),
      talked: false,
    });
  }

  if (added.length > 0) await writeContacts(fs, homeDir, [...list, ...added]);

  // 名字变了跟上
  const renamed = list.map((item) => {
    const friend = friends.find((candidate) => candidate.userId === item.id);
    return friend === undefined || friend.name === item.name ? item : { ...item, name: friend.name };
  });
  if (renamed.some((item, index) => item !== list[index])) {
    await writeContacts(fs, homeDir, renamed);
  }

  return added;
}

/** 他跟她说过话：记下来。 */
export async function markTalked(
  fs: FileSystemPort,
  homeDir: string,
  id: string,
  name: string,
  now: Date,
): Promise<void> {
  const list = await readContacts(fs, homeDir);
  const found = list.find((item) => item.id === id);

  if (found === undefined) {
    await writeContacts(fs, homeDir, [
      ...list,
      { id, name, metAt: now.toISOString(), talked: true },
    ]);
    return;
  }

  if (found.talked) return;
  await writeContacts(
    fs,
    homeDir,
    list.map((item) => (item.id === id ? { ...item, talked: true } : item)),
  );
}

/** 往某个人的记录上加一条事实（不改变任何权重）。 */
export async function addContactFact(
  fs: FileSystemPort,
  homeDir: string,
  id: string,
  fact: string,
): Promise<void> {
  const list = await readContacts(fs, homeDir);
  await writeContacts(
    fs,
    homeDir,
    list.map((item) =>
      item.id === id
        ? { ...item, facts: [...(item.facts ?? []), fact].slice(-10) }
        : item,
    ),
  );
}
