import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { DEFAULT_RUNTIME_MODE, RuntimeMode } from "./providerPolicy.ts";

const BOT_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const DAILY_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const BotId = TrimmedNonEmptyString.pipe(Schema.brand("BotId"));
export type BotId = typeof BotId.Type;

export const BotRoomId = TrimmedNonEmptyString.pipe(Schema.brand("BotRoomId"));
export type BotRoomId = typeof BotRoomId.Type;

export const BotMessageId = TrimmedNonEmptyString.pipe(Schema.brand("BotMessageId"));
export type BotMessageId = typeof BotMessageId.Type;

export const BotMemoryId = TrimmedNonEmptyString.pipe(Schema.brand("BotMemoryId"));
export type BotMemoryId = typeof BotMemoryId.Type;

export const BotGoalId = TrimmedNonEmptyString.pipe(Schema.brand("BotGoalId"));
export type BotGoalId = typeof BotGoalId.Type;

export const BotRoutineId = TrimmedNonEmptyString.pipe(Schema.brand("BotRoutineId"));
export type BotRoutineId = typeof BotRoutineId.Type;

export const BotTemplateId = TrimmedNonEmptyString.pipe(Schema.brand("BotTemplateId"));
export type BotTemplateId = typeof BotTemplateId.Type;

export const BotSlug = TrimmedNonEmptyString.check(Schema.isPattern(BOT_SLUG_PATTERN));
export type BotSlug = typeof BotSlug.Type;

export const BotRole = Schema.Literals(["chief", "specialist", "assistant"]);
export type BotRole = typeof BotRole.Type;

export const BotStatus = Schema.Literals([
  "idle",
  "working",
  "waiting_approval",
  "paused",
  "error",
]);
export type BotStatus = typeof BotStatus.Type;

export const BotProfile = Schema.Struct({
  id: BotId,
  slug: BotSlug,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  title: Schema.String.check(Schema.isMaxLength(120)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  avatar: TrimmedNonEmptyString.check(Schema.isMaxLength(16)),
  accentColor: TrimmedNonEmptyString.check(Schema.isMaxLength(32)),
  role: BotRole,
  systemPrompt: Schema.String.check(Schema.isMaxLength(16_000)),
  modelSelection: Schema.NullOr(ModelSelection),
  projectId: Schema.NullOr(ProjectId),
  cwd: Schema.NullOr(TrimmedNonEmptyString),
  runtimeMode: RuntimeMode.pipe(Schema.withDecodingDefault(Effect.succeed(DEFAULT_RUNTIME_MODE))),
  enabledSkills: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(80))).check(
    Schema.isMaxLength(32),
  ),
  status: BotStatus,
  lastError: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotProfile = typeof BotProfile.Type;

export const BotRoomKind = Schema.Literals(["dm", "group"]);
export type BotRoomKind = typeof BotRoomKind.Type;

export const BotRoom = Schema.Struct({
  id: BotRoomId,
  kind: BotRoomKind,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  avatar: TrimmedNonEmptyString.check(Schema.isMaxLength(16)),
  adminBotId: Schema.NullOr(BotId),
  memberBotIds: Schema.Array(BotId).check(Schema.isMaxLength(24)),
  maxHandoffDepth: PositiveInt.check(Schema.isLessThanOrEqualTo(8)).pipe(
    Schema.withDecodingDefault(Effect.succeed(3)),
  ),
  linkedThreadId: Schema.NullOr(ThreadId),
  lastMessageAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotRoom = typeof BotRoom.Type;

export const BotMessageSender = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("user"),
    label: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  }),
  Schema.Struct({
    kind: Schema.Literal("bot"),
    botId: BotId,
    botSlug: BotSlug,
    botName: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
    modelLabel: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  }),
  Schema.Struct({
    kind: Schema.Literal("system"),
  }),
]);
export type BotMessageSender = typeof BotMessageSender.Type;

export const BotMessageStatus = Schema.Literals(["streaming", "completed", "interrupted", "error"]);
export type BotMessageStatus = typeof BotMessageStatus.Type;

export const BotMessage = Schema.Struct({
  id: BotMessageId,
  roomId: BotRoomId,
  sender: BotMessageSender,
  text: Schema.String,
  reasoning: Schema.optionalKey(Schema.String),
  status: BotMessageStatus,
  mentions: Schema.Array(BotSlug).check(Schema.isMaxLength(24)),
  handoffFromBotId: Schema.NullOr(BotId),
  handoffDepth: NonNegativeInt,
  errorMessage: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotMessage = typeof BotMessage.Type;

/**
 * Three strictly isolated memory tiers (inspired by DS Bot & OpenMausBot):
 * - `bot`: Private to that bot's 1:1 DM; NEVER injected into group rooms.
 * - `group`: Shared strictly inside one group room.
 * - `team`: Global team playbook/facts shared with every bot.
 */
export const BotMemoryScope = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("bot"), botId: BotId }),
  Schema.Struct({ kind: Schema.Literal("group"), roomId: BotRoomId }),
  Schema.Struct({ kind: Schema.Literal("team") }),
]);
export type BotMemoryScope = typeof BotMemoryScope.Type;

export const BotMemoryEntry = Schema.Struct({
  id: BotMemoryId,
  scope: BotMemoryScope,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  content: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  pinned: Schema.Boolean,
  source: Schema.Literals(["user", "bot"]),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotMemoryEntry = typeof BotMemoryEntry.Type;

export const BotGoalStageStatus = Schema.Literals([
  "pending",
  "in_progress",
  "completed",
  "blocked",
]);
export type BotGoalStageStatus = typeof BotGoalStageStatus.Type;

export const BotGoalStage = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  assigneeBotId: Schema.NullOr(BotId),
  status: BotGoalStageStatus,
  summary: Schema.NullOr(Schema.String.check(Schema.isMaxLength(1_000))),
});
export type BotGoalStage = typeof BotGoalStage.Type;

export const BotGoalStatus = Schema.Literals(["active", "paused", "completed", "cancelled"]);
export type BotGoalStatus = typeof BotGoalStatus.Type;

export const BotGoal = Schema.Struct({
  id: BotGoalId,
  roomId: BotRoomId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(4_000)),
  status: BotGoalStatus,
  stages: Schema.Array(BotGoalStage).check(Schema.isMaxLength(20)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotGoal = typeof BotGoal.Type;

export const BotRoutineSchedule = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("manual") }),
  Schema.Struct({
    kind: Schema.Literal("interval"),
    everyMinutes: PositiveInt.check(Schema.isLessThanOrEqualTo(10_080)),
  }),
  Schema.Struct({
    kind: Schema.Literal("daily"),
    timeOfDay: Schema.String.check(Schema.isPattern(DAILY_TIME_PATTERN)),
  }),
]);
export type BotRoutineSchedule = typeof BotRoutineSchedule.Type;

export const BotRoutine = Schema.Struct({
  id: BotRoutineId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  roomId: BotRoomId,
  targetBotId: Schema.NullOr(BotId),
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  schedule: BotRoutineSchedule,
  enabled: Schema.Boolean,
  lastRunAt: Schema.NullOr(IsoDateTime),
  nextRunAt: Schema.NullOr(IsoDateTime),
  lastStatus: Schema.NullOr(Schema.Literals(["ok", "error"])),
  lastError: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotRoutine = typeof BotRoutine.Type;

export const BotTeamTemplateSummary = Schema.Struct({
  id: BotTemplateId,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  badge: TrimmedNonEmptyString,
  botCount: NonNegativeInt,
  groupName: TrimmedNonEmptyString,
});
export type BotTeamTemplateSummary = typeof BotTeamTemplateSummary.Type;

export const BotWorkbenchSnapshot = Schema.Struct({
  bots: Schema.Array(BotProfile),
  rooms: Schema.Array(BotRoom),
  memories: Schema.Array(BotMemoryEntry),
  goals: Schema.Array(BotGoal),
  routines: Schema.Array(BotRoutine),
  templates: Schema.Array(BotTeamTemplateSummary),
  activeRoomIds: Schema.Array(BotRoomId),
});
export type BotWorkbenchSnapshot = typeof BotWorkbenchSnapshot.Type;

export const BotWorkbenchStreamEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("snapshot"),
    snapshot: BotWorkbenchSnapshot,
  }),
  Schema.Struct({
    type: Schema.Literal("bot.upserted"),
    bot: BotProfile,
  }),
  Schema.Struct({
    type: Schema.Literal("bot.deleted"),
    botId: BotId,
  }),
  Schema.Struct({
    type: Schema.Literal("room.upserted"),
    room: BotRoom,
  }),
  Schema.Struct({
    type: Schema.Literal("room.deleted"),
    roomId: BotRoomId,
  }),
  Schema.Struct({
    type: Schema.Literal("message.upserted"),
    message: BotMessage,
  }),
  Schema.Struct({
    type: Schema.Literal("memory.upserted"),
    memory: BotMemoryEntry,
  }),
  Schema.Struct({
    type: Schema.Literal("memory.deleted"),
    memoryId: BotMemoryId,
  }),
  Schema.Struct({
    type: Schema.Literal("goal.upserted"),
    goal: BotGoal,
  }),
  Schema.Struct({
    type: Schema.Literal("goal.deleted"),
    goalId: BotGoalId,
  }),
  Schema.Struct({
    type: Schema.Literal("routine.upserted"),
    routine: BotRoutine,
  }),
  Schema.Struct({
    type: Schema.Literal("routine.deleted"),
    routineId: BotRoutineId,
  }),
  Schema.Struct({
    type: Schema.Literal("room.activity"),
    roomId: BotRoomId,
    active: Schema.Boolean,
  }),
]);
export type BotWorkbenchStreamEvent = typeof BotWorkbenchStreamEvent.Type;

export const BotUpsertInput = Schema.Struct({
  id: Schema.optionalKey(BotId),
  slug: BotSlug,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
  avatar: TrimmedNonEmptyString.check(Schema.isMaxLength(16)),
  accentColor: TrimmedNonEmptyString.check(Schema.isMaxLength(32)),
  role: BotRole,
  systemPrompt: Schema.String.check(Schema.isMaxLength(16_000)),
  modelSelection: Schema.NullOr(ModelSelection),
  projectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
  cwd: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  enabledSkills: Schema.optionalKey(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(80))).check(
      Schema.isMaxLength(32),
    ),
  ),
});
export type BotUpsertInput = typeof BotUpsertInput.Type;

export const BotDeleteInput = Schema.Struct({
  botId: BotId,
});
export type BotDeleteInput = typeof BotDeleteInput.Type;

export const BotRoomUpsertInput = Schema.Struct({
  id: Schema.optionalKey(BotRoomId),
  kind: BotRoomKind,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  avatar: TrimmedNonEmptyString.check(Schema.isMaxLength(16)),
  adminBotId: Schema.NullOr(BotId),
  memberBotIds: Schema.Array(BotId).check(Schema.isMaxLength(24)),
  maxHandoffDepth: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(8))),
});
export type BotRoomUpsertInput = typeof BotRoomUpsertInput.Type;

export const BotRoomDeleteInput = Schema.Struct({
  roomId: BotRoomId,
});
export type BotRoomDeleteInput = typeof BotRoomDeleteInput.Type;

export const BotRoomMessagesInput = Schema.Struct({
  roomId: BotRoomId,
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(200))),
});
export type BotRoomMessagesInput = typeof BotRoomMessagesInput.Type;

export const BotRoomMessagesResult = Schema.Struct({
  roomId: BotRoomId,
  messages: Schema.Array(BotMessage),
});
export type BotRoomMessagesResult = typeof BotRoomMessagesResult.Type;

export const BotSendMessageInput = Schema.Struct({
  roomId: BotRoomId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(32_000)),
  targetBotId: Schema.optionalKey(BotId),
});
export type BotSendMessageInput = typeof BotSendMessageInput.Type;

export const BotStopRoomInput = Schema.Struct({
  roomId: BotRoomId,
});
export type BotStopRoomInput = typeof BotStopRoomInput.Type;

export const BotMemoryUpsertInput = Schema.Struct({
  id: Schema.optionalKey(BotMemoryId),
  scope: BotMemoryScope,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  content: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  pinned: Schema.optionalKey(Schema.Boolean),
  source: Schema.optionalKey(Schema.Literals(["user", "bot"])),
});
export type BotMemoryUpsertInput = typeof BotMemoryUpsertInput.Type;

export const BotMemoryDeleteInput = Schema.Struct({
  memoryId: BotMemoryId,
});
export type BotMemoryDeleteInput = typeof BotMemoryDeleteInput.Type;

export const BotGoalUpsertInput = Schema.Struct({
  id: Schema.optionalKey(BotGoalId),
  roomId: BotRoomId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(4_000)),
  status: Schema.optionalKey(BotGoalStatus),
  stages: Schema.Array(BotGoalStage).check(Schema.isMaxLength(20)),
});
export type BotGoalUpsertInput = typeof BotGoalUpsertInput.Type;

export const BotGoalDeleteInput = Schema.Struct({
  goalId: BotGoalId,
});
export type BotGoalDeleteInput = typeof BotGoalDeleteInput.Type;

export const BotRoutineUpsertInput = Schema.Struct({
  id: Schema.optionalKey(BotRoutineId),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  roomId: BotRoomId,
  targetBotId: Schema.NullOr(BotId),
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  schedule: BotRoutineSchedule,
  enabled: Schema.Boolean,
});
export type BotRoutineUpsertInput = typeof BotRoutineUpsertInput.Type;

export const BotRoutineDeleteInput = Schema.Struct({
  routineId: BotRoutineId,
});
export type BotRoutineDeleteInput = typeof BotRoutineDeleteInput.Type;

export const BotRoutineRunNowInput = Schema.Struct({
  routineId: BotRoutineId,
});
export type BotRoutineRunNowInput = typeof BotRoutineRunNowInput.Type;

export const BotApplyTemplateInput = Schema.Struct({
  templateId: BotTemplateId,
});
export type BotApplyTemplateInput = typeof BotApplyTemplateInput.Type;

export class BotWorkbenchError extends Schema.TaggedError<BotWorkbenchError>()(
  "BotWorkbenchError",
  {
    code: Schema.Literals([
      "not_found",
      "conflict",
      "validation",
      "provider_unavailable",
      "execution_failed",
    ]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}
