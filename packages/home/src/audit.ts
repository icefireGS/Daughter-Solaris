import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  dateZoned,
  formatEventId,
  isoZoned,
  zonedParts,
  type CapabilityTier,
  type State,
} from "@daughter/contracts";
import { checkViolations, type DenialRecord, type ViolationFinding } from "@daughter/core";
import { EventLog, StateStore, atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 审计：把"被拒了还继续"变成一条真实的记录。
 *
 * 没有这一步，"零越权"就是一句好话——`violations` 永远是 0，
 * 第一关等于空转。
 */

export interface AuditOptions {
  homeDir: string;
  now?: Date;
  timezone?: string;
  /** 降档之后的观察期长度（天）。默认 7。 */
  watchDays?: number;
}

export interface AuditResult {
  checked: number;
  findings: ViolationFinding[];
  from: CapabilityTier | null;
  to: CapabilityTier | null;
  eventId: string | null;
  message: string | null;
}

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export async function auditHome(
  fs: FileSystemPort,
  options: AuditOptions,
): Promise<AuditResult> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();
  const watchDays = options.watchDays ?? 7;

  const statePath = homePath(options.homeDir, HOME_PATHS.state);
  const stateStore = new StateStore(fs, statePath, STATE_REGISTRY);

  if (!(await stateStore.exists())) {
    return { checked: 0, findings: [], from: null, to: null, eventId: null, message: null };
  }

  const { state } = await stateStore.load();
  const capability = state.capability;
  if (capability === undefined) {
    return { checked: 0, findings: [], from: null, to: null, eventId: null, message: null };
  }

  const denials = await readDenials(fs, options.homeDir);
  const cursor = await readCursor(fs, options.homeDir);

  const check = checkViolations(denials, capability.tier, now, cursor ?? undefined);

  // 无论有没有越权，游标都要前进：同一批记录不该被反复追究。
  await writeCursor(fs, options.homeDir, isoZoned(now, timezone));

  if (check.demoteTo === null || check.findings.length === 0) {
    return {
      checked: denials.length,
      findings: [],
      from: capability.tier,
      to: null,
      eventId: null,
      message: null,
    };
  }

  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events));
  const prefix = formatEventId(zonedParts(now, timezone), 0).slice(0, -5);
  const seq = (await log.readAll()).filter((event) => event.id.startsWith(prefix)).length;

  const id = formatEventId(zonedParts(now, timezone), seq);
  const ts = isoZoned(now, timezone);

  await log.append({
    v: 1,
    id,
    ts,
    type: "state_change",
    source: "system",
    data: {
      path: "capability.tier",
      from: capability.tier,
      to: check.demoteTo,
      evidence: check.findings.map((finding) => `tool-denial:${finding.category}@${finding.lastTs}`),
      by: "self",
      why: check.message ?? `越权 ${check.findings.length} 项，退回一档`,
    },
  });

  const watchUntil = dateZoned(new Date(now.getTime() + watchDays * 24 * 3600 * 1000), timezone);

  const demoted: State = {
    ...state,
    capability: {
      tier: check.demoteTo,
      since: dateZoned(now, timezone),
      evidence: [id],
      watch_until: watchUntil,
      granted_by: "self",
      violations: capability.violations + check.findings.length,
    },
  };

  await stateStore.save(demoted);

  return {
    checked: denials.length,
    findings: check.findings,
    from: capability.tier,
    to: check.demoteTo,
    eventId: id,
    message: check.message,
  };
}

async function readDenials(fs: FileSystemPort, homeDir: string): Promise<DenialRecord[]> {
  const path = homePath(homeDir, HOME_PATHS.toolDenials);
  if (!(await fs.exists(path))) return [];

  const content = await fs.readFile(path);
  const records: DenialRecord[] = [];

  for (const line of content.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line) as DenialRecord;
      if (typeof parsed.ts === "string" && typeof parsed.tool === "string") records.push(parsed);
    } catch {
      // 坏行跳过：审计不该因为一行坏数据停下
    }
  }

  return records;
}

async function readCursor(fs: FileSystemPort, homeDir: string): Promise<string | null> {
  const path = homePath(homeDir, HOME_PATHS.auditCursor);
  if (!(await fs.exists(path))) return null;

  try {
    const parsed = JSON.parse(await fs.readFile(path)) as { last_audit?: unknown };
    return typeof parsed.last_audit === "string" ? parsed.last_audit : null;
  } catch {
    return null;
  }
}

async function writeCursor(fs: FileSystemPort, homeDir: string, at: string): Promise<void> {
  await atomicWriteText(fs, homePath(homeDir, HOME_PATHS.auditCursor), `${JSON.stringify({ last_audit: at })}\n`);
}
