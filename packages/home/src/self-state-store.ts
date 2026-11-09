/**
 * 她自己写的刻度存在哪。
 *
 * 情绪（愉悦/精力）改 state.json；驱动力（好奇/想说）改 overrides——
 * 因为驱动力本来是算出来的，她要是自己报了数，就以她报的为准。
 */
import type { FileSystemPort } from "@daughter/state";
import { StateStore } from "@daughter/state";
import { MigrationRegistry, STATE_SCHEMA_VERSION } from "@daughter/contracts";
import type { SelfState } from "@daughter/core";
import { homePath } from "./layout.js";
const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export interface Overrides {
  curiosity?: number;
  share?: number;
  at?: string;
}

export async function readOverrides(fs: FileSystemPort, homeDir: string): Promise<Overrides> {
  const path = homePath(homeDir, "state-overrides.json");
  if (!(await fs.exists(path))) return {};
  try {
    return JSON.parse(await fs.readFile(path)) as Overrides;
  } catch {
    return {};
  }
}

async function writeOverrides(
  fs: FileSystemPort,
  homeDir: string,
  patch: Overrides,
): Promise<void> {
  const current = await readOverrides(fs, homeDir);
  const next: Overrides = { ...current, ...patch, at: new Date().toISOString() };
  await fs.writeFile(homePath(homeDir, "state-overrides.json"), `${JSON.stringify(next, null, 2)}\n`);
}

/** 她自己写了刻度，就照她写的存。返回是否真的改了东西。 */
export async function applySelfState(
  fs: FileSystemPort,
  homeDir: string,
  stated: SelfState,
): Promise<boolean> {
  let touched = false;

  if (stated.valence !== undefined || stated.energy !== undefined) {
    const store = new StateStore(fs, homePath(homeDir, "state.json"), STATE_REGISTRY);
    const { state } = await store.load();

    await store.save({
      ...state,
      mood: {
        ...state.mood,
        ...(stated.valence === undefined ? {} : { valence: stated.valence }),
        ...(stated.energy === undefined ? {} : { energy: stated.energy }),
        since: new Date().toISOString(),
      },
    });
    touched = true;
  }

  if (stated.curiosity !== undefined || stated.share !== undefined) {
    await writeOverrides(fs, homeDir, {
      ...(stated.curiosity === undefined ? {} : { curiosity: stated.curiosity }),
      ...(stated.share === undefined ? {} : { share: stated.share }),
    });
    touched = true;
  }

  return touched;
}
