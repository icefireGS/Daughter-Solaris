import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  dateZoned,
  formatEventId,
  isoZoned,
  zonedParts,
  type State,
} from "@daughter/contracts";
import { EventLog, StateStore, atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_DIRECTORIES, HOME_EMPTY_FILES, HOME_PATHS, homePath } from "./layout.js";
import { STYLE_MD } from "./style-template.js";
import {
  CHARACTER_MD,
  CORE_MD,
  PRINCIPLES_MD,
  STRANGER_MD,
  backupSettingsJson,
  solarisToml,
} from "./templates.js";

/**
 * 出生：把她的家第一次写到磁盘上。
 *
 * 三条规矩：
 * 1. **幂等**：重复跑不覆盖任何东西，也不写第二条 `birth`。
 * 2. **历史优先**：已经出生过就不再生一次；`state.derived_from` 指回那条 birth。
 * 3. **force 只重写"出生文件"**（核 / 角色卡 / 陌生人默认态 / 配置）。
 *    它**永远不动** `principles.md`、`state.json`、`events.ndjson`——
 *    那三样是她自己长出来的，不是模板。
 */

export class HomeInitError extends Error {
  override readonly name = "HomeInitError";
}

export interface InitHomeOptions {
  dir: string;
  timezone?: string;
  /** 注入时间，测试用。 */
  now?: Date;
  coreVersion?: string;
  ageYears?: number;
  /**
   * 重写出生文件。**不会**回滚她的历史与原则。
   * 用之前先想清楚：核改变，她就不再是原来那个她。
   */
  force?: boolean;
  /** 备份目录。不传就留空——刻意不替人决定写哪块盘。 */
  backupDir?: string;
}

export interface InitReport {
  dir: string;
  created: string[];
  skipped: string[];
  rewritten: string[];
  /** 若本次或此前已有出生事件，给出它的 id。 */
  birthEventId: string | null;
  stateCreated: boolean;
}

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export async function initHome(
  fs: FileSystemPort,
  options: InitHomeOptions,
): Promise<InitReport> {
  const dir = normalizeDir(options.dir);
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();
  const coreVersion = options.coreVersion ?? "v0.1";
  const ageYears = options.ageYears ?? 5;
  const force = options.force === true;

  const report: InitReport = {
    dir,
    created: [],
    skipped: [],
    rewritten: [],
    birthEventId: null,
    stateCreated: false,
  };

  // 1. 目录树
  for (const relative of HOME_DIRECTORIES) {
    await fs.mkdirp(homePath(dir, relative));
  }

  const ts = isoZoned(now, timezone);
  const day = dateZoned(now, timezone);

  // 2. 出生事件：只在日志为空时写，永远只有一条
  const eventsPath = homePath(dir, HOME_PATHS.events);
  const log = await EventLog.open(fs, eventsPath);
  if (log.snapshot.count === 0) {
    const id = formatEventId(zonedParts(now, timezone), 0);
    await log.append({
      v: 1,
      id,
      ts,
      type: "birth",
      source: "system",
      data: { core_version: coreVersion, age_years: ageYears, timezone },
    });
    report.birthEventId = id;
    report.created.push(HOME_PATHS.events);
  } else {
    const first = (await log.readAll())[0];
    if (first === undefined || first.type !== "birth") {
      throw new HomeInitError(
        `${eventsPath} 里已有事件，但第一条不是 birth：` +
          "这不是她的家，或者历史被改过。别在这个目录上跑 init。",
      );
    }
    report.birthEventId = first.id;
    report.skipped.push(HOME_PATHS.events);
  }

  // 3. 有界状态：不存在才建
  const statePath = homePath(dir, HOME_PATHS.state);
  const store = new StateStore(fs, statePath, STATE_REGISTRY);
  if (await store.exists()) {
    report.skipped.push(HOME_PATHS.state);
  } else {
    const watchUntil = dateZoned(new Date(now.getTime() + 7 * 24 * 3600 * 1000), timezone);

    const state: State = {
      v: 1,
      age: { years: ageYears, stage: "模仿期", phase: "", since: day },
      mood: { valence: 0, energy: 0.5, labels: [], since: ts },
      doing: { current: "刚到这里，还在看", since: ts },
      dispositions: {},
      needs: [],
      relations_summary: { father: { warmth: 0.7, last: day } },
      runtime: {
        last_slept: null,
        last_wake: ts,
        last_tick: ts,
        last_turn_id: null,
        budget: { day, tokens: 0, calls: 0 },
      },
      // 出生时父亲给的第一档：只动她自己的房间。观察期七天。
      // 注意这和年龄无关——她五岁也好、五十岁也好，门锁写的是"证明过边界"。
      capability: {
        tier: "home",
        since: day,
        evidence: [report.birthEventId ?? `birth:${day}`],
        watch_until: watchUntil,
        granted_by: "father",
        violations: 0,
      },
      ...(report.birthEventId === null ? {} : { derived_from: report.birthEventId }),
    };
    await store.save(state);
    report.stateCreated = true;
    report.created.push(HOME_PATHS.state);
  }

  // 4. 出生文件：force 时会重写
  const birthDocuments: Array<{ relative: string; content: string }> = [
    { relative: HOME_PATHS.core, content: CORE_MD },
    { relative: HOME_PATHS.character, content: CHARACTER_MD },
    { relative: HOME_PATHS.stranger, content: STRANGER_MD },
    { relative: HOME_PATHS.config, content: solarisToml() },
  ];

  for (const document of birthDocuments) {
    const path = homePath(dir, document.relative);
    if (await fs.exists(path)) {
      if (!force) {
        report.skipped.push(document.relative);
        continue;
      }
      await atomicWriteText(fs, path, document.content);
      report.rewritten.push(document.relative);
      continue;
    }
    await atomicWriteText(fs, path, document.content);
    report.created.push(document.relative);
  }

  // 5. 只写一次的东西：原则与账本
  //    即使 force 也不碰——那三样是她自己长出来的，不是模板。
  const onceOnly: Array<{ relative: string; content: string }> = [
    { relative: HOME_PATHS.principles, content: PRINCIPLES_MD },
    { relative: HOME_PATHS.style, content: STYLE_MD },
    { relative: HOME_PATHS.backupSettings, content: backupSettingsJson(options.backupDir ?? "") },
    {
      relative: HOME_PATHS.bindings,
      content: `${JSON.stringify(
        { v: 1, father: { local: true, qq: [] }, acquaintances: {} },
        null,
        2,
      )}\n`,
    },
    ...HOME_EMPTY_FILES.map((relative) => ({ relative, content: "" })),
  ];

  for (const document of onceOnly) {
    const path = homePath(dir, document.relative);
    if (await fs.exists(path)) {
      report.skipped.push(document.relative);
      continue;
    }
    await atomicWriteText(fs, path, document.content);
    report.created.push(document.relative);
  }

  return report;
}

function normalizeDir(dir: string): string {
  const trimmed = dir.trim().replace(/[\\/]+$/, "");
  if (trimmed === "") throw new HomeInitError("家目录不能是空字符串");
  return trimmed;
}
