import { homePath } from "./layout.js";
import type { FileSystemPort } from "@daughter/state";

/**
 * 她的表情库：`~/daughter/stickers/`。
 *
 * 文件名就是名字：`打滚.gif` → `<表情>打滚</表情>`。
 * 里面有什么她才能发什么——**列表由磁盘决定，不由配置决定**。
 */

const IMAGE_EXTENSIONS = [".gif", ".png", ".jpg", ".jpeg", ".webp"];

export async function listStickers(
  fs: FileSystemPort,
  homeDir: string,
): Promise<string[]> {
  const dir = homePath(homeDir, "stickers");
  if (!(await fs.exists(dir))) return [];

  try {
    return (await fs.list(dir))
      .map((entry) => entry.name)
      .filter((name) => IMAGE_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext)))
      .map((name) => name.replace(/\.[^.]+$/, ""))
      .sort();
  } catch {
    return [];
  }
}

export async function stickerPath(
  fs: FileSystemPort,
  homeDir: string,
  name: string,
): Promise<string | null> {
  const dir = homePath(homeDir, "stickers");
  if (!(await fs.exists(dir))) return null;

  try {
    const match = (await fs.list(dir)).find((entry) =>
      IMAGE_EXTENSIONS.some(
        (ext) => entry.name.toLowerCase() === `${name.toLowerCase()}${ext}`,
      ),
    );
    return match === undefined ? null : `${dir}/${match.name}`;
  } catch {
    return null;
  }
}
