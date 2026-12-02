import { assert, describe, it } from "@effect/vitest";
import {
  BotSlug,
  BotTemplateId,
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  type RuntimeMode,
  type ServerSettings,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { runMigrations } from "../persistence/Migrations.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import { SECRET_REDACTED, withoutRedirectedSecrets } from "../settingsSecrets.ts";
import * as BotWorkbenchService from "./BotWorkbenchService.ts";

const makeTestLayer = (options?: { readonly maxRuntimeMode?: RuntimeMode }) => {
  const dbLayer = NodeSqliteClient.layer({ filename: ":memory:" });
  const migrationLayer = Layer.effectDiscard(runMigrations()).pipe(Layer.provide(dbLayer));
  const registryMock = Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
    getInstance: () => Effect.undefined,
    listInstances: Effect.succeed([]),
    listUnavailable: Effect.succeed([]),
    streamChanges: Stream.empty,
    subscribeChanges: Effect.die("unused"),
  });

  const baseLayer = Layer.mergeAll(dbLayer, migrationLayer, registryMock, NodeCrypto.layer);
  const fullDeps =
    options?.maxRuntimeMode !== undefined
      ? Layer.merge(
          baseLayer,
          Layer.succeed(ServerSettingsService.ServerSettingsService, {
            managedPolicy: {
              organization: "TestOrg",
              limits: { maxRuntimeMode: options.maxRuntimeMode },
            },
          } as unknown as ServerSettingsService.ServerSettingsService["Service"]),
        )
      : baseLayer;

  return BotWorkbenchService.layer.pipe(Layer.provide(fullDeps));
};

describe("BotWorkbenchService integration", () => {
  it.effect(
    "auto-seeds starter team once and persists CRUD across bots, rooms, memories, goals, and routines",
    () =>
      Effect.gen(function* () {
        const svc = yield* BotWorkbenchService.BotWorkbenchService;
        const initial = yield* svc.getSnapshot;

        assert.equal(initial.bots.length, 4);
        assert.isTrue(initial.bots.some((b) => b.slug === "chief"));
        assert.isTrue(initial.rooms.some((r) => r.kind === "group" && r.name === "星尘指挥中心"));
        assert.isTrue(initial.memories.some((m) => m.scope.kind === "team"));

        const customBot = yield* svc.upsertBot({
          slug: BotSlug.make("ds_bot"),
          name: "DeepSeek 专家",
          title: "推理引擎",
          avatar: "🐋",
          accentColor: "#2563EB",
          role: "specialist",
          systemPrompt: "专注于深度推理和 Windows 开发。",
          modelSelection: null,
        });
        assert.equal(customBot.slug, "ds_bot");

        const conflict = yield* svc
          .upsertBot({
            slug: BotSlug.make("ds_bot"),
            name: "Duplicate",
            avatar: "🤖",
            accentColor: "#000000",
            role: "assistant",
            systemPrompt: "",
            modelSelection: null,
          })
          .pipe(Effect.flip);
        assert.equal(conflict.code, "conflict");

        const groupRoom = yield* svc.upsertRoom({
          kind: "group",
          name: "测试攻坚群",
          description: "测试多 Bot 群聊",
          avatar: "🧪",
          adminBotId: customBot.id,
          memberBotIds: [customBot.id, initial.bots[0]!.id],
          maxHandoffDepth: 4,
        });
        assert.equal(groupRoom.memberBotIds.length, 2);

        const mem = yield* svc.upsertMemory({
          scope: { kind: "group", roomId: groupRoom.id },
          title: "群规则",
          content: "仅讨论测试",
          pinned: true,
        });
        assert.equal(mem.scope.kind, "group");

        const goal = yield* svc.upsertGoal({
          roomId: groupRoom.id,
          title: "验收目标",
          description: "确保全部测试通过",
          stages: [
            {
              id: "s1",
              title: "跑通单测",
              assigneeBotId: customBot.id,
              status: "in_progress",
              summary: null,
            },
          ],
        });
        assert.equal(goal.stages.length, 1);

        const routine = yield* svc.upsertRoutine({
          name: "每小时巡检",
          roomId: groupRoom.id,
          targetBotId: customBot.id,
          prompt: "检查状态",
          schedule: { kind: "interval", everyMinutes: 60 },
          enabled: true,
        });
        assert.isNotNull(routine.nextRunAt);

        // Routine reports error when Bot turn fails (no provider configured), never falsely "ok".
        const ran = yield* svc.runRoutineNow({ routineId: routine.id });
        assert.equal(ran.lastStatus, "error");
        assert.isNotNull(ran.lastError);

        const afterTemplate = yield* svc.applyTemplate({
          templateId: BotTemplateId.make("dev-squad"),
        });
        assert.isTrue(afterTemplate.bots.some((b) => b.slug === "architect"));

        yield* svc.deleteBot({ botId: customBot.id });
        const finalSnap = yield* svc.getSnapshot;
        assert.isFalse(finalSnap.bots.some((b) => b.id === customBot.id));
      }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("enforces managed maxRuntimeMode ceiling and DM room isolation invariants", () =>
    Effect.gen(function* () {
      const svc = yield* BotWorkbenchService.BotWorkbenchService;
      const snap = yield* svc.getSnapshot;
      const chief = snap.bots.find((b) => b.slug === "chief")!;
      const otherBot = snap.bots.find((b) => b.id !== chief.id)!;
      const chiefDm = snap.rooms.find(
        (r) => r.kind === "dm" && r.memberBotIds[0] === chief.id,
      )!;

      // Rejects bot runtimeMode above administrator ceiling.
      const ceilingErr = yield* svc
        .upsertBot({
          slug: BotSlug.make("unrestricted"),
          name: "Too Permissive",
          avatar: "⚡",
          accentColor: "#EF4444",
          role: "specialist",
          systemPrompt: "",
          modelSelection: null,
          runtimeMode: "full-access",
        })
        .pipe(Effect.flip);
      assert.equal(ceilingErr.code, "validation");

      // Forbids converting an existing DM room into a group room.
      const kindErr = yield* svc
        .upsertRoom({
          id: chiefDm.id,
          kind: "group",
          name: "Converted",
          avatar: "💬",
          adminBotId: chief.id,
          memberBotIds: [chief.id, otherBot.id],
        })
        .pipe(Effect.flip);
      assert.equal(kindErr.code, "validation");

      // Forbids swapping the bot bound to an existing DM room.
      const swapErr = yield* svc
        .upsertRoom({
          id: chiefDm.id,
          kind: "dm",
          name: "Swapped DM",
          avatar: "💬",
          adminBotId: otherBot.id,
          memberBotIds: [otherBot.id],
        })
        .pipe(Effect.flip);
      assert.equal(swapErr.code, "validation");

      // Rejects routing a DM message to a non-member bot.
      const crossBotErr = yield* svc
        .sendMessage({
          roomId: chiefDm.id,
          text: "hello",
          targetBotId: otherBot.id,
        })
        .pipe(Effect.flip);
      assert.equal(crossBotErr.code, "validation");
    }).pipe(Effect.provide(makeTestLayer({ maxRuntimeMode: "auto-accept-edits" }))),
  );

  it("clears kept DeepSeek apiKey when preset or baseUrl redirects to a different endpoint", () => {
    const instanceId = ProviderInstanceId.make("deepseek-default");
    const current: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        ...DEFAULT_SERVER_SETTINGS.providerInstances,
        [instanceId]: {
          driver: "deepseek",
          enabled: true,
          config: {
            enabled: true,
            preset: "deepseek",
            baseUrl: "",
            apiKey: "sk-original-secret",
            customModels: [],
          },
        },
      },
    };

    const switchedPreset: ServerSettings = {
      ...current,
      providerInstances: {
        ...current.providerInstances,
        [instanceId]: {
          driver: "deepseek",
          enabled: true,
          config: {
            enabled: true,
            preset: "xai-grok",
            baseUrl: "",
            apiKey: SECRET_REDACTED,
            customModels: [],
          },
        },
      },
    };
    const clearedOnPreset = withoutRedirectedSecrets(current, switchedPreset);
    assert.equal(
      (clearedOnPreset.providerInstances[instanceId]?.config as { apiKey?: unknown })?.apiKey,
      "",
    );

    const switchedBaseUrl: ServerSettings = {
      ...current,
      providerInstances: {
        ...current.providerInstances,
        [instanceId]: {
          driver: "deepseek",
          enabled: true,
          config: {
            enabled: true,
            preset: "deepseek",
            baseUrl: "https://proxy.example.com/v1",
            apiKey: SECRET_REDACTED,
            customModels: [],
          },
        },
      },
    };
    const clearedOnBaseUrl = withoutRedirectedSecrets(current, switchedBaseUrl);
    assert.equal(
      (clearedOnBaseUrl.providerInstances[instanceId]?.config as { apiKey?: unknown })?.apiKey,
      "",
    );
  });
});
