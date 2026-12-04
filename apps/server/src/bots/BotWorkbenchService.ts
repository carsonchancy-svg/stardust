import {
  MAX_MESSAGE_MENTIONS,
  MAX_ROOM_ORCHESTRATION_TURNS,
  buildBotSystemPrompt,
  buildBotTurnMessages,
  computeNextRoutineRunAt,
  extractMentionSlugs,
  findBotTeamTemplate,
  isRoutineDue,
  listBotTeamTemplateSummaries,
  resolveRoomTargets,
} from "@t3tools/bot-workbench";
import {
  BotGoalId,
  BotId,
  BotMemoryId,
  BotMessageId,
  BotRoomId,
  BotRoutineId,
  BotTemplateId,
  BotWorkbenchError,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  isRuntimeModeAbove,
  managedRuntimeModeCeilingMessage,
  type BotApplyTemplateInput,
  type BotDeleteInput,
  type BotGoal,
  type BotGoalDeleteInput,
  type BotGoalUpsertInput,
  type BotMemoryDeleteInput,
  type BotMemoryEntry,
  type BotMemoryUpsertInput,
  type BotMessage,
  type BotProfile,
  type BotRoom,
  type BotRoomDeleteInput,
  type BotRoomMessagesInput,
  type BotRoomMessagesResult,
  type BotRoomUpsertInput,
  type BotRoutine,
  type BotRoutineDeleteInput,
  type BotRoutineRunNowInput,
  type BotRoutineUpsertInput,
  type BotSendMessageInput,
  type BotStopRoomInput,
  type BotUpsertInput,
  type BotWorkbenchSnapshot,
  type BotWorkbenchStreamEvent,
  type ModelSelection,
  type OrchestrationV2AppThread,
  type RuntimeMode,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { providerRuntimeMode } from "../orchestration-v2/RuntimePolicy.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import { rpcInitialItems } from "../rpcInitialItems.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotWorkbenchStore from "./BotWorkbenchStore.ts";

const SEEDED_META_KEY = "starter_team_seeded_v1";
const ROUTINE_POLL_INTERVAL = Duration.seconds(30);
const BOT_TURN_TIMEOUT = Duration.minutes(5);
const STREAM_PUBLISH_THROTTLE_MS = 80;
const SUBSCRIBER_BUFFER_CAPACITY = 256;

interface RoomRunOutcome {
  readonly completedTurns: number;
  readonly failedTurns: number;
  readonly interrupted: boolean;
  readonly lastError: string | null;
}

interface ActiveRoomRun {
  readonly runId: string;
  readonly fiber: Fiber.Fiber<void, never>;
  readonly done: Deferred.Deferred<RoomRunOutcome>;
}

function nowIso(): string {
  return DateTime.formatIso(DateTime.nowUnsafe());
}

function nowMillis(): number {
  return DateTime.toEpochMillis(DateTime.nowUnsafe());
}

// Defense-in-depth redaction so credential-like tokens never enter SQLite or stream events.
function sanitizeErrorDetail(raw: string): string {
  return raw
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}\b/gi, "Bearer [REDACTED]")
    .replace(/\b(?:sk|xai|gsk|ork|or|ant|AIza)[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_KEY]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 800);
}

function formatBotPromptForCliProvider(input: {
  readonly systemPrompt: string;
  readonly messages: ReadonlyArray<{ readonly role: string; readonly content: string }>;
}): string {
  const transcriptLines = input.messages
    .filter((m) => m.role !== "system")
    .map((m) => `${m.role === "assistant" ? "[Your previous reply]" : "[Conversation]"}\n${m.content}`);
  return [
    input.systemPrompt,
    "---",
    "# Recent Room Conversation",
    ...transcriptLines,
    "---",
    "Reply directly to the latest message above as your bot persona.",
  ].join("\n\n");
}

function isBotMemberOfRoom(room: BotRoom, botId: BotId): boolean {
  if (room.kind === "dm") {
    return room.memberBotIds.length === 1 && room.memberBotIds[0] === botId;
  }
  return room.memberBotIds.includes(botId);
}

export class BotWorkbenchService extends Context.Service<
  BotWorkbenchService,
  {
    readonly subscribe: Stream.Stream<BotWorkbenchStreamEvent>;
    readonly getSnapshot: Effect.Effect<BotWorkbenchSnapshot, BotWorkbenchError>;
    readonly upsertBot: (input: BotUpsertInput) => Effect.Effect<BotProfile, BotWorkbenchError>;
    readonly deleteBot: (input: BotDeleteInput) => Effect.Effect<void, BotWorkbenchError>;
    readonly upsertRoom: (input: BotRoomUpsertInput) => Effect.Effect<BotRoom, BotWorkbenchError>;
    readonly deleteRoom: (input: BotRoomDeleteInput) => Effect.Effect<void, BotWorkbenchError>;
    readonly getMessages: (
      input: BotRoomMessagesInput,
    ) => Effect.Effect<BotRoomMessagesResult, BotWorkbenchError>;
    readonly sendMessage: (
      input: BotSendMessageInput,
    ) => Effect.Effect<BotMessage, BotWorkbenchError>;
    readonly stopRoom: (input: BotStopRoomInput) => Effect.Effect<void, BotWorkbenchError>;
    readonly upsertMemory: (
      input: BotMemoryUpsertInput,
    ) => Effect.Effect<BotMemoryEntry, BotWorkbenchError>;
    readonly deleteMemory: (input: BotMemoryDeleteInput) => Effect.Effect<void, BotWorkbenchError>;
    readonly upsertGoal: (input: BotGoalUpsertInput) => Effect.Effect<BotGoal, BotWorkbenchError>;
    readonly deleteGoal: (input: BotGoalDeleteInput) => Effect.Effect<void, BotWorkbenchError>;
    readonly upsertRoutine: (
      input: BotRoutineUpsertInput,
    ) => Effect.Effect<BotRoutine, BotWorkbenchError>;
    readonly deleteRoutine: (input: BotRoutineDeleteInput) => Effect.Effect<void, BotWorkbenchError>;
    readonly runRoutineNow: (
      input: BotRoutineRunNowInput,
    ) => Effect.Effect<BotRoutine, BotWorkbenchError>;
    readonly applyTemplate: (
      input: BotApplyTemplateInput,
    ) => Effect.Effect<BotWorkbenchSnapshot, BotWorkbenchError>;
  }
>()("t3/bots/BotWorkbenchService") {}

export const layer = Layer.effect(
  BotWorkbenchService,
  Effect.gen(function* () {
    const store = yield* BotWorkbenchStore.BotWorkbenchStore;
    const providerRegistry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    const serverSettingsOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    const random = yield* SecureRandom.SecureRandom;
    const scope = yield* Effect.scope;
    const eventsPubSub = yield* Effect.acquireRelease(
      PubSub.unbounded<BotWorkbenchStreamEvent>(),
      PubSub.shutdown,
    );
    const activeRunsRef = yield* Ref.make<ReadonlyMap<BotRoomId, ActiveRoomRun>>(new Map());
    const roomLocks = new Map<BotRoomId, Semaphore.Semaphore>();

    const getRoomLock = (roomId: BotRoomId): Semaphore.Semaphore => {
      let lock = roomLocks.get(roomId);
      if (!lock) {
        lock = Semaphore.makeUnsafe(1);
        roomLocks.set(roomId, lock);
      }
      return lock;
    };

    const withRoomLock = <A, E, R>(roomId: BotRoomId, effect: Effect.Effect<A, E, R>) =>
      getRoomLock(roomId).withPermits(1)(effect);

    const makeId = Effect.fn("BotWorkbenchService.makeId")(function* (prefix: string) {
      const uuid = yield* random.uuidV4();
      return `${prefix}_${uuid.replaceAll("-", "").slice(0, 16)}`;
    });

    const publish = (event: BotWorkbenchStreamEvent) =>
      PubSub.publish(eventsPubSub, event).pipe(Effect.asVoid);

    const managedRuntimeCeiling = () => {
      if (Option.isNone(serverSettingsOption)) return undefined;
      const managedPolicy = serverSettingsOption.value.managedPolicy;
      const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
      if (!managedPolicy || !maxRuntimeMode) return undefined;
      return {
        organization: managedPolicy.organization,
        maxRuntimeMode,
      };
    };

    const assertRuntimeModeWithinCeiling = (
      runtimeMode: RuntimeMode,
    ): Effect.Effect<void, BotWorkbenchError> => {
      const ceiling = managedRuntimeCeiling();
      if (ceiling && isRuntimeModeAbove(runtimeMode, ceiling.maxRuntimeMode)) {
        return Effect.fail(
          new BotWorkbenchError({
            code: "validation",
            detail: managedRuntimeModeCeilingMessage(ceiling.organization, ceiling.maxRuntimeMode),
          }),
        );
      }
      return Effect.void;
    };

    yield* store.settleOrphanedStreamingMessages(nowIso());

    const readSnapshot = Effect.gen(function* () {
      const [bots, rooms, memories, goals, routines, activeRuns] = yield* Effect.all([
        store.listBots,
        store.listRooms,
        store.listMemories,
        store.listGoals,
        store.listRoutines,
        Ref.get(activeRunsRef),
      ]);
      return {
        bots,
        rooms,
        memories,
        goals,
        routines,
        templates: listBotTeamTemplateSummaries(),
        activeRoomIds: Array.from(activeRuns.keys()),
      } satisfies BotWorkbenchSnapshot;
    });

    const resolveProviderForBot = Effect.fn("BotWorkbenchService.resolveProviderForBot")(function* (
      bot: BotProfile,
    ): Effect.fn.Return<
      {
        readonly instance: ProviderInstance;
        readonly modelSelection: ModelSelection;
        readonly supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined;
      },
      BotWorkbenchError
    > {
      const instances = yield* providerRegistry.listInstances;
      const enabledInstances = instances.filter((inst) => inst.enabled);

      const pickModelForInstance = Effect.fnUntraced(function* (
        inst: ProviderInstance,
        requestedModel?: string,
      ) {
        const snapshot = yield* inst.snapshot.getSnapshot;
        if (requestedModel && requestedModel.trim().length > 0) {
          return {
            modelSelection: {
              instanceId: inst.instanceId,
              model: requestedModel,
            } satisfies ModelSelection,
            supportedRuntimeModes: snapshot.supportedRuntimeModes,
          };
        }
        const firstModel = snapshot.models[0]?.slug ?? "default";
        return {
          modelSelection: {
            instanceId: inst.instanceId,
            model: firstModel,
          } satisfies ModelSelection,
          supportedRuntimeModes: snapshot.supportedRuntimeModes,
        };
      });

      if (bot.modelSelection) {
        const matched = enabledInstances.find(
          (inst) => inst.instanceId === bot.modelSelection?.instanceId,
        );
        if (matched) {
          const snapshot = yield* matched.snapshot.getSnapshot;
          return {
            instance: matched,
            modelSelection: bot.modelSelection,
            supportedRuntimeModes: snapshot.supportedRuntimeModes,
          };
        }
        const anyMatched = instances.find(
          (inst) => inst.instanceId === bot.modelSelection?.instanceId,
        );
        if (anyMatched) {
          return yield* new BotWorkbenchError({
            code: "provider_unavailable",
            detail: `Bot @${bot.slug} provider (${anyMatched.displayName ?? anyMatched.instanceId}) is currently disabled. Enable it in Settings -> Providers or switch models.`,
          });
        }
      }

      const driverPriority = new Map<string, number>([
        ["antigravity", 0],
        ["codex", 1],
        ["claudeAgent", 2],
        ["deepseek", 3],
        ["grok", 4],
      ]);
      const candidates = [...enabledInstances].toSorted((a, b) => {
        const rankA = driverPriority.get(a.driverKind) ?? 10;
        const rankB = driverPriority.get(b.driverKind) ?? 10;
        return rankA - rankB;
      });

      for (const inst of candidates) {
        const snapshot = yield* inst.snapshot.getSnapshot;
        if (snapshot.status === "ready") {
          const picked = yield* pickModelForInstance(inst);
          return {
            instance: inst,
            modelSelection: picked.modelSelection,
            supportedRuntimeModes: picked.supportedRuntimeModes,
          };
        }
      }

      if (candidates[0]) {
        const picked = yield* pickModelForInstance(candidates[0]);
        return {
          instance: candidates[0],
          modelSelection: picked.modelSelection,
          supportedRuntimeModes: picked.supportedRuntimeModes,
        };
      }

      return yield* new BotWorkbenchError({
        code: "provider_unavailable",
        detail:
          "No enabled model provider is available. Enable DeepSeek / API or any local CLI agent in Settings -> Providers.",
      });
    });

    const updateBotStatus = Effect.fn("BotWorkbenchService.updateBotStatus")(function* (
      botId: BotId,
      status: BotProfile["status"],
      lastError: string | null = null,
    ) {
      const safeError = lastError ? sanitizeErrorDetail(lastError) : null;
      const updated = yield* store.updateBotStatusColumns({
        botId,
        status,
        lastError: safeError,
        updatedAt: nowIso(),
      });
      if (updated) {
        yield* publish({ type: "bot.upserted", bot: updated });
      }
    });

    const touchRoomActivity = Effect.fn("BotWorkbenchService.touchRoomActivity")(function* (
      roomId: BotRoomId,
      timestamp: string,
    ) {
      const updated = yield* store.touchRoomLastMessageAt({ roomId, timestamp });
      if (updated) {
        yield* publish({ type: "room.upserted", room: updated });
      }
      return updated;
    });

    const executeSingleBotTurn = Effect.fn("BotWorkbenchService.executeSingleBotTurn")(function* (
      input: {
        readonly room: BotRoom;
        readonly bot: BotProfile;
        readonly handoffFromBotId: BotId | null;
        readonly handoffDepth: number;
      },
    ): Effect.fn.Return<{ readonly reply: BotMessage | null; readonly error: string | null }> {
      if (!isBotMemberOfRoom(input.room, input.bot.id)) {
        return { reply: null, error: "Bot is no longer a member of this room." };
      }

      const createdAt = nowIso();
      const messageId = BotMessageId.make(yield* makeId("bmsg"));

      const ceilingCheck = yield* assertRuntimeModeWithinCeiling(input.bot.runtimeMode).pipe(
        Effect.result,
      );
      if (ceilingCheck._tag === "Failure") {
        const detail = sanitizeErrorDetail(ceilingCheck.failure.detail);
        const errMessage: BotMessage = {
          id: messageId,
          roomId: input.room.id,
          sender: {
            kind: "bot",
            botId: input.bot.id,
            botSlug: input.bot.slug,
            botName: input.bot.name,
          },
          text: "",
          status: "error",
          mentions: [],
          handoffFromBotId: input.handoffFromBotId,
          handoffDepth: input.handoffDepth,
          errorMessage: detail,
          createdAt,
          updatedAt: nowIso(),
        };
        yield* store.upsertMessage(errMessage);
        yield* publish({ type: "message.upserted", message: errMessage });
        yield* updateBotStatus(input.bot.id, "error", detail);
        return { reply: null, error: detail };
      }

      const resolvedResult = yield* resolveProviderForBot(input.bot).pipe(Effect.result);
      if (resolvedResult._tag === "Failure") {
        const detail = sanitizeErrorDetail(resolvedResult.failure.detail);
        const errMessage: BotMessage = {
          id: messageId,
          roomId: input.room.id,
          sender: {
            kind: "bot",
            botId: input.bot.id,
            botSlug: input.bot.slug,
            botName: input.bot.name,
          },
          text: "",
          status: "error",
          mentions: [],
          handoffFromBotId: input.handoffFromBotId,
          handoffDepth: input.handoffDepth,
          errorMessage: detail,
          createdAt,
          updatedAt: nowIso(),
        };
        yield* store.upsertMessage(errMessage);
        yield* publish({ type: "message.upserted", message: errMessage });
        yield* updateBotStatus(input.bot.id, "error", detail);
        return { reply: null, error: detail };
      }

      const { instance, modelSelection, supportedRuntimeModes } = resolvedResult.success;
      const modelLabel = `${instance.displayName ?? instance.instanceId} · ${modelSelection.model}`;

      const streamingMessage: BotMessage = {
        id: messageId,
        roomId: input.room.id,
        sender: {
          kind: "bot",
          botId: input.bot.id,
          botSlug: input.bot.slug,
          botName: input.bot.name,
          modelLabel,
        },
        text: "",
        status: "streaming",
        mentions: [],
        handoffFromBotId: input.handoffFromBotId,
        handoffDepth: input.handoffDepth,
        errorMessage: null,
        createdAt,
        updatedAt: createdAt,
      };

      let streamedText = "";
      let streamedReasoning = "";
      let persistedStreaming = false;
      let finalized = false;

      // Keep streaming insertion and final settlement inside one uninterruptible lifecycle so no message is left streaming.
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          yield* store.upsertMessage(streamingMessage);
          persistedStreaming = true;
          yield* publish({ type: "message.upserted", message: streamingMessage });
          yield* updateBotStatus(input.bot.id, "working", null);

          const [bots, memories, goals, recentMessages] = yield* restore(
            Effect.all([
              store.listBots,
              store.listMemories,
              store.listGoals,
              store.listMessages(input.room.id, 40),
            ]),
          );
          const botsById = new Map<BotId, BotProfile>(bots.map((b) => [b.id, b]));
          const systemPrompt = buildBotSystemPrompt({
            bot: input.bot,
            room: input.room,
            botsById,
            memories,
            goals,
          });
          const turnMessages = buildBotTurnMessages({
            bot: input.bot,
            room: input.room,
            botsById,
            memories,
            goals,
            recentMessages: recentMessages.filter((m) => m.id !== messageId),
          });

          const ceiling = managedRuntimeCeiling();
          const effectiveRuntimeMode = providerRuntimeMode(
            input.bot.runtimeMode,
            supportedRuntimeModes,
          );

          const runResult = yield* restore(
            Effect.scoped(
              Effect.gen(function* () {
                const nowUtc = yield* DateTime.now;
                const syntheticThreadId = ThreadId.make(yield* makeId("bthread"));
                const syntheticSessionId = ProviderSessionId.make(yield* makeId("bsess"));
                const syntheticRunId = RunId.make(yield* makeId("brun"));
                const syntheticAttemptId = RunAttemptId.make(yield* makeId("batt"));
                const syntheticNodeId = NodeId.make(yield* makeId("bnode"));
                const syntheticMsgId = MessageId.make(yield* makeId("binmsg"));
                const cwd = input.bot.cwd ?? process.cwd();

                const runtimePolicy = {
                  runtimeMode: effectiveRuntimeMode,
                  interactionMode: "default" as const,
                  cwd,
                  ...(ceiling ? { maxRuntimeMode: ceiling.maxRuntimeMode } : {}),
                };

                const session = yield* instance.orchestrationAdapter.openSession({
                  threadId: syntheticThreadId,
                  providerSessionId: syntheticSessionId,
                  modelSelection,
                  runtimePolicy,
                });

                const providerThread = yield* session.ensureThread({
                  threadId: syntheticThreadId,
                  title: `${input.room.name} - ${input.bot.name}`,
                  modelSelection,
                  runtimePolicy,
                  providerSessionId: syntheticSessionId,
                });

                const appThread: OrchestrationV2AppThread = {
                  id: syntheticThreadId,
                  projectId: input.bot.projectId ?? ProjectId.make("bot-workbench"),
                  title: `${input.room.name} - ${input.bot.name}`,
                  providerInstanceId: instance.instanceId,
                  modelSelection,
                  runtimeMode: effectiveRuntimeMode,
                  interactionMode: "default",
                  branch: null,
                  worktreePath: null,
                  activeProviderThreadId: providerThread.id,
                  lineage: {
                    parentThreadId: null,
                    relationshipToParent: null,
                    rootThreadId: syntheticThreadId,
                  },
                  forkedFrom: null,
                  createdBy: "system",
                  creationSource: "server",
                  createdAt: nowUtc,
                  updatedAt: nowUtc,
                  settledOverride: null,
                  settledAt: null,
                  lastVisitedAt: null,
                  archivedAt: null,
                  deletedAt: null,
                };

                let userTurnText: string;
                let appContext:
                  | ReadonlyArray<{ readonly key: string; readonly text: string }>
                  | undefined;

                if (instance.driverKind === "deepseek" && session.injectHistory) {
                  const priorHistory = turnMessages.slice(1, -1);
                  const lastMsg = turnMessages.at(-1);
                  if (priorHistory.length > 0) {
                    yield* session.injectHistory({
                      providerThread,
                      context: "",
                      messages: priorHistory.map((m, idx) => ({
                        role: m.role === "assistant" ? "assistant" : "user",
                        text: m.content,
                        threadId: syntheticThreadId,
                        runId: null,
                        itemId: `bhist_${idx}` as never,
                        providerThreadId: providerThread.id,
                        status: "completed",
                        kind: m.role === "assistant" ? "assistant_message" : "user_message",
                      })),
                    });
                  }
                  appContext = [{ key: "bot_system_prompt", text: systemPrompt }];
                  userTurnText = lastMsg?.content ?? "Continue.";
                } else {
                  userTurnText = formatBotPromptForCliProvider({
                    systemPrompt,
                    messages: turnMessages,
                  });
                }

                const turnOutcome: {
                  status: "completed" | "interrupted" | "error";
                  error: string | null;
                } = {
                  status: "completed",
                  error: null,
                };
                let activeProviderTurnId: ProviderTurnId | null = null;
                let lastStreamPublishMs = 0;
                const handledRequestIds = new Set<string>();

                const publishStreamingThrottled = Effect.suspend(() => {
                  const currentMs = nowMillis();
                  if (currentMs - lastStreamPublishMs < STREAM_PUBLISH_THROTTLE_MS) {
                    return Effect.void;
                  }
                  lastStreamPublishMs = currentMs;
                  const chunkMsg: BotMessage = {
                    ...streamingMessage,
                    text: streamedText,
                    ...(streamedReasoning.length > 0 ? { reasoning: streamedReasoning } : {}),
                    updatedAt: nowIso(),
                  };
                  return publish({ type: "message.upserted", message: chunkMsg });
                });

                const collectorFiber = yield* Effect.forkChild(
                  session.events.pipe(
                    Stream.takeUntil((event) => event.type === "turn.terminal"),
                    Stream.runForEach((event) =>
                      Effect.gen(function* () {
                        if (event.type === "provider_turn.updated") {
                          activeProviderTurnId = event.providerTurn.id;
                          return;
                        }
                        if (
                          event.type === "runtime_request.updated" &&
                          event.runtimeRequest.status === "pending" &&
                          !handledRequestIds.has(String(event.runtimeRequest.id))
                        ) {
                          handledRequestIds.add(String(event.runtimeRequest.id));
                          yield* session
                            .respondToRuntimeRequest(
                              event.runtimeRequest.kind === "user_input"
                                ? {
                                    requestId: event.runtimeRequest.id,
                                    decision: "cancel",
                                    answers: {},
                                  }
                                : {
                                    requestId: event.runtimeRequest.id,
                                    decision: "decline",
                                    feedback:
                                      "Unattended Bot Workbench turns cannot pause for interactive approvals.",
                                  },
                            )
                            .pipe(Effect.ignore);
                          if (turnOutcome.error === null) {
                            turnOutcome.status = "error";
                            turnOutcome.error =
                              "Bot requested manual approval in an unattended room. Lower tool scope or adjust the bot runtime mode.";
                          }
                          return;
                        }
                        if (event.type === "turn_item.updated") {
                          if (event.turnItem.type === "reasoning") {
                            streamedReasoning = event.turnItem.text;
                          } else if (event.turnItem.type === "assistant_message") {
                            streamedText = event.turnItem.text;
                          }
                          yield* publishStreamingThrottled;
                          return;
                        }
                        if (event.type === "message.updated" && event.message.role === "assistant") {
                          streamedText = event.message.text;
                          yield* publishStreamingThrottled;
                          return;
                        }
                        if (event.type === "turn.terminal") {
                          if (event.status === "failed") {
                            turnOutcome.status = "error";
                            turnOutcome.error = sanitizeErrorDetail(event.failure.message);
                          } else if (
                            event.status === "interrupted" ||
                            event.status === "cancelled"
                          ) {
                            turnOutcome.status = "interrupted";
                          } else if (turnOutcome.status !== "error") {
                            turnOutcome.status = "completed";
                          }
                        }
                      }),
                    ),
                  ),
                );

                yield* session.startTurn({
                  appThread,
                  threadId: syntheticThreadId,
                  runId: syntheticRunId,
                  runOrdinal: 1,
                  providerTurnOrdinal: 1,
                  attemptId: syntheticAttemptId,
                  rootNodeId: syntheticNodeId,
                  providerThread,
                  message: {
                    messageId: syntheticMsgId,
                    text: userTurnText,
                    attachments: [],
                    createdBy: "user",
                    creationSource: "server",
                  },
                  modelSelection,
                  runtimePolicy,
                  ...(appContext ? { appContext } : {}),
                });

                const joined = yield* Fiber.join(collectorFiber).pipe(
                  Effect.timeoutOption(BOT_TURN_TIMEOUT),
                  Effect.onInterrupt(() =>
                    activeProviderTurnId
                      ? session
                          .interruptTurn({
                            providerThread,
                            providerTurnId: activeProviderTurnId,
                          })
                          .pipe(Effect.ignore)
                      : Effect.void,
                  ),
                );

                if (Option.isNone(joined)) {
                  if (activeProviderTurnId) {
                    yield* session
                      .interruptTurn({
                        providerThread,
                        providerTurnId: activeProviderTurnId,
                      })
                      .pipe(Effect.ignore);
                  }
                  yield* Fiber.interrupt(collectorFiber).pipe(Effect.ignore);
                  turnOutcome.status = "error";
                  turnOutcome.error = "Bot turn timed out waiting for a provider response.";
                }

                return {
                  text: streamedText,
                  reasoning: streamedReasoning,
                  status: turnOutcome.status,
                  errorMessage: turnOutcome.error,
                };
              }),
            ),
          ).pipe(Effect.result);

          const finishedAt = nowIso();
          if (runResult._tag === "Failure") {
            const rawDetail =
              runResult.failure instanceof Error
                ? runResult.failure.message
                : String(runResult.failure);
            const detail = sanitizeErrorDetail(rawDetail || "Bot execution failed.");
            const failedMsg: BotMessage = {
              ...streamingMessage,
              text: streamedText,
              ...(streamedReasoning.length > 0 ? { reasoning: streamedReasoning } : {}),
              status: "error",
              errorMessage: detail,
              updatedAt: finishedAt,
            };
            yield* store.upsertMessage(failedMsg);
            finalized = true;
            yield* publish({ type: "message.upserted", message: failedMsg });
            yield* updateBotStatus(input.bot.id, "error", detail);
            return { reply: null, error: detail };
          }

          const outcome = runResult.success;
          const memberSlugs = new Set(
            input.room.memberBotIds
              .map((id) => botsById.get(id)?.slug)
              .filter((slug): slug is BotProfile["slug"] => slug !== undefined),
          );
          const memberSlugByLower = new Map(
            Array.from(memberSlugs).map((slug) => [slug.toLowerCase(), slug] as const),
          );
          const finalMentions = extractMentionSlugs(outcome.text)
            .map((raw) => memberSlugByLower.get(raw))
            .filter((slug): slug is BotProfile["slug"] => slug !== undefined)
            .slice(0, MAX_MESSAGE_MENTIONS);

          const safeError = outcome.errorMessage ? sanitizeErrorDetail(outcome.errorMessage) : null;
          const finalMsg: BotMessage = {
            ...streamingMessage,
            text: outcome.text,
            ...(outcome.reasoning.length > 0 ? { reasoning: outcome.reasoning } : {}),
            status: outcome.status,
            mentions: finalMentions,
            errorMessage: safeError,
            updatedAt: finishedAt,
          };
          yield* store.upsertMessage(finalMsg);
          finalized = true;
          yield* publish({ type: "message.upserted", message: finalMsg });
          yield* touchRoomActivity(input.room.id, finishedAt);
          yield* updateBotStatus(
            input.bot.id,
            outcome.status === "error" ? "error" : "idle",
            safeError,
          );

          return {
            reply: finalMsg.status === "completed" ? finalMsg : null,
            error: finalMsg.status === "error" ? (safeError ?? "Bot turn failed.") : null,
          };
        }).pipe(
          Effect.onExit((exit) => {
            if (!persistedStreaming || finalized) return Effect.void;
            const interrupted = Exit.isFailure(exit);
            const settledAt = nowIso();
            const settledMsg: BotMessage = {
              ...streamingMessage,
              text: streamedText,
              ...(streamedReasoning.length > 0 ? { reasoning: streamedReasoning } : {}),
              status: interrupted ? "interrupted" : "error",
              errorMessage: interrupted ? null : "Bot turn ended unexpectedly.",
              updatedAt: settledAt,
            };
            finalized = true;
            return Effect.gen(function* () {
              yield* store.upsertMessage(settledMsg);
              yield* publish({ type: "message.upserted", message: settledMsg });
              yield* updateBotStatus(input.bot.id, "idle", null);
            });
          }),
        ),
      );
    });

    const startRoomOrchestration = Effect.fn("BotWorkbenchService.startRoomOrchestration")(
      function* (input: {
        readonly roomId: BotRoomId;
        readonly initialTargets: ReadonlyArray<BotId>;
      }) {
        return yield* withRoomLock(
          input.roomId,
          Effect.gen(function* () {
            const existing = (yield* Ref.get(activeRunsRef)).get(input.roomId);
            if (existing) {
              yield* Fiber.interrupt(existing.fiber).pipe(Effect.ignore);
            }

            const runId = yield* makeId("rrun");
            const done = yield* Deferred.make<RoomRunOutcome>();

            const runWork = Effect.gen(function* () {
              yield* publish({ type: "room.activity", roomId: input.roomId, active: true });
              const queue: Array<{
                readonly botId: BotId;
                readonly handoffFromBotId: BotId | null;
                readonly handoffDepth: number;
              }> = [];
              const queuedBotIds = new Set<BotId>();
              for (const botId of input.initialTargets) {
                if (queuedBotIds.has(botId)) continue;
                queuedBotIds.add(botId);
                queue.push({ botId, handoffFromBotId: null, handoffDepth: 0 });
              }

              let completedTurns = 0;
              let failedTurns = 0;
              let lastError: string | null = null;
              let executedTurns = 0;

              while (queue.length > 0 && executedTurns < MAX_ROOM_ORCHESTRATION_TURNS) {
                const next = queue.shift()!;
                queuedBotIds.delete(next.botId);

                const [bots, latestRoom] = yield* Effect.all([
                  store.listBots,
                  store.getRoom(input.roomId),
                ]);
                const botsById = new Map<BotId, BotProfile>(bots.map((b) => [b.id, b]));
                const bot = botsById.get(next.botId);
                if (!latestRoom || !bot || bot.status === "paused") continue;
                if (!isBotMemberOfRoom(latestRoom, bot.id)) continue;

                executedTurns += 1;
                const turnResult = yield* executeSingleBotTurn({
                  room: latestRoom,
                  bot,
                  handoffFromBotId: next.handoffFromBotId,
                  handoffDepth: next.handoffDepth,
                });

                if (turnResult.reply) {
                  completedTurns += 1;
                  if (latestRoom.kind === "group") {
                    const handoff = resolveRoomTargets({
                      room: latestRoom,
                      botsById,
                      text: turnResult.reply.text,
                      senderBotId: bot.id,
                      handoffDepth: next.handoffDepth + 1,
                    });
                    for (const nextBotId of handoff.targetBotIds) {
                      if (queuedBotIds.has(nextBotId)) continue;
                      if (executedTurns + queue.length >= MAX_ROOM_ORCHESTRATION_TURNS) break;
                      queuedBotIds.add(nextBotId);
                      queue.push({
                        botId: nextBotId,
                        handoffFromBotId: bot.id,
                        handoffDepth: next.handoffDepth + 1,
                      });
                    }
                  }
                } else if (turnResult.error) {
                  failedTurns += 1;
                  lastError = turnResult.error;
                }
              }

              yield* Deferred.succeed(done, {
                completedTurns,
                failedTurns,
                interrupted: false,
                lastError,
              });
            }).pipe(
              Effect.ensuring(
                Effect.gen(function* () {
                  yield* Deferred.succeed(done, {
                    completedTurns: 0,
                    failedTurns: 0,
                    interrupted: true,
                    lastError: "Run was interrupted before completion.",
                  }).pipe(Effect.ignore);
                  let clearedCurrent = false;
                  yield* Ref.update(activeRunsRef, (map) => {
                    if (map.get(input.roomId)?.runId !== runId) return map;
                    clearedCurrent = true;
                    const next = new Map(map);
                    next.delete(input.roomId);
                    return next;
                  });
                  if (clearedCurrent) {
                    yield* publish({ type: "room.activity", roomId: input.roomId, active: false });
                  }
                }),
              ),
              Effect.ignoreCause({ log: true }),
            );

            const fiber = yield* Effect.forkIn(runWork, scope);
            yield* Ref.update(activeRunsRef, (map) => {
              const next = new Map(map);
              next.set(input.roomId, { runId, fiber, done });
              return next;
            });
            return done;
          }),
        );
      },
    );

    const ensureDmRoomForBot = Effect.fn("BotWorkbenchService.ensureDmRoomForBot")(function* (
      bot: BotProfile,
    ) {
      const rooms = yield* store.listRooms;
      const existing = rooms.find(
        (r) => r.kind === "dm" && r.memberBotIds.length === 1 && r.memberBotIds[0] === bot.id,
      );
      if (existing) {
        const synced: BotRoom = {
          ...existing,
          name: bot.name,
          avatar: bot.avatar,
          description: bot.title,
          updatedAt: nowIso(),
        };
        yield* store.upsertRoom(synced);
        yield* publish({ type: "room.upserted", room: synced });
        return synced;
      }
      const now = nowIso();
      const dmRoom: BotRoom = {
        id: BotRoomId.make(yield* makeId("broom")),
        kind: "dm",
        name: bot.name,
        description: bot.title,
        avatar: bot.avatar,
        adminBotId: bot.id,
        memberBotIds: [bot.id],
        maxHandoffDepth: 1,
        linkedThreadId: null,
        lastMessageAt: null,
        createdAt: now,
        updatedAt: now,
      };
      yield* store.upsertRoom(dmRoom);
      yield* publish({ type: "room.upserted", room: dmRoom });
      return dmRoom;
    });

    const applyTemplateImpl = Effect.fn("BotWorkbenchService.applyTemplate")(function* (
      input: BotApplyTemplateInput,
    ): Effect.fn.Return<BotWorkbenchSnapshot, BotWorkbenchError> {
      const template = findBotTeamTemplate(input.templateId);
      if (!template) {
        return yield* new BotWorkbenchError({
          code: "not_found",
          detail: `Team template not found: ${input.templateId}`,
        });
      }

      const existingBots = yield* store.listBots;
      const existingBySlug = new Map<string, BotProfile>(
        existingBots.map((b) => [b.slug.toLowerCase(), b]),
      );
      const createdBotIds: Array<BotId> = [];
      let adminBotId: BotId | null = null;
      const now = nowIso();

      for (const spec of template.bots) {
        const existing = existingBySlug.get(spec.slug.toLowerCase());
        const bot: BotProfile = existing ?? {
          id: BotId.make(yield* makeId("bot")),
          slug: spec.slug,
          name: spec.name,
          title: spec.title,
          avatar: spec.avatar,
          accentColor: spec.accentColor,
          role: spec.role,
          systemPrompt: spec.systemPrompt,
          modelSelection: null,
          projectId: null,
          cwd: null,
          runtimeMode: "approval-required",
          enabledSkills: [...spec.enabledSkills],
          status: "idle",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        };
        if (!existing) {
          yield* store.upsertBot(bot);
          yield* publish({ type: "bot.upserted", bot });
          yield* ensureDmRoomForBot(bot);
        }
        createdBotIds.push(bot.id);
        if (spec.slug === template.adminBotSlug) {
          adminBotId = bot.id;
        }
      }

      const existingRooms = yield* store.listRooms;
      let groupRoom = existingRooms.find(
        (r) => r.kind === "group" && r.name === template.groupName,
      );
      if (!groupRoom) {
        groupRoom = {
          id: BotRoomId.make(yield* makeId("broom")),
          kind: "group",
          name: template.groupName,
          description: template.groupDescription,
          avatar: template.groupAvatar,
          adminBotId: adminBotId ?? createdBotIds[0] ?? null,
          memberBotIds: createdBotIds,
          maxHandoffDepth: 3,
          linkedThreadId: null,
          lastMessageAt: null,
          createdAt: now,
          updatedAt: now,
        };
        yield* store.upsertRoom(groupRoom);
        yield* publish({ type: "room.upserted", room: groupRoom });
      }

      const existingMemories = yield* store.listMemories;
      for (const mem of template.initialTeamMemory) {
        const dup = existingMemories.some((m) => m.scope.kind === "team" && m.title === mem.title);
        if (dup) continue;
        const entry: BotMemoryEntry = {
          id: BotMemoryId.make(yield* makeId("bmem")),
          scope: { kind: "team" },
          title: mem.title,
          content: mem.content,
          pinned: mem.pinned,
          source: "user",
          createdAt: now,
          updatedAt: now,
        };
        yield* store.upsertMemory(entry);
        yield* publish({ type: "memory.upserted", memory: entry });
      }

      if (template.sampleRoutine) {
        const existingRoutines = yield* store.listRoutines;
        const hasRoutine = existingRoutines.some(
          (r) => r.roomId === groupRoom.id && r.name === template.sampleRoutine?.name,
        );
        if (!hasRoutine) {
          const schedule = {
            kind: "interval" as const,
            everyMinutes: template.sampleRoutine.everyMinutes,
          };
          const routine: BotRoutine = {
            id: BotRoutineId.make(yield* makeId("brtn")),
            name: template.sampleRoutine.name,
            roomId: groupRoom.id,
            targetBotId: adminBotId,
            prompt: template.sampleRoutine.prompt,
            schedule,
            enabled: false,
            lastRunAt: null,
            nextRunAt: null,
            lastStatus: null,
            lastError: null,
            createdAt: now,
            updatedAt: now,
          };
          yield* store.upsertRoutine(routine);
          yield* publish({ type: "routine.upserted", routine });
        }
      }

      return yield* readSnapshot;
    });

    const sendMessageInternal = Effect.fn("BotWorkbenchService.sendMessageInternal")(function* (
      input: BotSendMessageInput,
      senderLabel = "You",
    ): Effect.fn.Return<
      {
        readonly userMessage: BotMessage;
        readonly runDone: Option.Option<Deferred.Deferred<RoomRunOutcome>>;
      },
      BotWorkbenchError
    > {
      const [room, bots] = yield* Effect.all([store.getRoom(input.roomId), store.listBots]);
      if (!room) {
        return yield* new BotWorkbenchError({
          code: "not_found",
          detail: `Room not found: ${input.roomId}`,
        });
      }

      if (input.targetBotId && !isBotMemberOfRoom(room, input.targetBotId)) {
        return yield* new BotWorkbenchError({
          code: "validation",
          detail: "Target bot is not a member of this room.",
        });
      }

      const botsById = new Map<BotId, BotProfile>(bots.map((b) => [b.id, b]));
      const resolved = resolveRoomTargets({
        room,
        botsById,
        text: input.text,
        senderBotId: null,
        handoffDepth: 0,
        ...(input.targetBotId ? { explicitTargetBotId: input.targetBotId } : {}),
      });

      const now = nowIso();
      const userMessage: BotMessage = {
        id: BotMessageId.make(yield* makeId("bmsg")),
        roomId: room.id,
        sender: { kind: "user", label: senderLabel },
        text: input.text,
        status: "completed",
        mentions: resolved.matchedSlugs.slice(0, MAX_MESSAGE_MENTIONS),
        handoffFromBotId: null,
        handoffDepth: 0,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      };
      yield* store.upsertMessage(userMessage);
      yield* publish({ type: "message.upserted", message: userMessage });
      yield* touchRoomActivity(room.id, now);

      if (resolved.targetBotIds.length > 0) {
        const done = yield* startRoomOrchestration({
          roomId: room.id,
          initialTargets: resolved.targetBotIds,
        });
        return { userMessage, runDone: Option.some(done) };
      }

      return { userMessage, runDone: Option.none() };
    });

    const alreadySeeded = yield* store.getMeta(SEEDED_META_KEY);
    if (alreadySeeded !== "1") {
      const existingBots = yield* store.listBots;
      if (existingBots.length === 0) {
        yield* applyTemplateImpl({ templateId: BotTemplateId.make("starter-team") }).pipe(
          Effect.ignore,
        );
      }
      yield* store.setMeta(SEEDED_META_KEY, "1");
    }

    const recordRoutineCompletion = Effect.fn("BotWorkbenchService.recordRoutineCompletion")(
      function* (input: {
        readonly routineId: BotRoutineId;
        readonly ranAt: string;
        readonly nextRunAt?: string | null;
        readonly runDone: Option.Option<Deferred.Deferred<RoomRunOutcome>>;
      }) {
        if (Option.isNone(input.runDone)) {
          const updated = yield* store.recordRoutineOutcome({
            routineId: input.routineId,
            lastRunAt: input.ranAt,
            ...(input.nextRunAt !== undefined ? { nextRunAt: input.nextRunAt } : {}),
            lastStatus: "error",
            lastError: "No active bot member was eligible to respond in this room.",
            updatedAt: nowIso(),
          });
          if (updated) {
            yield* publish({ type: "routine.upserted", routine: updated });
          }
          return updated;
        }
        const outcome = yield* Deferred.await(input.runDone.value);
        const ok = outcome.completedTurns > 0 && outcome.failedTurns === 0 && !outcome.interrupted;
        const updated = yield* store.recordRoutineOutcome({
          routineId: input.routineId,
          lastRunAt: input.ranAt,
          ...(input.nextRunAt !== undefined ? { nextRunAt: input.nextRunAt } : {}),
          lastStatus: ok ? "ok" : "error",
          lastError: ok
            ? null
            : sanitizeErrorDetail(
                outcome.lastError ??
                  (outcome.interrupted
                    ? "Routine run was interrupted."
                    : "Bot routine finished without a completed reply."),
              ),
          updatedAt: nowIso(),
        });
        if (updated) {
          yield* publish({ type: "routine.upserted", routine: updated });
        }
        return updated;
      },
    );

    const runDueRoutinesTick = Effect.gen(function* () {
      const routines = yield* store.listRoutines;
      const nowUtc = yield* DateTime.now;
      const nowMs = DateTime.toEpochMillis(nowUtc);
      const ranAt = DateTime.formatIso(nowUtc);
      for (const routine of routines) {
        if (!routine.enabled || !isRoutineDue(routine.nextRunAt, nowMs)) continue;
        const nextRunAt = computeNextRoutineRunAt(routine.schedule, nowMs);
        const claimed = yield* store.claimDueRoutine({
          routineId: routine.id,
          expectedNextRunAt: routine.nextRunAt,
          nextRunAt,
          ranAt,
          updatedAt: nowIso(),
        });
        if (!claimed) continue;

        const sendResult = yield* sendMessageInternal(
          {
            roomId: routine.roomId,
            text: routine.prompt,
            ...(routine.targetBotId ? { targetBotId: routine.targetBotId } : {}),
          },
          `Routine: ${routine.name}`,
        ).pipe(Effect.result);

        if (sendResult._tag === "Failure") {
          const updated = yield* store.recordRoutineOutcome({
            routineId: routine.id,
            lastRunAt: ranAt,
            nextRunAt,
            lastStatus: "error",
            lastError: sanitizeErrorDetail(sendResult.failure.detail),
            updatedAt: nowIso(),
          });
          if (updated) {
            yield* publish({ type: "routine.upserted", routine: updated });
          }
          continue;
        }

        yield* Effect.forkIn(
          recordRoutineCompletion({
            routineId: routine.id,
            ranAt,
            runDone: sendResult.success.runDone,
          }).pipe(Effect.ignoreCause({ log: true })),
          scope,
        );
      }
    }).pipe(Effect.ignoreCause({ log: true }));

    yield* Effect.forkIn(
      Effect.repeat(runDueRoutinesTick, Schedule.spaced(ROUTINE_POLL_INTERVAL)),
      scope,
    );

    const upsertBot = Effect.fn("BotWorkbenchService.upsertBot")(function* (
      input: BotUpsertInput,
    ) {
      const bots = yield* store.listBots;
      const existing = input.id ? bots.find((b) => b.id === input.id) : undefined;
      const nextRuntimeMode = input.runtimeMode ?? existing?.runtimeMode ?? "approval-required";
      yield* assertRuntimeModeWithinCeiling(nextRuntimeMode);

      const slugConflict = bots.find(
        (b) => b.slug.toLowerCase() === input.slug.toLowerCase() && b.id !== existing?.id,
      );
      if (slugConflict) {
        return yield* new BotWorkbenchError({
          code: "conflict",
          detail: `A bot with handle @${input.slug} already exists (${slugConflict.name}).`,
        });
      }
      const now = nowIso();
      const bot: BotProfile = {
        id: existing?.id ?? BotId.make(yield* makeId("bot")),
        slug: input.slug,
        name: input.name,
        title: input.title ?? existing?.title ?? "",
        avatar: input.avatar,
        accentColor: input.accentColor,
        role: input.role,
        systemPrompt: input.systemPrompt,
        modelSelection: input.modelSelection,
        projectId: input.projectId !== undefined ? input.projectId : (existing?.projectId ?? null),
        cwd: input.cwd !== undefined ? input.cwd : (existing?.cwd ?? null),
        runtimeMode: nextRuntimeMode,
        enabledSkills: input.enabledSkills ?? existing?.enabledSkills ?? [],
        status: existing?.status ?? "idle",
        lastError: existing?.lastError ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      yield* store.upsertBot(bot);
      yield* publish({ type: "bot.upserted", bot });
      yield* ensureDmRoomForBot(bot);
      return bot;
    });

    const deleteBot = Effect.fn("BotWorkbenchService.deleteBot")(function* (
      input: BotDeleteInput,
    ) {
      const rooms = yield* store.listRooms;
      for (const room of rooms) {
        if (room.kind === "dm" && room.memberBotIds.includes(input.botId)) {
          yield* deleteRoom({ roomId: room.id });
        } else if (room.kind === "group" && room.memberBotIds.includes(input.botId)) {
          const nextMembers = room.memberBotIds.filter((id) => id !== input.botId);
          const updatedRoom: BotRoom = {
            ...room,
            memberBotIds: nextMembers,
            adminBotId:
              room.adminBotId === input.botId ? (nextMembers[0] ?? null) : room.adminBotId,
            updatedAt: nowIso(),
          };
          yield* store.upsertRoom(updatedRoom);
          yield* publish({ type: "room.upserted", room: updatedRoom });
        }
      }
      yield* store.deleteBot(input.botId);
      yield* publish({ type: "bot.deleted", botId: input.botId });
    });

    const upsertRoom = Effect.fn("BotWorkbenchService.upsertRoom")(function* (
      input: BotRoomUpsertInput,
    ) {
      const existing = input.id ? yield* store.getRoom(input.id) : null;
      const uniqueMembers = Array.from(new Set(input.memberBotIds));

      if (existing && existing.kind !== input.kind) {
        return yield* new BotWorkbenchError({
          code: "validation",
          detail: "Cannot change room kind between direct message and group chat.",
        });
      }

      if (input.kind === "dm") {
        if (uniqueMembers.length !== 1) {
          return yield* new BotWorkbenchError({
            code: "validation",
            detail: "Direct message rooms must be bound to exactly one bot.",
          });
        }
        if (existing && existing.memberBotIds[0] !== uniqueMembers[0]) {
          return yield* new BotWorkbenchError({
            code: "validation",
            detail: "Cannot reassign the bot bound to an existing direct message room.",
          });
        }
      }

      const now = nowIso();
      const adminBotId =
        input.kind === "dm"
          ? (uniqueMembers[0] ?? null)
          : input.adminBotId && uniqueMembers.includes(input.adminBotId)
            ? input.adminBotId
            : (uniqueMembers[0] ?? null);
      const room: BotRoom = {
        id: existing?.id ?? BotRoomId.make(yield* makeId("broom")),
        kind: input.kind,
        name: input.name,
        description: input.description ?? existing?.description ?? "",
        avatar: input.avatar,
        adminBotId,
        memberBotIds: uniqueMembers,
        maxHandoffDepth:
          input.kind === "dm" ? 1 : (input.maxHandoffDepth ?? existing?.maxHandoffDepth ?? 3),
        linkedThreadId: existing?.linkedThreadId ?? null,
        lastMessageAt: existing?.lastMessageAt ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      yield* store.upsertRoom(room);
      yield* publish({ type: "room.upserted", room });
      return room;
    });

    const deleteRoom = Effect.fn("BotWorkbenchService.deleteRoom")(function* (
      input: BotRoomDeleteInput,
    ) {
      yield* withRoomLock(
        input.roomId,
        Effect.gen(function* () {
          const active = (yield* Ref.get(activeRunsRef)).get(input.roomId);
          if (active) {
            yield* Fiber.interrupt(active.fiber).pipe(Effect.ignore);
          }
          yield* store.deleteRoom(input.roomId);
          yield* publish({ type: "room.deleted", roomId: input.roomId });
        }),
      );
      roomLocks.delete(input.roomId);
    });

    const getMessages = Effect.fn("BotWorkbenchService.getMessages")(function* (
      input: BotRoomMessagesInput,
    ) {
      const messages = yield* store.listMessages(input.roomId, input.limit ?? 100);
      return {
        roomId: input.roomId,
        messages,
      } satisfies BotRoomMessagesResult;
    });

    const sendMessage = Effect.fn("BotWorkbenchService.sendMessagePublic")(function* (
      input: BotSendMessageInput,
    ) {
      const { userMessage } = yield* sendMessageInternal(input);
      return userMessage;
    });

    const stopRoom = Effect.fn("BotWorkbenchService.stopRoom")(function* (
      input: BotStopRoomInput,
    ) {
      yield* withRoomLock(
        input.roomId,
        Effect.gen(function* () {
          const active = (yield* Ref.get(activeRunsRef)).get(input.roomId);
          if (!active) return;
          yield* Fiber.interrupt(active.fiber).pipe(Effect.ignore);
        }),
      );
    });

    const upsertMemory = Effect.fn("BotWorkbenchService.upsertMemory")(function* (
      input: BotMemoryUpsertInput,
    ) {
      const memories = yield* store.listMemories;
      const existing = input.id ? memories.find((m) => m.id === input.id) : undefined;
      const now = nowIso();
      const memory: BotMemoryEntry = {
        id: existing?.id ?? BotMemoryId.make(yield* makeId("bmem")),
        scope: input.scope,
        title: input.title,
        content: input.content,
        pinned: input.pinned ?? existing?.pinned ?? false,
        source: input.source ?? existing?.source ?? "user",
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      yield* store.upsertMemory(memory);
      yield* publish({ type: "memory.upserted", memory });
      return memory;
    });

    const deleteMemory = Effect.fn("BotWorkbenchService.deleteMemory")(function* (
      input: BotMemoryDeleteInput,
    ) {
      yield* store.deleteMemory(input.memoryId);
      yield* publish({ type: "memory.deleted", memoryId: input.memoryId });
    });

    const upsertGoal = Effect.fn("BotWorkbenchService.upsertGoal")(function* (
      input: BotGoalUpsertInput,
    ) {
      const goals = yield* store.listGoals;
      const existing = input.id ? goals.find((g) => g.id === input.id) : undefined;
      const now = nowIso();
      const goal: BotGoal = {
        id: existing?.id ?? BotGoalId.make(yield* makeId("bgoal")),
        roomId: input.roomId,
        title: input.title,
        description: input.description,
        status: input.status ?? existing?.status ?? "active",
        stages: input.stages,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      yield* store.upsertGoal(goal);
      yield* publish({ type: "goal.upserted", goal });
      return goal;
    });

    const deleteGoal = Effect.fn("BotWorkbenchService.deleteGoal")(function* (
      input: BotGoalDeleteInput,
    ) {
      yield* store.deleteGoal(input.goalId);
      yield* publish({ type: "goal.deleted", goalId: input.goalId });
    });

    const upsertRoutine = Effect.fn("BotWorkbenchService.upsertRoutine")(function* (
      input: BotRoutineUpsertInput,
    ) {
      const existing = input.id ? yield* store.getRoutine(input.id) : null;
      const now = nowIso();
      const nextRunAt = input.enabled ? computeNextRoutineRunAt(input.schedule) : null;
      const routine: BotRoutine = {
        id: existing?.id ?? BotRoutineId.make(yield* makeId("brtn")),
        name: input.name,
        roomId: input.roomId,
        targetBotId: input.targetBotId,
        prompt: input.prompt,
        schedule: input.schedule,
        enabled: input.enabled,
        lastRunAt: existing?.lastRunAt ?? null,
        nextRunAt,
        lastStatus: existing?.lastStatus ?? null,
        lastError: existing?.lastError ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      yield* store.upsertRoutine(routine);
      yield* publish({ type: "routine.upserted", routine });
      return routine;
    });

    const deleteRoutine = Effect.fn("BotWorkbenchService.deleteRoutine")(function* (
      input: BotRoutineDeleteInput,
    ) {
      yield* store.deleteRoutine(input.routineId);
      yield* publish({ type: "routine.deleted", routineId: input.routineId });
    });

    const runRoutineNow = Effect.fn("BotWorkbenchService.runRoutineNow")(function* (
      input: BotRoutineRunNowInput,
    ) {
      const routine = yield* store.getRoutine(input.routineId);
      if (!routine) {
        return yield* new BotWorkbenchError({
          code: "not_found",
          detail: `Routine not found: ${input.routineId}`,
        });
      }
      const ranAt = nowIso();
      const nextRunAt = routine.enabled ? computeNextRoutineRunAt(routine.schedule) : null;
      const sendResult = yield* sendMessageInternal(
        {
          roomId: routine.roomId,
          text: routine.prompt,
          ...(routine.targetBotId ? { targetBotId: routine.targetBotId } : {}),
        },
        `Manual routine: ${routine.name}`,
      ).pipe(Effect.result);

      if (sendResult._tag === "Failure") {
        const updated = yield* store.recordRoutineOutcome({
          routineId: routine.id,
          lastRunAt: ranAt,
          nextRunAt,
          lastStatus: "error",
          lastError: sanitizeErrorDetail(sendResult.failure.detail),
          updatedAt: nowIso(),
        });
        if (updated) {
          yield* publish({ type: "routine.upserted", routine: updated });
          return updated;
        }
        return routine;
      }

      const settled = yield* recordRoutineCompletion({
        routineId: routine.id,
        ranAt,
        nextRunAt,
        runDone: sendResult.success.runDone,
      });
      return settled ?? routine;
    });

    return {
      subscribe: Stream.unwrap(
        Effect.gen(function* () {
          const liveBuffer = yield* Queue.sliding<BotWorkbenchStreamEvent>(
            SUBSCRIBER_BUFFER_CAPACITY,
          );
          yield* Effect.forkScoped(
            Stream.fromPubSub(eventsPubSub).pipe(
              Stream.runForEach((event) => Queue.offer(liveBuffer, event)),
            ),
            { startImmediately: true },
          );
          const snapshot = yield* readSnapshot;
          return Stream.concat(
            rpcInitialItems([{ type: "snapshot" as const, snapshot }]),
            Stream.fromQueue(liveBuffer),
          );
        }),
      ),
      getSnapshot: readSnapshot,
      upsertBot,
      deleteBot,
      upsertRoom,
      deleteRoom,
      getMessages,
      sendMessage,
      stopRoom,
      upsertMemory,
      deleteMemory,
      upsertGoal,
      deleteGoal,
      upsertRoutine,
      deleteRoutine,
      runRoutineNow,
      applyTemplate: applyTemplateImpl,
    };
  }),
).pipe(Layer.provide(BotWorkbenchStore.layer));
