/**
 * @daughter/core
 *
 * 她的自我：唤醒判定、召唤权、人格渲染。
 *
 * **不 import 任何 `@deepseek-ai/*`**（ADR-0003）——
 * 宿主只通过 `@daughter/adapter` 进来。
 */
export {
  WAKE_WORD,
  classifyWake,
  decideSummon,
  matchWake,
  type SummonChannel,
  type SummonDecision,
  type SummonRequest,
  type WakeContext,
  type WakeKind,
  type WakeMatch,
} from "./wake.js";

export {
  describeMood,
  renderPersona,
  type PersonaInput,
  type PersonaMemory,
  type PersonaPerson,
  type PersonaRelation,
} from "./persona.js";

export {
  CAPABILITY_TIERS,
  decideToolCall,
  evaluatePromotion,
  extractPaths,
  isUnderHome,
  nextTier,
  previousTier,
  tierRank,
  type PromotionCheck,
  type ToolDecision,
  type ToolRequest,
} from "./capability.js";

export {
  REPEAT_THRESHOLD,
  REPEAT_WINDOW_MS,
  describeViolation,
  findViolations,
  type DenialRecord,
  type ViolationFinding,
} from "./violations.js";
export { checkViolations, type ViolationCheck } from "./violation-check.js";

export {
  classifyGap,
  describeTick,
  perceiveGap,
  wakeSentence,
  type GapInfo,
  type SleepKind,
} from "./sleep.js";

export {
  canWrite,
  classifyPath,
  describeWriteDenial,
  isProtectedForHer,
  type PathArea,
} from "./writable.js";

export {
  DEFAULT_AWAY_MS,
  classifySnapshot,
  cleanTitle,
  describeObservation,
  isWatched,
  shouldRecord,
  type ForegroundSnapshot,
  type Observation,
  type PerceptionConfig,
  type PerceptionTier,
} from "./perception.js";

export {
  EMPTY_BINDINGS,
  accountKey,
  addAcquaintance,
  addFatherAccount,
  addFatherQq,
  fatherAccountsOf,
  inspectBindings,
  parseAccountKey,
  resolveRole,
  type AccountKey,
  type BindingProblem,
  type Bindings,
  type Channel,
  type FatherBindings,
  type ResolvedRole,
} from "./bindings.js";

export {
  DEFAULT_GROUP_RATE,
  SILENCE_MARKER,
  isSilence,
  DEFAULT_GROUP_RATE as DEFAULT_RATE,
  GroupLimiter,
  type GroupRate,
  type TakeResult,
} from "./group.js";
export {
  decideGroupWake,
  groupSituation,
  isGroupAllowed,
  type GroupPolicy,
  type GroupWake,
  type GroupWakeInput,
  type GroupWakeReason,
} from "./group-policy.js";

export {
  ACQUAINTANCE_AFTER,
  EMPTY_PEOPLE,
  describePerson,
  nameIn,
  normalizePeople,
  personKey,
  recordEncounter,
  relationFor,
  type Encounter,
  type People,
  type PersonRecord,
} from "./people.js";

export {
  MAX_HABITS_IN_PROMPT,
  MAX_IMPORTANT_IN_PROMPT,
  MAX_PRINCIPLE_LENGTH,
  MAX_PRINCIPLES_IN_PROMPT,
  TEACHING_CLOSE,
  TEACHING_OPEN,
  extractTeaching,
  habitsForPrompt,
  parseHabits,
  parsePrinciples,
  principlesForPrompt,
  renderHabits,
  renderPrinciples,
  type TeachingExtract,
} from "./teaching.js";

export {
  DEFAULT_RECALL_LIMIT,
  recall,
  personOf,
  recallWeight,
  toCandidates,
  type RecallCandidate,
} from "./recall.js";

export {
  NEGLECT_WARMTH,
  TALK_WARMTH,
  WARMTH_MAX,
  WARMTH_MIN,
  bumpWarmth,
  clampWarmth,
  describeWarmth,
  wantsToApproach,
  type WarmthStep,
} from "./relations.js";

export {
  MAX_NEED_AGE_DAYS,
  MAX_NEEDS,
  PROACTIVE_GAP_HOURS,
  addNeed,
  ageNeeds,
  curiousAbout,
  decideToSpeak,
  fulfilNeed,
  missHim,
  mostUrgent,
  proactiveSituation,
  unfinished,
  type Need,
  type NeedSeed,
  type SpeakDecision,
  type SpeakInput,
} from "./needs.js";

export {
  DIARY_MAX_LINES,
  DIARY_MIN_EVENTS,
  cleanDiary,
  collectable,
  declinedDiary,
  diarySituation,
  summarizeDay,
  worthWriting,
  type DiarySource,
} from "./diary.js";

export {
  FEELING_CLOSE,
  MAX_READING_LENGTH,
  READING_CLOSE,
  READING_OPEN,
  extractReading,
  FEELING_OPEN,
  FEELING_TTL_HOURS,
  MAX_FEELINGS,
  appraise,
  appraiseSelf,
  ENERGY_HALF_LIFE_MS,
  VALENCE_HALF_LIFE_MS,
  decayMood,
  decayToward,
  temperatureFor,
  expireFeelings,
  extractFeeling,
  isCheerful,
  isSulking,
  type Appraisal,
  type AppraisalKind,
  type Feeling,
  type ReadingExtract,
  type SelfReport,
  type MoodDriftInput,
  type TemperatureInput,
  type Mood,
} from "./emotion.js";

export {
  SPLIT_MAX_CHUNK,
  SPLIT_MAX_CHUNKS,
  SPLIT_MIN_TOTAL,
  splitMessage,
  type SplitOptions,
} from "./split.js";

export {
  STICKER_CLOSE,
  STICKER_OPEN,
  extractSticker,
  type StickerExtract,
} from "./sticker.js";

export {
  buildIndex,
  search,
  tokenize,
  type Bm25Doc,
  type Bm25Hit,
  type Bm25Index,
} from "./bm25.js";

export {
  MAX_IMPORTED,
  MAX_IMPORTED_LENGTH,
  MEMORY_CLOSE,
  MEMORY_OPEN,
  extractImported,
  importPrompt,
  type ImportedMemory,
} from "./import.js";

export {
  MAX_NAME_LENGTH,
  NAME_CLOSE,
  NAME_OPEN,
  extractToldName,
  type NameExtract,
} from "./name.js";

export {
  IMPRESSION_CLOSE,
  IMPRESSION_OPEN,
  MAX_IMPRESSIONS,
  MAX_IMPRESSION_LENGTH,
  extractImpression,
  type ImpressionExtract,
} from "./impression.js";

export {
  budgetLevel,
  describeBudget,
  type BudgetLevel,
  type BudgetView,
} from "./budget.js";

export {
  applyHunger,
  describeHunger,
  energyCeiling,
  hungerLevel,
  moodFloor,
  satiety,
  type HungerEffect,
  type HungerInput,
  type HungerLevel,
} from "./hunger.js";

export {
  bodyMoodCeiling,
  bodyOf,
  computeBody,
  describeBody,
  restBody,
  type BodyFacts,
} from "./body.js";

export {
  GUILT_CLOSE,
  GUILT_OPEN,
  MAX_SCARS,
  SCAR_CLOSE,
  SCAR_OPEN,
  extractScar,
  renderScars,
  type Scar,
  type ScarExtract,
} from "./scar.js";

export {
  GAP_CLOSE,
  GAP_OPEN,
  GAP_TENSION_PER_DAY,
  MAX_GAPS,
  UNDERSTOOD_CLOSE,
  UNDERSTOOD_OPEN,
  addGap,
  closeUnderstood,
  describeGap,
  extractGapMarkers,
  growGaps,
  mostTense,
  type Gap,
} from "./gap.js";

export {
  FAREWELL_OPEN,
  QUIET_END_HOUR,
  QUIET_START_HOUR,
  extractFarewell,
  isQuietHour,
  quietSituation,
  type FarewellExtract,
} from "./quiet.js";

export {
  OBSERVE_MIN_FREE_MB,
  OBSERVE_MIN_FREE_RATIO,
  describeHost,
  shouldSkipObservation,
  skippedObservationLine,
  type HostMetrics,
  type ObservationGuard,
} from "./host.js";

export {
  MAX_WISH_LENGTH,
  WISH_CLOSE,
  WISH_OPEN,
  extractWish,
  type WishExtract,
} from "./wish.js";

export {
  DEFAULT_LEASE_MINUTES,
  HANDS_CLOSE,
  HANDS_OPEN,
  MAX_LEASE_MINUTES,
  parseLease,
  MAX_TASKS,
  MAX_TASK_LENGTH,
  extractHands,
  type HandsExtract,
  type HandsTask,
} from "./hands.js";

export { renderVitals, type Vitals } from "./vitals.js";

export { forgetHint, type ForgetHint } from "./forget.js";

export { renderWorld, type WorldParts } from "./world.js";

export {
  LOOK_CLOSE,
  LOOK_OPEN,
  extractLook,
  normalizePlace,
  type LookExtract,
} from "./look.js";

export {
  DEFAULT_MEMORY_BUDGET,
  memoryScore,
  overlapRelevance,
  renderMemories,
  selectMemories,
  type MemoryItem,
  type MemoryKind,
  type SelectedMemory,
} from "./memory-select.js";


export { extractRecall, MAX_RECALL_QUERY, RECALL_CLOSE, RECALL_OPEN, type RecallRequest } from "./recall-request.js";

export { dayBounds, parseRecallTarget, type RecallTarget } from "./recall-target.js";

export { extractUse, USE_CLOSE, USE_OPEN, type UseRequest } from "./use.js";

export { hasMarkers, stripMarkers } from "./markers.js";

export { parseSelfState, STATE_CLOSE, STATE_OPEN, type SelfState } from "./self-state.js";

export {
  COUPLING,
  EFFECTS,
  EMOTION_BASELINE,
  apply as applyEmotion,
  applyScaled,
  BASELINE_BOUNDS,
  bodyDrift,
  driftBaseline,
  labelsOf,
  decay as decayEmotion,
  deriveDrives,
  feedback as emotionFeedback,
  tick as tickEmotion,
  wakeThreshold,
  type EmotionEvent,
  type EmotionState,
  recoverFromFaint,
  FAINT_RECOVERY,
} from "./emotion-machine.js";

export {
  extractCallName,
  extractRelation,
  extractRecipient,
  extractReport,
  extractSilence,
  REPORT_CLOSE,
  REPORT_OPEN,
} from "./markers.js";

export { boredomOf, type BoredomInput, type BoredomResult } from "./boredom.js";
export { sadnessOf, type SadnessInput } from "./sadness.js";
