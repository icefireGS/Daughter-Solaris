/**
 * @daughter/contracts
 *
 * 数据契约：类型、规范化、哈希链、迁移、id。
 *
 * **零运行时依赖，且永远不许 import `@deepseek-ai/*`。**
 * 她在 DSH 里，但她的账本不属于 DSH（ADR-0003）。
 */
export {
  canonicalJson,
  type JsonValue,
} from "./canonical.js";

export {
  GENESIS_HASH,
  computeRecordHash,
  sealRecord,
  sha256Bytes,
  sha256Hex,
  verifyChain,
  type ChainProblem,
  type ChainProblemKind,
} from "./hash.js";

export {
  formatChangeId,
  formatEventId,
  isEventId,
  parseChangeId,
  parseEventId,
  type EventIdParts,
  type TimeParts,
} from "./ids.js";

export {
  dateZoned,
  fixedClock,
  isoZoned,
  manualClock,
  systemClock,
  zonedParts,
  type Clock,
  type ManualClock,
  type ZonedParts,
} from "./time.js";

export {
  MAX_DISPOSITIONS,
  MAX_NEEDS,
  MAX_RELATIONS_SUMMARY,
  STATE_SCHEMA_VERSION,
  STATE_TOKEN_BUDGET,
  inspectState,
  type AgeState,
  type BodyState,
  type BudgetUsage,
  type CapabilityState,
  type CapabilityTier,
  type Disposition,
  type DoingState,
  type MoodState,
  type NeedState,
  type RelationSummaryState,
  type RuntimeState,
  type Stage,
  type State,
  type StateBudgetReport,
  type StateV1,
} from "./state.js";

export {
  EVENT_ID_PREFIX,
  EVENT_SCHEMA_VERSION,
  type BirthData,
  type BirthEvent,
  type Event,
  type EventDraft,
  type EventEnvelope,
  type EventSource,
  type EventType,
  type NoteData,
  type NoteEvent,
  type RelationData,
  type RelationEvent,
  type SleepData,
  type SleepEvent,
  type StateChangeData,
  type StateChangeEvent,
  type TeachingData,
  type TeachingEvent,
  type TickData,
  type TickEvent,
  type ToolData,
  type ToolEvent,
  type TurnData,
  type TurnEvent,
  type UnsentData,
  type UnsentEvent,
  type VisitorData,
  type VisitorEvent,
  type WakeData,
  type WakeEvent,
} from "./event.js";

export {
  CHANGE_SCHEMA_VERSION,
  CHANGEABLE_FIELD_PREFIXES,
  isChangeableField,
  type ChangeDraft,
  type ChangeRecord,
} from "./change.js";

export {
  CONFIG_SCHEMA_VERSION,
  DEFAULT_BACKUP_SETTINGS,
  MAX_VECTOR_SLOT_RATIO,
  MIN_FIXED_SAMPLE_RATIO,
  inspectConfig,
  type BackupSettings,
  type BudgetConfig,
  type ConfigProblem,
  type DshPortConfig,
  type EmbeddingConfig,
  type HandConfig,
  type HomeConfig,
  type ImPortConfig,
  type InboxPortConfig,
  type LifeConfig,
  type PortsConfig,
  type PrivacyConfig,
  type SolarisConfig,
  type TrustLevel,
} from "./config.js";

export {
  MigrationError,
  MigrationRegistry,
  type Migration,
} from "./migrate.js";
