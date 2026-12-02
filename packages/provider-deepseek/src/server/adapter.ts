import {
  ProviderDriverKind,
  type MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderFailureClass,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2TurnItem,
  type ProviderThreadId,
  type ProviderTurnId,
  type TurnItemId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import {
  type ProviderAdapterDriver,
  type ProviderAdapterDriverCreateInput,
} from "@t3tools/provider-core/server/adapterDriver";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { DeepSeekSettings } from "../settings.ts";
import {
  defaultModelsForPreset,
  presetRequiresApiKey,
  resolveDeepSeekApiKey,
  resolveDeepSeekBaseUrl,
} from "./catalog.ts";
import {
  OpenAiCompatibleHttpError,
  streamOpenAiChatCompletion,
  type OpenAiChatMessage,
} from "./openaiStream.ts";

export const DEEPSEEK_PROVIDER = ProviderDriverKind.make("deepseek");
const DEFAULT_DEEPSEEK_SETTINGS = Schema.decodeSync(DeepSeekSettings)({});

const DeepSeekProviderCapabilitiesV2: OrchestrationV2ProviderCapabilities = {
  runtimePolicy: { enforcement: "client-boundary" },
  sessions: {
    supportsMultipleProviderThreadsPerSession: true,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: true,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: true,
    canRollbackThread: false,
    canForkThread: false,
    canForkFromTurn: false,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: false,
  },
  turns: {
    exposesNativeTurnId: false,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsNativeResume: false,
    supportsActiveSteering: false,
    supportsSteeringByInterruptRestart: false,
    supportsQueuedMessages: true,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: false,
    streamsPlanText: false,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: false,
    emitsToolStarted: false,
    emitsToolCompleted: false,
    emitsToolOutput: false,
    supportsMcpTools: false,
    supportsDynamicToolCallbacks: false,
  },
  approvals: {
    supportsCommandApproval: false,
    supportsFileReadApproval: false,
    supportsFileChangeApproval: false,
    supportsApplyPatchApproval: false,
    approvalsHaveNativeRequestIds: false,
    approvalCallbacksAreLiveOnly: false,
    approvalsCanOriginateFromSubagents: false,
  },
  planning: {
    emitsPlanUpdated: false,
    emitsTodoList: false,
    emitsProposedPlan: false,
    supportsStructuredQuestions: false,
    planDeltasHaveItemIds: false,
  },
  subagents: {
    supportsSubagents: false,
    exposesSubagentThreadIds: false,
    emitsSubagentLifecycle: false,
    canWaitForSubagents: false,
    canCloseSubagents: false,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: true,
    acceptsDeveloperContext: false,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: true,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: true,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: 64_000,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: false,
    providerCanRollbackConversation: false,
    providerRollbackReturnsSnapshot: false,
    providerCanReadConversationSnapshot: true,
  },
  identity: {
    nativeThreadIds: "none",
    nativeTurnIds: "none",
    nativeItemIds: "none",
    nativeRequestIds: "none",
  },
};

const isOpenAiCompatibleHttpError = Schema.is(OpenAiCompatibleHttpError);

function mapFailureClass(error: unknown): OrchestrationV2ProviderFailureClass {
  if (isOpenAiCompatibleHttpError(error)) {
    switch (error.failureClass) {
      case "usage_limit":
        return "usage_limit";
      case "auth":
        return "permission_error";
      case "network":
        return "transport_error";
      case "bad_request":
        return "validation_error";
      default:
        return "provider_error";
    }
  }
  return "provider_error";
}

interface ThreadHistoryState {
  readonly messages: Array<OpenAiChatMessage>;
  readonly conversationMessages: Array<OrchestrationV2ConversationMessage>;
}

export type DeepSeekAdapterV2DriverEnv = IdAllocator.IdAllocatorV2;

export const DeepSeekAdapterV2Driver: ProviderAdapterDriver<
  DeepSeekSettings,
  DeepSeekAdapterV2DriverEnv
> = {
  driverKind: DEEPSEEK_PROVIDER,
  configSchema: DeepSeekSettings,
  defaultConfig: () => DEFAULT_DEEPSEEK_SETTINGS,
  create: Effect.fn("DeepSeekAdapterV2Driver.create")(function* (
    input: ProviderAdapterDriverCreateInput<DeepSeekSettings>,
  ) {
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const processEnv = yield* mergeProviderInstanceEnvironment(input.environment);
    const settings = { ...input.config, enabled: input.enabled } satisfies DeepSeekSettings;
    const baseUrl = resolveDeepSeekBaseUrl(settings);
    const apiKey = resolveDeepSeekApiKey(settings, processEnv);
    const defaultModel = defaultModelsForPreset(settings.preset)[0]?.slug ?? "deepseek-chat";

    const openSession = Effect.fn("DeepSeekAdapterV2.openSession")(function* (
      openInput: ProviderAdapter.ProviderAdapterV2OpenSessionInput,
    ) {
      const scope = yield* Effect.scope;
      const now = yield* DateTime.now;
      const eventQueue = yield* Effect.acquireRelease(
        Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>(),
        Queue.shutdown,
      );
      const threads = new Map<ProviderThreadId, OrchestrationV2ProviderThread>();
      const histories = new Map<ProviderThreadId, ThreadHistoryState>();
      const activeFibers = new Map<ProviderTurnId, Fiber.Fiber<void, never>>();

      const providerSession: OrchestrationV2ProviderSession = {
        id: openInput.providerSessionId,
        driver: DEEPSEEK_PROVIDER,
        providerInstanceId: input.instanceId,
        status: "ready",
        cwd: openInput.runtimePolicy.cwd ?? process.cwd(),
        model: openInput.modelSelection.model ?? defaultModel,
        capabilities: DeepSeekProviderCapabilitiesV2,
        extensionStatuses: [],
        createdAt: now,
        updatedAt: now,
        lastError: null,
      };

      const emit = (event: ProviderAdapter.ProviderAdapterV2Event) =>
        Queue.offer(eventQueue, event).pipe(Effect.asVoid);

      const ensureHistory = (providerThreadId: ProviderThreadId): ThreadHistoryState => {
        let entry = histories.get(providerThreadId);
        if (!entry) {
          entry = { messages: [], conversationMessages: [] };
          histories.set(providerThreadId, entry);
        }
        return entry;
      };

      const ensureThread = Effect.fn("DeepSeekAdapterV2.ensureThread")(function* (
        ensureInput: ProviderAdapter.ProviderAdapterV2EnsureThreadInput,
      ) {
        const timestamp = yield* DateTime.now;
        const providerThreadId =
          ensureInput.existingProviderThread?.id ??
          idAllocator.derive.providerThread({
            driver: DEEPSEEK_PROVIDER,
            providerInstanceId: input.instanceId,
            nativeThreadId: ensureInput.threadId,
          });
        const thread: OrchestrationV2ProviderThread = ensureInput.existingProviderThread
          ? {
              ...ensureInput.existingProviderThread,
              providerSessionId: openInput.providerSessionId,
              status: "idle",
              updatedAt: timestamp,
            }
          : {
              id: providerThreadId,
              driver: DEEPSEEK_PROVIDER,
              providerInstanceId: input.instanceId,
              providerSessionId: openInput.providerSessionId,
              appThreadId: ensureInput.threadId,
              ownerNodeId: null,
              nativeThreadRef: null,
              nativeConversationHeadRef: null,
              status: "idle",
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
              pendingBackgroundTasks: [],
              contextUsage: null,
              nativeMetadata: null,
              goal: null,
              createdAt: timestamp,
              updatedAt: timestamp,
            };
        threads.set(thread.id, thread);
        ensureHistory(thread.id);
        return thread;
      });

      const resumeThread = Effect.fn("DeepSeekAdapterV2.resumeThread")(function* (resumeInput: {
        readonly providerThread: OrchestrationV2ProviderThread;
      }) {
        if (!histories.has(resumeInput.providerThread.id)) {
          return yield* new ProviderAdapter.ProviderAdapterResumeThreadError({
            driver: DEEPSEEK_PROVIDER,
            providerSessionId: openInput.providerSessionId,
            providerThreadId: resumeInput.providerThread.id,
            cause: new Error(
              "DeepSeek in-memory history is not present in this session; recover via context handoff.",
            ),
          });
        }
        const timestamp = yield* DateTime.now;
        const resumed: OrchestrationV2ProviderThread = {
          ...resumeInput.providerThread,
          providerSessionId: openInput.providerSessionId,
          status: "idle",
          updatedAt: timestamp,
        };
        threads.set(resumed.id, resumed);
        return resumed;
      });

      const startTurn = Effect.fn("DeepSeekAdapterV2.startTurn")(function* (
        turnInput: ProviderAdapter.ProviderAdapterV2TurnInput,
      ) {
        if (presetRequiresApiKey(settings.preset) && apiKey.length === 0) {
          return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
            driver: DEEPSEEK_PROVIDER,
            threadId: turnInput.threadId,
            providerThreadId: turnInput.providerThread.id,
            runId: turnInput.runId,
            cause: new Error("API key is not configured for this DeepSeek / API instance."),
          });
        }

        const startedAt = yield* DateTime.now;
        const nativeTurnKey = `${turnInput.providerThread.id}:${turnInput.runId}:${turnInput.providerTurnOrdinal}`;
        const providerTurnId = idAllocator.derive.providerTurn({
          driver: DEEPSEEK_PROVIDER,
          nativeTurnId: nativeTurnKey,
        });
        const assistantMessageId: MessageId = idAllocator.derive.messageFromProviderItem({
          driver: DEEPSEEK_PROVIDER,
          nativeItemId: `${nativeTurnKey}:msg`,
        });
        const reasoningItemId: TurnItemId = idAllocator.derive.turnItemFromProviderItem({
          driver: DEEPSEEK_PROVIDER,
          nativeItemId: `${nativeTurnKey}:reasoning`,
        });
        const assistantItemId: TurnItemId = idAllocator.derive.turnItemFromProviderItem({
          driver: DEEPSEEK_PROVIDER,
          nativeItemId: `${nativeTurnKey}:assistant`,
        });
        const resolvedModel =
          turnInput.modelSelection.model && turnInput.modelSelection.model !== "default"
            ? turnInput.modelSelection.model
            : defaultModel;

        const history = ensureHistory(turnInput.providerThread.id);
        const requestMessages: Array<OpenAiChatMessage> = [];
        if (settings.defaultSystemPrompt.trim().length > 0) {
          requestMessages.push({
            role: "system",
            content: settings.defaultSystemPrompt.trim(),
          });
        }
        if (turnInput.appContext && turnInput.appContext.length > 0) {
          const ctxText = turnInput.appContext.map((c) => `[${c.key}]\n${c.text}`).join("\n\n");
          requestMessages.push({ role: "system", content: ctxText });
        }
        requestMessages.push(...history.messages);
        requestMessages.push({ role: "user", content: turnInput.message.text });

        const runningTurn: OrchestrationV2ProviderTurn = {
          id: providerTurnId,
          providerThreadId: turnInput.providerThread.id,
          nodeId: turnInput.rootNodeId,
          runAttemptId: turnInput.attemptId,
          nativeTurnRef: null,
          ordinal: turnInput.providerTurnOrdinal,
          status: "running",
          startedAt,
          completedAt: null,
          model: resolvedModel,
        };

        yield* emit({
          type: "provider_turn.updated",
          driver: DEEPSEEK_PROVIDER,
          threadId: turnInput.threadId,
          providerTurn: runningTurn,
        });

        const fiber = yield* Effect.forkIn(
          Effect.gen(function* () {
            let accumulatedText = "";
            let accumulatedReasoning = "";
            let lastFlushAt = 0;

            const publishAssistant = (streaming: boolean, at: DateTime.Utc) => {
              const msg: OrchestrationV2ConversationMessage = {
                id: assistantMessageId,
                threadId: turnInput.threadId,
                runId: turnInput.runId,
                nodeId: turnInput.rootNodeId,
                role: "assistant",
                text: accumulatedText,
                attachments: [],
                streaming,
                createdBy: "agent",
                creationSource: "provider",
                createdAt: startedAt,
                updatedAt: at,
              };
              const item: OrchestrationV2TurnItem = {
                type: "assistant_message",
                id: assistantItemId,
                threadId: turnInput.threadId,
                runId: turnInput.runId,
                nodeId: turnInput.rootNodeId,
                providerThreadId: turnInput.providerThread.id,
                providerTurnId,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: accumulatedReasoning.length > 0 ? 2 : 1,
                status: streaming ? "running" : "completed",
                title: null,
                startedAt,
                completedAt: streaming ? null : at,
                updatedAt: at,
                messageId: assistantMessageId,
                text: accumulatedText,
                streaming,
              };
              return Effect.all([
                emit({ type: "message.updated", driver: DEEPSEEK_PROVIDER, message: msg }),
                emit({ type: "turn_item.updated", driver: DEEPSEEK_PROVIDER, turnItem: item }),
              ]).pipe(Effect.as(msg));
            };

            const publishReasoning = (streaming: boolean, at: DateTime.Utc) => {
              if (accumulatedReasoning.length === 0) return Effect.void;
              const item: OrchestrationV2TurnItem = {
                type: "reasoning",
                id: reasoningItemId,
                threadId: turnInput.threadId,
                runId: turnInput.runId,
                nodeId: turnInput.rootNodeId,
                providerThreadId: turnInput.providerThread.id,
                providerTurnId,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 1,
                status: streaming ? "running" : "completed",
                title: "Reasoning",
                startedAt,
                completedAt: streaming ? null : at,
                updatedAt: at,
                text: accumulatedReasoning,
                streaming,
              };
              return emit({
                type: "turn_item.updated",
                driver: DEEPSEEK_PROVIDER,
                turnItem: item,
              });
            };

            const completion = yield* Effect.tryPromise({
              try: (signal) =>
                streamOpenAiChatCompletion({
                  baseUrl,
                  apiKey,
                  model: resolvedModel,
                  messages: requestMessages,
                  signal,
                  onDelta: (delta) => {
                    if (delta.reasoningDelta) accumulatedReasoning += delta.reasoningDelta;
                    if (delta.textDelta) accumulatedText += delta.textDelta;
                    const nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe());
                    if (nowMs - lastFlushAt < 60) return;
                    lastFlushAt = nowMs;
                    const utcNow = DateTime.makeUnsafe(nowMs);
                    if (accumulatedReasoning.length > 0) {
                      Queue.offerUnsafe(eventQueue, {
                        type: "turn_item.updated",
                        driver: DEEPSEEK_PROVIDER,
                        turnItem: {
                          type: "reasoning",
                          id: reasoningItemId,
                          threadId: turnInput.threadId,
                          runId: turnInput.runId,
                          nodeId: turnInput.rootNodeId,
                          providerThreadId: turnInput.providerThread.id,
                          providerTurnId,
                          nativeItemRef: null,
                          parentItemId: null,
                          ordinal: 1,
                          status: "running",
                          title: "Reasoning",
                          startedAt,
                          completedAt: null,
                          updatedAt: utcNow,
                          text: accumulatedReasoning,
                          streaming: true,
                        },
                      });
                    }
                    if (accumulatedText.length > 0) {
                      Queue.offerUnsafe(eventQueue, {
                        type: "message.updated",
                        driver: DEEPSEEK_PROVIDER,
                        message: {
                          id: assistantMessageId,
                          threadId: turnInput.threadId,
                          runId: turnInput.runId,
                          nodeId: turnInput.rootNodeId,
                          role: "assistant",
                          text: accumulatedText,
                          attachments: [],
                          streaming: true,
                          createdBy: "agent",
                          creationSource: "provider",
                          createdAt: startedAt,
                          updatedAt: utcNow,
                        },
                      });
                      Queue.offerUnsafe(eventQueue, {
                        type: "turn_item.updated",
                        driver: DEEPSEEK_PROVIDER,
                        turnItem: {
                          type: "assistant_message",
                          id: assistantItemId,
                          threadId: turnInput.threadId,
                          runId: turnInput.runId,
                          nodeId: turnInput.rootNodeId,
                          providerThreadId: turnInput.providerThread.id,
                          providerTurnId,
                          nativeItemRef: null,
                          parentItemId: null,
                          ordinal: accumulatedReasoning.length > 0 ? 2 : 1,
                          status: "running",
                          title: null,
                          startedAt,
                          completedAt: null,
                          updatedAt: utcNow,
                          messageId: assistantMessageId,
                          text: accumulatedText,
                          streaming: true,
                        },
                      });
                    }
                  },
                }),
              catch: (cause) =>
                isOpenAiCompatibleHttpError(cause)
                  ? cause
                  : new OpenAiCompatibleHttpError({
                      status: 0,
                      detail:
                        cause instanceof Error && cause.message.trim().length > 0
                          ? cause.message.trim()
                          : "DeepSeek / API request failed.",
                      failureClass: "network",
                    }),
            }).pipe(
              Effect.onInterrupt(() =>
                Effect.gen(function* () {
                  activeFibers.delete(providerTurnId);
                  const interruptedAt = yield* DateTime.now;
                  yield* publishReasoning(false, interruptedAt);
                  if (accumulatedText.length > 0) {
                    yield* publishAssistant(false, interruptedAt);
                  }
                  yield* emit({
                    type: "provider_turn.updated",
                    driver: DEEPSEEK_PROVIDER,
                    threadId: turnInput.threadId,
                    providerTurn: {
                      ...runningTurn,
                      status: "interrupted",
                      completedAt: interruptedAt,
                    },
                  });
                  yield* emit({
                    type: "turn.terminal",
                    driver: DEEPSEEK_PROVIDER,
                    providerThreadId: turnInput.providerThread.id,
                    providerTurnId,
                    runOrdinal: turnInput.runOrdinal,
                    status: "interrupted",
                    failure: null,
                    threadDisposition: "reusable",
                  });
                }),
              ),
              Effect.result,
            );

            activeFibers.delete(providerTurnId);
            const finishedAt = yield* DateTime.now;

            if (completion._tag === "Success") {
              accumulatedText = completion.success.text;
              accumulatedReasoning = completion.success.reasoning;
              yield* publishReasoning(false, finishedAt);
              const finalMsg = yield* publishAssistant(false, finishedAt);
              history.messages.push(
                { role: "user", content: turnInput.message.text },
                { role: "assistant", content: accumulatedText },
              );
              history.conversationMessages.push(finalMsg);

              yield* emit({
                type: "provider_turn.updated",
                driver: DEEPSEEK_PROVIDER,
                threadId: turnInput.threadId,
                providerTurn: {
                  ...runningTurn,
                  status: "completed",
                  completedAt: finishedAt,
                  model: completion.success.model,
                  ...(completion.success.usage
                    ? {
                        tokenUsage: {
                          usedTokens: completion.success.usage.totalTokens,
                          inputTokens: completion.success.usage.promptTokens,
                          outputTokens: completion.success.usage.completionTokens,
                          updatedAt: DateTime.formatIso(finishedAt),
                          ...(completion.success.usage.cachedPromptTokens !== undefined
                            ? { cachedInputTokens: completion.success.usage.cachedPromptTokens }
                            : {}),
                        },
                      }
                    : {}),
                },
              });
              yield* emit({
                type: "turn.terminal",
                driver: DEEPSEEK_PROVIDER,
                providerThreadId: turnInput.providerThread.id,
                providerTurnId,
                runOrdinal: turnInput.runOrdinal,
                status: "completed",
                failure: null,
                threadDisposition: "reusable",
              });
              return;
            }

            const error = completion.failure;
            const message = isOpenAiCompatibleHttpError(error)
              ? error.detail
              : "DeepSeek / API request failed.";
            yield* emit({
              type: "provider_turn.updated",
              driver: DEEPSEEK_PROVIDER,
              threadId: turnInput.threadId,
              providerTurn: {
                ...runningTurn,
                status: "failed",
                completedAt: finishedAt,
              },
            });
            yield* emit({
              type: "turn.terminal",
              driver: DEEPSEEK_PROVIDER,
              providerThreadId: turnInput.providerThread.id,
              providerTurnId,
              runOrdinal: turnInput.runOrdinal,
              failureItemOrdinal: 3,
              status: "failed",
              failure: {
                class: mapFailureClass(error),
                message,
                code:
                  isOpenAiCompatibleHttpError(error) && error.status > 0
                    ? String(error.status)
                    : null,
                retryable: isOpenAiCompatibleHttpError(error)
                  ? error.failureClass === "usage_limit" ||
                    error.failureClass === "server" ||
                    error.failureClass === "network"
                  : null,
              },
              threadDisposition: "reusable",
            });
          }),
          scope,
        );
        activeFibers.set(providerTurnId, fiber);
      });

      const sessionRuntime: ProviderAdapter.ProviderAdapterV2SessionRuntime = {
        instanceId: input.instanceId,
        driver: DEEPSEEK_PROVIDER,
        providerSessionId: openInput.providerSessionId,
        providerSession,
        canResumeAfterRestart: false,
        events: Stream.fromQueue(eventQueue),
        ensureThread,
        resumeThread,
        injectHistory: (historyInput) =>
          Effect.sync(() => {
            const history = ensureHistory(historyInput.providerThread.id);
            if (historyInput.context.trim().length > 0) {
              history.messages.push({ role: "system", content: historyInput.context });
            }
            for (const item of historyInput.messages) {
              if (item.text.trim().length > 0) {
                history.messages.push({ role: item.role, content: item.text });
              }
            }
            return true;
          }),
        startTurn,
        steerTurn: (steerInput) =>
          Effect.fail(
            new ProviderAdapter.ProviderAdapterSteerRunUnsupportedError({
              driver: DEEPSEEK_PROVIDER,
              providerThreadId: steerInput.providerThread.id,
            }),
          ),
        interruptTurn: (interruptInput) => {
          const fiber = activeFibers.get(interruptInput.providerTurnId);
          return fiber ? Fiber.interrupt(fiber).pipe(Effect.asVoid) : Effect.void;
        },
        respondToRuntimeRequest: () => Effect.void,
        readThreadSnapshot: (snapshotInput) =>
          Effect.sync(() => ({
            providerThread:
              threads.get(snapshotInput.providerThread.id) ?? snapshotInput.providerThread,
            messages: [...ensureHistory(snapshotInput.providerThread.id).conversationMessages],
            runtimeRequests: [],
          })),
        rollbackThread: (rollbackInput) =>
          Effect.fail(
            new ProviderAdapter.ProviderAdapterRollbackThreadError({
              driver: DEEPSEEK_PROVIDER,
              providerThreadId: rollbackInput.providerThread.id,
              cause: new Error("DeepSeek / API sessions do not support native rollback."),
            }),
          ),
        forkThread: (forkInput) =>
          Effect.fail(
            new ProviderAdapter.ProviderAdapterForkThreadError({
              driver: DEEPSEEK_PROVIDER,
              providerThreadId: forkInput.sourceProviderThread.id,
              cause: new Error("DeepSeek / API sessions do not support native fork."),
            }),
          ),
      };

      return sessionRuntime;
    });

    return {
      instanceId: input.instanceId,
      driver: DEEPSEEK_PROVIDER,
      getCapabilities: () => Effect.succeed(DeepSeekProviderCapabilitiesV2),
      planSelectionTransition: () => Effect.succeed(turnScopedSelectionTransition()),
      openSession,
    } satisfies ProviderAdapter.ProviderAdapterV2["Service"];
  }),
};
