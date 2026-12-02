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
export { inspectHome, type HomeStatus, type LastBackup } from "./status.js";
export {
  BackupSettingsError,
  readBackupSettings,
  writeBackupSettings,
} from "./backup-settings.js";
export {
  BackupJobError,
  backupFileName,
  runBackup,
  type BackupJobOptions,
  type BackupJobReport,
} from "./backup-job.js";
export {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupError,
  HOME_PREFIX,
  MANIFEST_PATH,
  backupHome,
  restoreBackup,
  verifyBackup,
  type BackupManifest,
  type BackupReport,
  type ManifestFile,
  type RestoreReport,
  type VerifyReport,
} from "./backup.js";

export { GrantError, grantCapability, type GrantOptions, type GrantResult } from "./grant.js";

export { auditHome, type AuditOptions, type AuditResult } from "./audit.js";

export {
  closeEyes,
  describeIdle,
  openEyes,
  recordNap,
  tickLife,
  touchTalk,
  type LifeOptions,
  type TickResult,
  type WakeResult,
} from "./life.js";

export {
  nullProbe,
  observeOnce,
  probeOnly,
  windowsProbe,
  type ForegroundProbe,
  type ObservationRecord,
  type RecordOptions,
} from "./observe.js";

export {
  BindingsError,
  readBindings,
  migrateBindingsFile,
  whoIs,
  writeBindings,
} from "./bindings.js";

export {
  BudgetExhaustedError,
  converse,
  type ConverseInput,
  type ConverseOptions,
  type ConverseResult,
} from "./converse.js";

export {
  meet,
  readPeople,
  writePeople,
  type MeetResult,
} from "./people.js";

export { appendEventSafe, rotateLedger } from "./event-id.js";

export {
  addHabits,
  demoteHabit,
  updateHabit,
  forPrompt as habitsForPrompt,
  readHabits,
  type AddHabitsResult,
  type DemoteHabitResult,
} from "./habits.js";

export {
  addImportant,
  readImportant,
  updateImportant,
  demoteImportant,
  type AddImportantResult,
  type UpdateImportantResult,
  type DemoteImportantResult,
} from "./important.js";

export { noteIgnored, takeIgnored, clearIgnored } from "./ignored-log.js";

export { writeWeeklyReflection, type WeeklyResult } from "./weekly.js";
export { syncAge, ageAt, DEFAULT_BIRTHDAY, DEFAULT_BIRTH_YEAR, type SyncAgeResult } from "./birthday.js";


export {
  addPrinciples,
  demotePrinciple,
  updatePrinciple,
  forPrompt,
  readPrinciples,
  type AddPrinciplesResult,
  type DemoteResult,
} from "./principles.js";

export {
  doingFrom,
  noteActivity,
  type NoteActivityResult,
} from "./activity.js";

export {
  decayRelation,
  decayRelationsDaily,
  readWarmth,
  warmthForUser,
  touchRelation,
  type RelationResult,
  type RelationTouch,
} from "./relations.js";

export {
  addWant,
  ageWants,
  dropWant,
  readNeeds,
} from "./needs.js";

export {
  LOCK_STALE_MS,
  LockError,
  acquireLock,
  readLock,
  refreshLock,
  releaseLock,
  type AcquireInput,
  type AcquireResult,
  type LockInfo,
} from "./lock.js";

export {
  doctor,
  type CheckItem,
  type CheckLevel,
  type DoctorOptions,
  type DoctorReport,
} from "./doctor.js";

export {
  pendingDiaryDay,
  readDiaries,
  writeDiary,
  type DiaryEntry,
  type DiaryOptions,
  type DiaryResult,
} from "./diary.js";

export {
  feel,
  feelLonelyIfQuiet,
  feelSelf,
  readMood,
  settleMood,
  type AppraiseOptions,
  type AppraiseResult,
} from "./emotion.js";

export { listStickers, stickerPath } from "./stickers.js";

export {
  readStop,
  resume,
  stop,
  type StopState,
} from "./stop.js";

export { importAll, importOne, listImports, type ImportResult } from "./import.js";

export { setToldName } from "./people.js";

export { appendImpression, impressionFile, readImpression } from "./impressions.js";

export { recordStarved } from "./event-id.js";

export { addScar, readScars } from "./scars.js";

export { ageGaps, readGaps, writeGaps } from "./gaps.js";

export { pendingDreamDay, writeDream, type DreamResult } from "./dream.js";

export {
  lastInboundAt,
  lastProactiveAt,
  markProactive,
  rememberAway,
  touchInbound,
} from "./event-id.js";

export { recordPrompt, type PromptRecord } from "./prompt-log.js";

export { hybridRecall } from "./hybrid-recall.js";

export {
  onDay,
  readMemorySpace,
  recentDigest,
  toMemoryEntry,
  watchedSummary,
  type MemoryEntry,
  type MemorySource,
} from "./memory-space.js";

export { cluesOf, layeredRecall, type LayeredRecallInput, type LayeredRecallResult, type RecallItem } from "./layered-recall.js";

export {
  buildGraph,
  findEntities,
  fromJsonl,
  mergeTriples,
  neighborhood,
  personId,
  renderNeighborhood,
  provenanceRank,
  toJsonl,
  unresolvedTopics,
  wonderAbout,
  resolveQuestion,
  topicId,
  workId,
  type EntityType,
  type Graph,
  type GraphEdge,
  type GraphNode,
  type GraphSourceEvent,
} from "./graph.js";

export {
  REFLECTION_PROMPT,
  appendReflections,
  parseReflections,
  readReflections,
  renderReflections,
  type Reflection,
} from "./reflections.js";

export {
  listSkills,
  parseSkill,
  readSkill,
  renderSkillIndex,
  type SkillSummary,
} from "./skills.js";

export {
  EXTRACT_PROMPT,
  SCHEMA,
  acceptTriple,
  isNoisyTriple,
  parseTriples,
  type AcceptedTriple,
  type CandidateTriple,
  type EntitySpec,
  type RelationName,
  type RelationSpec,
} from "./graph-extract.js";

export { extractGraph, type ExtractGraphResult } from "./graph-nightly.js";

export {
  distillCandidates,
  writeSkillCandidates,
  type SkillCandidate,
} from "./skill-distill.js";

export { cachedFileSystem } from "./cached-fs.js";

export { indexNewEvents, type IndexResult } from "./memory-index.js";
export { indexDocuments, documentChunks, listMemoryDocuments, type DocIndexResult, type DocSource } from "./document-index.js";

export {
  advanceBody,
  setBodyFullness,
  drivesOf,
  feelEvent,
  feelEventScaled,
  readEmotion,
  readEmotionRaw,
  recoverBodyFromFaint,
  recoverBodyFromRest,
  adjustBody,
  saveEmotion,
  syncMoodFromEmotion,
  tickEmotion,
} from "./emotion-store.js";

export {
  advanceCollapse,
  readCollapse,
  writeCollapse,
  type CollapseState,
} from "./collapse.js";

export {
  ACTION_APPRAISE_PROMPT,
  APPRAISE_PROMPT,
  fingerprint,
  parseAppraisal,
  readAppraiseCache,
  writeAppraiseCache,
  type Appraisal,
} from "./appraise.js";

export {
  RUMINATION_THRESHOLD,
  advance as advanceRumination,
  applyEffects as applyRuminationEffects,
  maybeStart as maybeStartRumination,
  readRumination,
  writeRumination,
  type RuminationEntry,
  type RuminationState,
} from "./rumination.js";

export {
  XIAOYS_OCEAN,
  deriveTraits,
  adjustPersonality,
  readPersonality,
  type DerivedTraits,
  type Ocean,
} from "./personality.js";

export {
  REPLY_TIMEOUT_MS,
  clearPending,
  isExpired,
  readPending,
  readPendingWaits,
  writePending,
  notePendingSend,
  settlePendingReply,
  clearPendingForPerson,
  takeExpiredPending,
  PENDING_WINDOW_MS,
  type PendingReply,
} from "./pending-reply.js";

export {
  addCommitment,
  markDone,
  markNudged,
  markReported,
  pending as pendingCommitments,
  readCommitments,
  unreported as unreportedCommitments,
  type Commitment,
} from "./commitments.js";

export {
  addContactFact,
  markTalked,
  readContacts,
  syncFriends,
  writeContacts,
  type Contact,
} from "./contacts.js";

export {
  accountKeyOf,
  accountOf,
  accountsOf,
  addEntityAccount,
  ensureAccount,
  ensurePerson,
  entityIdForAccount,
  findByAccount,
  findByQq,
  mergeEntities,
  migrateEntityAccounts,
  personEntityId,
  readEntities,
  removeEntityAccount,
  resolveByName,
  setPreferredName,
  writeEntities,
  type AccountInput,
  type Entity,
  type EntityAccount,
  type EntityKind,
} from "./entities.js";

export {
  addRelation,
  addAlias,
  setGender,
  genderOf,
  addSaidName,
  type EntityIdentity,
  type EntityRelation,
} from "./entities.js";

export {
  entityTriples,
  mergeEntitiesIntoGraph,
  syncEntitiesToGraph,
  removeEntityRelation,
} from "./entity-graph.js";

export { observePersonFacts, type ObservedFacts } from "./entity-observe.js";

export { addClaim, confirmClaim } from "./entities.js";
