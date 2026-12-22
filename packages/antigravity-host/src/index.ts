export { resolveProxy, readWindowsSystemProxy, type ResolvedProxy } from "./proxy.js";
export {
  AgyAcpClient,
  resolveAgyExecutable,
  syncSolarisAgentMarkdown,
  type AcpPermissionRequest,
  type AcpPromptBlock,
  type AcpPromptBlockImage,
  type AcpPromptBlockText,
  type AcpToolUpdate,
  type AcpTurnResult,
  type AcpUsageSnapshot,
  type AgyAcpClientOptions,
  type AgyEngineStatus,
  type NeonModelId,
} from "./acp-client.js";
export {
  captureScreenJpeg,
  createObserveScreenTool,
  readScreenVisionEnabled,
  screenVisionConfigPath,
  setScreenVisionEnabled,
  type ScreenCaptureResult,
  type ScreenVisionState,
} from "./screen-capture.js";
export {
  createStandaloneArtTeacher,
  type ArtClassInput,
  type StandaloneArtTeacherConfig,
} from "./art-teacher-client.js";
export {
  CHAT_PAGE,
  ChatFeedHub,
  extractDisplayPrompt,
  type ChatFeedItem,
  type ChatHubControls,
} from "./chat-page.js";
export {
  computeMutablePersonaSnapshot,
  diffMutablePersonaOverlay,
  type MutablePersonaKey,
  type MutablePersonaSection,
  type MutablePersonaSnapshot,
} from "./persona-sync.js";
export {
  parseAgyUsageQuota,
  quotaPoolFilePath,
  readQuotaPoolSnapshot,
  writeQuotaPoolSnapshot,
  type QuotaPoolEntry,
  type QuotaPoolSnapshot,
} from "./quota-pool.js";
export { AntigravitySolarisHost, type AntigravityHostConfig } from "./bridge.js";
