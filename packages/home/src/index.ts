/**
 * @daughter/home
 *
 * 她的家：目录树、出生、状态快照。**不 import 任何 `@deepseek-ai/*`**。
 */
export {
  HOME_DIRECTORIES,
  HOME_EMPTY_FILES,
  HOME_PATHS,
  homePath,
  type HomeDirectory,
  type HomeFilePath,
} from "./layout.js";

export {
  CHARACTER_MD,
  CORE_MD,
  PRINCIPLES_MD,
  STRANGER_MD,
  solarisToml,
} from "./templates.js";

export { HomeInitError, initHome, type InitHomeOptions, type InitReport } from "./init.js";
export { inspectHome, type HomeStatus } from "./status.js";
