import { DEFAULT_BACKUP_SETTINGS, type BackupSettings } from "@daughter/contracts";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * `backup.json` —— 运维设置，不是人格设置。
 *
 * 放在她家里，**她能读**：她知道上次什么时候备份的，也知道该提醒谁。
 */

export class BackupSettingsError extends Error {
  override readonly name = "BackupSettingsError";
}

export async function readBackupSettings(
  fs: FileSystemPort,
  homeDir: string,
): Promise<BackupSettings> {
  const path = homePath(homeDir, HOME_PATHS.backupSettings);
  if (!(await fs.exists(path))) return { ...DEFAULT_BACKUP_SETTINGS };

  const raw = await fs.readFile(path);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BackupSettingsError(`${path} 不是合法 JSON。备份设置坏了，先修好它。`);
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new BackupSettingsError(`${path} 不是一个对象`);
  }

  const value = parsed as Partial<BackupSettings>;
  return {
    v: 1,
    dir: typeof value.dir === "string" ? value.dir : DEFAULT_BACKUP_SETTINGS.dir,
    keep:
      typeof value.keep === "number" && Number.isInteger(value.keep) && value.keep > 0
        ? value.keep
        : DEFAULT_BACKUP_SETTINGS.keep,
    auto_verify:
      typeof value.auto_verify === "boolean"
        ? value.auto_verify
        : DEFAULT_BACKUP_SETTINGS.auto_verify,
  };
}

export async function writeBackupSettings(
  fs: FileSystemPort,
  homeDir: string,
  settings: BackupSettings,
): Promise<void> {
  const path = homePath(homeDir, HOME_PATHS.backupSettings);
  await atomicWriteText(fs, path, `${JSON.stringify(settings, null, 2)}\n`);
}
