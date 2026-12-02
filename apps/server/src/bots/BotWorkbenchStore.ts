import {
  BotGoal,
  BotGoalId,
  BotGoalStage,
  BotId,
  BotMemoryEntry,
  BotMemoryId,
  BotMemoryScope,
  BotMessage,
  BotMessageId,
  BotMessageSender,
  BotProfile,
  BotRoom,
  BotRoomId,
  BotRoutine,
  BotRoutineId,
  BotRoutineSchedule,
  BotSlug,
  ModelSelection,
  ProjectId,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

interface BotProfileRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly title: string;
  readonly avatar: string;
  readonly accent_color: string;
  readonly role: string;
  readonly system_prompt: string;
  readonly model_selection_json: string | null;
  readonly project_id: string | null;
  readonly cwd: string | null;
  readonly runtime_mode: string;
  readonly enabled_skills_json: string;
  readonly status: string;
  readonly last_error: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface BotRoomRow {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly description: string;
  readonly avatar: string;
  readonly admin_bot_id: string | null;
  readonly member_bot_ids_json: string;
  readonly max_handoff_depth: number;
  readonly linked_thread_id: string | null;
  readonly last_message_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface BotMessageRow {
  readonly id: string;
  readonly room_id: string;
  readonly sender_json: string;
  readonly text: string;
  readonly reasoning: string | null;
  readonly status: string;
  readonly mentions_json: string;
  readonly handoff_from_bot_id: string | null;
  readonly handoff_depth: number;
  readonly error_message: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface BotMemoryRow {
  readonly id: string;
  readonly scope_kind: string;
  readonly scope_target_id: string | null;
  readonly title: string;
  readonly content: string;
  readonly pinned: number;
  readonly source: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface BotGoalRow {
  readonly id: string;
  readonly room_id: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly stages_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface BotRoutineRow {
  readonly id: string;
  readonly name: string;
  readonly room_id: string;
  readonly target_bot_id: string | null;
  readonly prompt: string;
  readonly schedule_json: string;
  readonly enabled: number;
  readonly last_run_at: string | null;
  readonly next_run_at: string | null;
  readonly last_status: string | null;
  readonly last_error: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const decodeModelSelection = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));
const decodeStringArray = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const decodeMessageSender = Schema.decodeUnknownOption(Schema.fromJsonString(BotMessageSender));
const decodeGoalStages = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(BotGoalStage)),
);
const decodeRoutineSchedule = Schema.decodeUnknownOption(Schema.fromJsonString(BotRoutineSchedule));
const decodeRuntimeMode = Schema.decodeUnknownOption(RuntimeMode);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

function rowToBot(row: BotProfileRow): BotProfile {
  const modelSelectionOpt = row.model_selection_json
    ? decodeModelSelection(row.model_selection_json)
    : undefined;
  const skillsOpt = decodeStringArray(row.enabled_skills_json);
  const runtimeModeOpt = decodeRuntimeMode(row.runtime_mode);
  return {
    id: BotId.make(row.id),
    slug: BotSlug.make(row.slug),
    name: row.name,
    title: row.title,
    avatar: row.avatar,
    accentColor: row.accent_color,
    role: row.role === "chief" || row.role === "assistant" ? row.role : "specialist",
    systemPrompt: row.system_prompt,
    modelSelection:
      modelSelectionOpt && modelSelectionOpt._tag === "Some" ? modelSelectionOpt.value : null,
    projectId: row.project_id ? ProjectId.make(row.project_id) : null,
    cwd: row.cwd,
    runtimeMode: runtimeModeOpt._tag === "Some" ? runtimeModeOpt.value : "approval-required",
    enabledSkills: skillsOpt._tag === "Some" ? skillsOpt.value : [],
    status:
      row.status === "working" ||
      row.status === "waiting_approval" ||
      row.status === "paused" ||
      row.status === "error"
        ? row.status
        : "idle",
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToRoom(row: BotRoomRow): BotRoom {
  const membersOpt = decodeStringArray(row.member_bot_ids_json);
  return {
    id: BotRoomId.make(row.id),
    kind: row.kind === "group" ? "group" : "dm",
    name: row.name,
    description: row.description,
    avatar: row.avatar,
    adminBotId: row.admin_bot_id ? BotId.make(row.admin_bot_id) : null,
    memberBotIds: membersOpt._tag === "Some" ? membersOpt.value.map((id) => BotId.make(id)) : [],
    maxHandoffDepth: Math.min(8, Math.max(1, Number(row.max_handoff_depth) || 3)),
    linkedThreadId: row.linked_thread_id ? ThreadId.make(row.linked_thread_id) : null,
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToMessage(row: BotMessageRow): BotMessage {
  const senderOpt = decodeMessageSender(row.sender_json);
  const mentionsOpt = decodeStringArray(row.mentions_json);
  const sender: BotMessageSender =
    senderOpt._tag === "Some" ? senderOpt.value : { kind: "system" };
  return {
    id: BotMessageId.make(row.id),
    roomId: BotRoomId.make(row.room_id),
    sender,
    text: row.text,
    ...(row.reasoning !== null && row.reasoning.length > 0 ? { reasoning: row.reasoning } : {}),
    status:
      row.status === "streaming" || row.status === "interrupted" || row.status === "error"
        ? row.status
        : "completed",
    mentions:
      mentionsOpt._tag === "Some" ? mentionsOpt.value.map((slug) => BotSlug.make(slug)) : [],
    handoffFromBotId: row.handoff_from_bot_id ? BotId.make(row.handoff_from_bot_id) : null,
    handoffDepth: Math.max(0, Number(row.handoff_depth) || 0),
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToMemory(row: BotMemoryRow): BotMemoryEntry {
  let scope: BotMemoryScope;
  if (row.scope_kind === "bot" && row.scope_target_id) {
    scope = { kind: "bot", botId: BotId.make(row.scope_target_id) };
  } else if (row.scope_kind === "group" && row.scope_target_id) {
    scope = { kind: "group", roomId: BotRoomId.make(row.scope_target_id) };
  } else {
    scope = { kind: "team" };
  }
  return {
    id: BotMemoryId.make(row.id),
    scope,
    title: row.title,
    content: row.content,
    pinned: row.pinned === 1,
    source: row.source === "bot" ? "bot" : "user",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToGoal(row: BotGoalRow): BotGoal {
  const stagesOpt = decodeGoalStages(row.stages_json);
  return {
    id: BotGoalId.make(row.id),
    roomId: BotRoomId.make(row.room_id),
    title: row.title,
    description: row.description,
    status:
      row.status === "paused" || row.status === "completed" || row.status === "cancelled"
        ? row.status
        : "active",
    stages: stagesOpt._tag === "Some" ? stagesOpt.value : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToRoutine(row: BotRoutineRow): BotRoutine {
  const scheduleOpt = decodeRoutineSchedule(row.schedule_json);
  return {
    id: BotRoutineId.make(row.id),
    name: row.name,
    roomId: BotRoomId.make(row.room_id),
    targetBotId: row.target_bot_id ? BotId.make(row.target_bot_id) : null,
    prompt: row.prompt,
    schedule: scheduleOpt._tag === "Some" ? scheduleOpt.value : { kind: "manual" },
    enabled: row.enabled === 1,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    lastStatus: row.last_status === "ok" || row.last_status === "error" ? row.last_status : null,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class BotWorkbenchStore extends Context.Service<
  BotWorkbenchStore,
  {
    readonly getMeta: (key: string) => Effect.Effect<string | null>;
    readonly setMeta: (key: string, value: string) => Effect.Effect<void>;
    readonly listBots: Effect.Effect<ReadonlyArray<BotProfile>>;
    readonly upsertBot: (bot: BotProfile) => Effect.Effect<void>;
    readonly updateBotStatusColumns: (input: {
      readonly botId: BotId;
      readonly status: BotProfile["status"];
      readonly lastError: string | null;
      readonly updatedAt: string;
    }) => Effect.Effect<BotProfile | null>;
    readonly deleteBot: (botId: BotId) => Effect.Effect<void>;
    readonly listRooms: Effect.Effect<ReadonlyArray<BotRoom>>;
    readonly getRoom: (roomId: BotRoomId) => Effect.Effect<BotRoom | null>;
    readonly upsertRoom: (room: BotRoom) => Effect.Effect<void>;
    readonly touchRoomLastMessageAt: (input: {
      readonly roomId: BotRoomId;
      readonly timestamp: string;
    }) => Effect.Effect<BotRoom | null>;
    readonly deleteRoom: (roomId: BotRoomId) => Effect.Effect<void>;
    readonly listMessages: (
      roomId: BotRoomId,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<BotMessage>>;
    readonly upsertMessage: (message: BotMessage) => Effect.Effect<void>;
    readonly settleOrphanedStreamingMessages: (updatedAt: string) => Effect.Effect<void>;
    readonly listMemories: Effect.Effect<ReadonlyArray<BotMemoryEntry>>;
    readonly upsertMemory: (memory: BotMemoryEntry) => Effect.Effect<void>;
    readonly deleteMemory: (memoryId: BotMemoryId) => Effect.Effect<void>;
    readonly listGoals: Effect.Effect<ReadonlyArray<BotGoal>>;
    readonly upsertGoal: (goal: BotGoal) => Effect.Effect<void>;
    readonly deleteGoal: (goalId: BotGoalId) => Effect.Effect<void>;
    readonly listRoutines: Effect.Effect<ReadonlyArray<BotRoutine>>;
    readonly getRoutine: (routineId: BotRoutineId) => Effect.Effect<BotRoutine | null>;
    readonly upsertRoutine: (routine: BotRoutine) => Effect.Effect<void>;
    readonly claimDueRoutine: (input: {
      readonly routineId: BotRoutineId;
      readonly expectedNextRunAt: string | null;
      readonly nextRunAt: string | null;
      readonly ranAt: string;
      readonly updatedAt: string;
    }) => Effect.Effect<boolean>;
    readonly recordRoutineOutcome: (input: {
      readonly routineId: BotRoutineId;
      readonly lastRunAt: string;
      readonly nextRunAt?: string | null;
      readonly lastStatus: "ok" | "error";
      readonly lastError: string | null;
      readonly updatedAt: string;
    }) => Effect.Effect<BotRoutine | null>;
    readonly deleteRoutine: (routineId: BotRoutineId) => Effect.Effect<void>;
  }
>()("t3/bots/BotWorkbenchStore") {}

export const layer = Layer.effect(
  BotWorkbenchStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const getMeta = Effect.fn("BotWorkbenchStore.getMeta")(function* (key: string) {
      const rows = yield* sql<{ readonly value: string }>`
        SELECT value FROM bot_workbench_meta WHERE key = ${key}
      `.pipe(Effect.orDie);
      return rows[0]?.value ?? null;
    });

    const setMeta = Effect.fn("BotWorkbenchStore.setMeta")(function* (key: string, value: string) {
      yield* sql`
        INSERT INTO bot_workbench_meta (key, value) VALUES (${key}, ${value})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `.pipe(Effect.asVoid, Effect.orDie);
    });

    const upsertBot = Effect.fn("BotWorkbenchStore.upsertBot")(function* (bot: BotProfile) {
      yield* sql`
        INSERT INTO bot_profiles (
          id, slug, name, title, avatar, accent_color, role, system_prompt,
          model_selection_json, project_id, cwd, runtime_mode, enabled_skills_json,
          status, last_error, created_at, updated_at
        ) VALUES (
          ${bot.id}, ${bot.slug}, ${bot.name}, ${bot.title}, ${bot.avatar}, ${bot.accentColor},
          ${bot.role}, ${bot.systemPrompt},
          ${bot.modelSelection ? encodeJson(bot.modelSelection) : null},
          ${bot.projectId}, ${bot.cwd}, ${bot.runtimeMode}, ${encodeJson(bot.enabledSkills)},
          ${bot.status}, ${bot.lastError}, ${bot.createdAt}, ${bot.updatedAt}
        )
        ON CONFLICT(id) DO UPDATE SET
          slug = excluded.slug,
          name = excluded.name,
          title = excluded.title,
          avatar = excluded.avatar,
          accent_color = excluded.accent_color,
          role = excluded.role,
          system_prompt = excluded.system_prompt,
          model_selection_json = excluded.model_selection_json,
          project_id = excluded.project_id,
          cwd = excluded.cwd,
          runtime_mode = excluded.runtime_mode,
          enabled_skills_json = excluded.enabled_skills_json,
          status = excluded.status,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at
      `.pipe(Effect.asVoid, Effect.orDie);
    });

    const updateBotStatusColumns = Effect.fn("BotWorkbenchStore.updateBotStatusColumns")(
      function* (input: {
        readonly botId: BotId;
        readonly status: BotProfile["status"];
        readonly lastError: string | null;
        readonly updatedAt: string;
      }) {
        const rows = yield* sql<BotProfileRow>`
          UPDATE bot_profiles
          SET status = ${input.status},
              last_error = ${input.lastError},
              updated_at = ${input.updatedAt}
          WHERE id = ${input.botId}
          RETURNING *
        `.pipe(Effect.orDie);
        return rows[0] ? rowToBot(rows[0]) : null;
      },
    );

    const deleteBot = Effect.fn("BotWorkbenchStore.deleteBot")(function* (botId: BotId) {
      yield* Effect.all([
        sql`DELETE FROM bot_profiles WHERE id = ${botId}`,
        sql`DELETE FROM bot_memories WHERE scope_kind = 'bot' AND scope_target_id = ${botId}`,
      ]).pipe(Effect.asVoid, Effect.orDie);
    });

    const getRoom = Effect.fn("BotWorkbenchStore.getRoom")(function* (roomId: BotRoomId) {
      const rows = yield* sql<BotRoomRow>`
        SELECT * FROM bot_rooms WHERE id = ${roomId} LIMIT 1
      `.pipe(Effect.orDie);
      return rows[0] ? rowToRoom(rows[0]) : null;
    });

    const upsertRoom = Effect.fn("BotWorkbenchStore.upsertRoom")(function* (room: BotRoom) {
      yield* sql`
        INSERT INTO bot_rooms (
          id, kind, name, description, avatar, admin_bot_id, member_bot_ids_json,
          max_handoff_depth, linked_thread_id, last_message_at, created_at, updated_at
        ) VALUES (
          ${room.id}, ${room.kind}, ${room.name}, ${room.description}, ${room.avatar},
          ${room.adminBotId}, ${encodeJson(room.memberBotIds)}, ${room.maxHandoffDepth},
          ${room.linkedThreadId}, ${room.lastMessageAt}, ${room.createdAt}, ${room.updatedAt}
        )
        ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind,
          name = excluded.name,
          description = excluded.description,
          avatar = excluded.avatar,
          admin_bot_id = excluded.admin_bot_id,
          member_bot_ids_json = excluded.member_bot_ids_json,
          max_handoff_depth = excluded.max_handoff_depth,
          linked_thread_id = excluded.linked_thread_id,
          last_message_at = excluded.last_message_at,
          updated_at = excluded.updated_at
      `.pipe(Effect.asVoid, Effect.orDie);
    });

    const touchRoomLastMessageAt = Effect.fn("BotWorkbenchStore.touchRoomLastMessageAt")(
      function* (input: { readonly roomId: BotRoomId; readonly timestamp: string }) {
        const rows = yield* sql<BotRoomRow>`
          UPDATE bot_rooms
          SET last_message_at = ${input.timestamp},
              updated_at = ${input.timestamp}
          WHERE id = ${input.roomId}
          RETURNING *
        `.pipe(Effect.orDie);
        return rows[0] ? rowToRoom(rows[0]) : null;
      },
    );

    const deleteRoom = Effect.fn("BotWorkbenchStore.deleteRoom")(function* (roomId: BotRoomId) {
      yield* Effect.all([
        sql`DELETE FROM bot_rooms WHERE id = ${roomId}`,
        sql`DELETE FROM bot_messages WHERE room_id = ${roomId}`,
        sql`DELETE FROM bot_memories WHERE scope_kind = 'group' AND scope_target_id = ${roomId}`,
        sql`DELETE FROM bot_goals WHERE room_id = ${roomId}`,
        sql`DELETE FROM bot_routines WHERE room_id = ${roomId}`,
      ]).pipe(Effect.asVoid, Effect.orDie);
    });

    const listMessages = Effect.fn("BotWorkbenchStore.listMessages")(function* (
      roomId: BotRoomId,
      limit: number,
    ) {
      const rows = yield* sql<BotMessageRow>`
        SELECT * FROM (
          SELECT * FROM bot_messages
          WHERE room_id = ${roomId}
          ORDER BY created_at DESC
          LIMIT ${limit}
        ) sub
        ORDER BY created_at ASC
      `.pipe(Effect.orDie);
      return rows.map(rowToMessage);
    });

    const upsertMessage = Effect.fn("BotWorkbenchStore.upsertMessage")(function* (
      message: BotMessage,
    ) {
      yield* sql`
        INSERT INTO bot_messages (
          id, room_id, sender_json, text, reasoning, status, mentions_json,
          handoff_from_bot_id, handoff_depth, error_message, created_at, updated_at
        ) VALUES (
          ${message.id}, ${message.roomId}, ${encodeJson(message.sender)},
          ${message.text}, ${message.reasoning ?? null}, ${message.status},
          ${encodeJson(message.mentions)}, ${message.handoffFromBotId},
          ${message.handoffDepth}, ${message.errorMessage}, ${message.createdAt}, ${message.updatedAt}
        )
        ON CONFLICT(id) DO UPDATE SET
          text = excluded.text,
          reasoning = excluded.reasoning,
          status = excluded.status,
          mentions_json = excluded.mentions_json,
          error_message = excluded.error_message,
          updated_at = excluded.updated_at
      `.pipe(Effect.asVoid, Effect.orDie);
    });

    const upsertMemory = Effect.fn("BotWorkbenchStore.upsertMemory")(function* (
      memory: BotMemoryEntry,
    ) {
      const targetId =
        memory.scope.kind === "bot"
          ? memory.scope.botId
          : memory.scope.kind === "group"
            ? memory.scope.roomId
            : null;
      yield* sql`
        INSERT INTO bot_memories (
          id, scope_kind, scope_target_id, title, content, pinned, source, created_at, updated_at
        ) VALUES (
          ${memory.id}, ${memory.scope.kind}, ${targetId}, ${memory.title}, ${memory.content},
          ${memory.pinned ? 1 : 0}, ${memory.source}, ${memory.createdAt}, ${memory.updatedAt}
        )
        ON CONFLICT(id) DO UPDATE SET
          scope_kind = excluded.scope_kind,
          scope_target_id = excluded.scope_target_id,
          title = excluded.title,
          content = excluded.content,
          pinned = excluded.pinned,
          source = excluded.source,
          updated_at = excluded.updated_at
      `.pipe(Effect.asVoid, Effect.orDie);
    });

    const deleteMemory = Effect.fn("BotWorkbenchStore.deleteMemory")(function* (
      memoryId: BotMemoryId,
    ) {
      yield* sql`DELETE FROM bot_memories WHERE id = ${memoryId}`.pipe(Effect.asVoid, Effect.orDie);
    });

    const upsertGoal = Effect.fn("BotWorkbenchStore.upsertGoal")(function* (goal: BotGoal) {
      yield* sql`
        INSERT INTO bot_goals (
          id, room_id, title, description, status, stages_json, created_at, updated_at
        ) VALUES (
          ${goal.id}, ${goal.roomId}, ${goal.title}, ${goal.description},
          ${goal.status}, ${encodeJson(goal.stages)}, ${goal.createdAt}, ${goal.updatedAt}
        )
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          description = excluded.description,
          status = excluded.status,
          stages_json = excluded.stages_json,
          updated_at = excluded.updated_at
      `.pipe(Effect.asVoid, Effect.orDie);
    });

    const deleteGoal = Effect.fn("BotWorkbenchStore.deleteGoal")(function* (goalId: BotGoalId) {
      yield* sql`DELETE FROM bot_goals WHERE id = ${goalId}`.pipe(Effect.asVoid, Effect.orDie);
    });

    const upsertRoutine = Effect.fn("BotWorkbenchStore.upsertRoutine")(function* (
      routine: BotRoutine,
    ) {
      yield* sql`
        INSERT INTO bot_routines (
          id, name, room_id, target_bot_id, prompt, schedule_json, enabled,
          last_run_at, next_run_at, last_status, last_error, created_at, updated_at
        ) VALUES (
          ${routine.id}, ${routine.name}, ${routine.roomId}, ${routine.targetBotId},
          ${routine.prompt}, ${encodeJson(routine.schedule)}, ${routine.enabled ? 1 : 0},
          ${routine.lastRunAt}, ${routine.nextRunAt}, ${routine.lastStatus}, ${routine.lastError},
          ${routine.createdAt}, ${routine.updatedAt}
        )
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          room_id = excluded.room_id,
          target_bot_id = excluded.target_bot_id,
          prompt = excluded.prompt,
          schedule_json = excluded.schedule_json,
          enabled = excluded.enabled,
          last_run_at = excluded.last_run_at,
          next_run_at = excluded.next_run_at,
          last_status = excluded.last_status,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at
      `.pipe(Effect.asVoid, Effect.orDie);
    });

    const settleOrphanedStreamingMessages = Effect.fn(
      "BotWorkbenchStore.settleOrphanedStreamingMessages",
    )(
      function* (updatedAt: string) {
        yield* sql`
          UPDATE bot_messages
          SET status = 'interrupted',
              error_message = COALESCE(error_message, 'Interrupted by server restart.'),
              updated_at = ${updatedAt}
          WHERE status = 'streaming'
        `;
        yield* sql`
          UPDATE bot_profiles
          SET status = 'idle',
              updated_at = ${updatedAt}
          WHERE status = 'working'
        `;
      },
      Effect.asVoid,
      Effect.orDie,
    );

    const getRoutine = Effect.fn("BotWorkbenchStore.getRoutine")(function* (
      routineId: BotRoutineId,
    ) {
      const rows = yield* sql<BotRoutineRow>`
        SELECT * FROM bot_routines WHERE id = ${routineId} LIMIT 1
      `.pipe(Effect.orDie);
      return rows[0] ? rowToRoutine(rows[0]) : null;
    });

    const claimDueRoutine = Effect.fn("BotWorkbenchStore.claimDueRoutine")(
      function* (input: {
        readonly routineId: BotRoutineId;
        readonly expectedNextRunAt: string | null;
        readonly nextRunAt: string | null;
        readonly ranAt: string;
        readonly updatedAt: string;
      }) {
        const rows =
          input.expectedNextRunAt === null
            ? yield* sql<{ readonly id: string }>`
                UPDATE bot_routines
                SET last_run_at = ${input.ranAt},
                    next_run_at = ${input.nextRunAt},
                    updated_at = ${input.updatedAt}
                WHERE id = ${input.routineId}
                  AND enabled = 1
                  AND next_run_at IS NULL
                RETURNING id
              `
            : yield* sql<{ readonly id: string }>`
                UPDATE bot_routines
                SET last_run_at = ${input.ranAt},
                    next_run_at = ${input.nextRunAt},
                    updated_at = ${input.updatedAt}
                WHERE id = ${input.routineId}
                  AND enabled = 1
                  AND next_run_at = ${input.expectedNextRunAt}
                RETURNING id
              `;
        return rows.length > 0;
      },
      Effect.orDie,
    );

    const recordRoutineOutcome = Effect.fn("BotWorkbenchStore.recordRoutineOutcome")(
      function* (input: {
        readonly routineId: BotRoutineId;
        readonly lastRunAt: string;
        readonly nextRunAt?: string | null;
        readonly lastStatus: "ok" | "error";
        readonly lastError: string | null;
        readonly updatedAt: string;
      }) {
        const rows =
          input.nextRunAt !== undefined
            ? yield* sql<BotRoutineRow>`
                UPDATE bot_routines
                SET last_run_at = ${input.lastRunAt},
                    next_run_at = CASE WHEN enabled = 1 THEN ${input.nextRunAt} ELSE next_run_at END,
                    last_status = ${input.lastStatus},
                    last_error = ${input.lastError},
                    updated_at = ${input.updatedAt}
                WHERE id = ${input.routineId}
                RETURNING *
              `
            : yield* sql<BotRoutineRow>`
                UPDATE bot_routines
                SET last_run_at = ${input.lastRunAt},
                    last_status = ${input.lastStatus},
                    last_error = ${input.lastError},
                    updated_at = ${input.updatedAt}
                WHERE id = ${input.routineId}
                RETURNING *
              `;
        return rows[0] ? rowToRoutine(rows[0]) : null;
      },
      Effect.orDie,
    );

    const deleteRoutine = Effect.fn("BotWorkbenchStore.deleteRoutine")(function* (
      routineId: BotRoutineId,
    ) {
      yield* sql`DELETE FROM bot_routines WHERE id = ${routineId}`.pipe(
        Effect.asVoid,
        Effect.orDie,
      );
    });

    return {
      getMeta,
      setMeta,
      listBots: sql<BotProfileRow>`
        SELECT * FROM bot_profiles ORDER BY CASE role WHEN 'chief' THEN 0 ELSE 1 END, created_at ASC
      `.pipe(
        Effect.map((rows) => rows.map(rowToBot)),
        Effect.orDie,
      ),
      upsertBot,
      updateBotStatusColumns,
      deleteBot,
      listRooms: sql<BotRoomRow>`
        SELECT * FROM bot_rooms
        ORDER BY CASE kind WHEN 'group' THEN 0 ELSE 1 END, COALESCE(last_message_at, updated_at) DESC
      `.pipe(
        Effect.map((rows) => rows.map(rowToRoom)),
        Effect.orDie,
      ),
      getRoom,
      upsertRoom,
      touchRoomLastMessageAt,
      deleteRoom,
      listMessages,
      upsertMessage,
      settleOrphanedStreamingMessages,
      listMemories: sql<BotMemoryRow>`
        SELECT * FROM bot_memories ORDER BY pinned DESC, updated_at DESC
      `.pipe(
        Effect.map((rows) => rows.map(rowToMemory)),
        Effect.orDie,
      ),
      upsertMemory,
      deleteMemory,
      listGoals: sql<BotGoalRow>`
        SELECT * FROM bot_goals ORDER BY updated_at DESC
      `.pipe(
        Effect.map((rows) => rows.map(rowToGoal)),
        Effect.orDie,
      ),
      upsertGoal,
      deleteGoal,
      listRoutines: sql<BotRoutineRow>`
        SELECT * FROM bot_routines ORDER BY updated_at DESC
      `.pipe(
        Effect.map((rows) => rows.map(rowToRoutine)),
        Effect.orDie,
      ),
      getRoutine,
      upsertRoutine,
      claimDueRoutine,
      recordRoutineOutcome,
      deleteRoutine,
    };
  }),
);
