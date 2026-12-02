import {
  BotGoalId,
  BotId,
  BotMemoryId,
  BotMessageId,
  BotRoomId,
  BotSlug,
  type BotGoal,
  type BotMemoryEntry,
  type BotMessage,
  type BotProfile,
  type BotRoom,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { formatScopedMemoryPrompt, selectScopedMemories } from "./memory.ts";
import { extractMentionSlugs, resolveRoomTargets } from "./mentions.ts";
import { buildBotSystemPrompt, buildBotTurnMessages } from "./prompts.ts";
import { computeNextRoutineRunAt, isRoutineDue } from "./schedule.ts";
import { listBotTeamTemplateSummaries } from "./templates.ts";

const NOW = "2026-12-01T10:00:00.000Z";

function makeBot(id: string, slug: string, name: string, role: BotProfile["role"] = "specialist"): BotProfile {
  return {
    id: BotId.make(id),
    slug: BotSlug.make(slug),
    name,
    title: `${name} title`,
    avatar: "🤖",
    accentColor: "#3B82F6",
    role,
    systemPrompt: `You are ${name}.`,
    modelSelection: null,
    projectId: null,
    cwd: null,
    runtimeMode: "approval-required",
    enabledSkills: [],
    status: "idle",
    lastError: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeRoom(overrides: Partial<BotRoom> & Pick<BotRoom, "id" | "kind" | "memberBotIds">): BotRoom {
  return {
    name: "Room",
    description: "Test room",
    avatar: "💬",
    adminBotId: null,
    maxHandoffDepth: 3,
    linkedThreadId: null,
    lastMessageAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("bot-workbench mentions & group routing", () => {
  const chief = makeBot("bot-chief", "chief", "Chief", "chief");
  const coder = makeBot("bot-coder", "coder", "Coder");
  const reviewer = makeBot("bot-reviewer", "reviewer", "Reviewer");
  const botsById = new Map<BotId, BotProfile>([
    [chief.id, chief],
    [coder.id, coder],
    [reviewer.id, reviewer],
  ]);

  const groupRoom = makeRoom({
    id: BotRoomId.make("room-group"),
    kind: "group",
    adminBotId: chief.id,
    memberBotIds: [chief.id, coder.id, reviewer.id],
    maxHandoffDepth: 2,
  });

  it("extracts @mentions while ignoring email addresses and code spans", () => {
    const text = "Contact dev@example.com, check `@reviewer` and ```\n@coder\n```, ask @chief and @coder!";
    expect(extractMentionSlugs(text)).toEqual(["chief", "coder"]);
  });

  it("routes unmentioned user messages in group chat to adminBotId", () => {
    const res = resolveRoomTargets({
      room: groupRoom,
      botsById,
      text: "帮我规划一下今天的 Windows 打包任务",
      senderBotId: null,
      handoffDepth: 0,
    });
    expect(res.targetBotIds).toEqual([chief.id]);
    expect(res.handoffSuppressedByDepth).toBe(false);
  });

  it("routes @all in group chat to all active member bots", () => {
    const res = resolveRoomTargets({
      room: groupRoom,
      botsById,
      text: "@all 各自汇报一下当前状态",
      senderBotId: null,
      handoffDepth: 0,
    });
    expect(res.targetBotIds).toEqual([chief.id, coder.id, reviewer.id]);
  });

  it("supports bot-to-bot handoff while excluding self and enforcing maxHandoffDepth", () => {
    const allowed = resolveRoomTargets({
      room: groupRoom,
      botsById,
      text: "我先定好方案，@chief 自己不触发，请 @coder 实现并交给 @reviewer 审一下。",
      senderBotId: chief.id,
      handoffDepth: 1,
    });
    expect(allowed.targetBotIds).toEqual([coder.id, reviewer.id]);
    expect(allowed.handoffSuppressedByDepth).toBe(false);

    const blocked = resolveRoomTargets({
      room: groupRoom,
      botsById,
      text: "请 @coder 再改一版",
      senderBotId: reviewer.id,
      handoffDepth: 2,
    });
    expect(blocked.targetBotIds).toEqual([]);
    expect(blocked.handoffSuppressedByDepth).toBe(true);
  });

  it("preserves trailing hyphens in @slug mentions and rejects non-member DM targets", () => {
    expect(extractMentionSlugs("Ask @qa- and @qa please")).toEqual(["qa-", "qa"]);
    const dmRoom = makeRoom({
      id: BotRoomId.make("room-dm-chief"),
      kind: "dm",
      memberBotIds: [chief.id],
    });
    const crossBot = resolveRoomTargets({
      room: dmRoom,
      botsById,
      text: "hi",
      senderBotId: null,
      handoffDepth: 0,
      explicitTargetBotId: coder.id,
    });
    expect(crossBot.targetBotIds).toEqual([]);
  });
});

describe("bot-workbench strict 3-tier memory isolation", () => {
  const chief = makeBot("bot-chief", "chief", "Chief", "chief");
  const dmRoom = makeRoom({
    id: BotRoomId.make("room-dm-chief"),
    kind: "dm",
    memberBotIds: [chief.id],
  });
  const groupRoom = makeRoom({
    id: BotRoomId.make("room-group-1"),
    kind: "group",
    adminBotId: chief.id,
    memberBotIds: [chief.id],
  });

  const memories: ReadonlyArray<BotMemoryEntry> = [
    {
      id: BotMemoryId.make("mem-team"),
      scope: { kind: "team" },
      title: "Team Rule",
      content: "Windows first",
      pinned: true,
      source: "user",
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: BotMemoryId.make("mem-private"),
      scope: { kind: "bot", botId: chief.id },
      title: "Private DM Note",
      content: "User personal secret preference",
      pinned: true,
      source: "user",
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: BotMemoryId.make("mem-group"),
      scope: { kind: "group", roomId: groupRoom.id },
      title: "Group Sprint Goal",
      content: "Ship v1.3 installer",
      pinned: false,
      source: "user",
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];

  it("includes team + private bot memory in DM and excludes group memory", () => {
    const selected = selectScopedMemories({ room: dmRoom, bot: chief, memories });
    expect(selected.map((m) => m.id)).toEqual([
      BotMemoryId.make("mem-team"),
      BotMemoryId.make("mem-private"),
    ]);
  });

  it("NEVER leaks private bot DM memory into group chats", () => {
    const selected = selectScopedMemories({ room: groupRoom, bot: chief, memories });
    expect(selected.map((m) => m.id)).toEqual([
      BotMemoryId.make("mem-team"),
      BotMemoryId.make("mem-group"),
    ]);
    const formatted = formatScopedMemoryPrompt(selected);
    expect(formatted).toContain("Team Rule");
    expect(formatted).toContain("Group Sprint Goal");
    expect(formatted).not.toContain("Private DM Note");
  });

  it("blocks private DM memory when bot is not a member of the DM room", () => {
    const outsider = makeBot("bot-outsider", "outsider", "Outsider");
    const outsiderPrivate: BotMemoryEntry = {
      id: BotMemoryId.make("mem-outsider"),
      scope: { kind: "bot", botId: outsider.id },
      title: "Outsider Secret",
      content: "Should not be visible in chief DM",
      pinned: true,
      source: "user",
      createdAt: NOW,
      updatedAt: NOW,
    };
    const selected = selectScopedMemories({
      room: dmRoom,
      bot: outsider,
      memories: [...memories, outsiderPrivate],
    });
    expect(selected.map((m) => m.id)).toEqual([BotMemoryId.make("mem-team")]);
  });
});

describe("bot-workbench prompt assembly, templates, and routine schedules", () => {
  it("builds group system prompt with goals and teammate attribution", () => {
    const chief = makeBot("bot-chief", "chief", "Chief", "chief");
    const coder = makeBot("bot-coder", "coder", "Coder");
    const botsById = new Map<BotId, BotProfile>([
      [chief.id, chief],
      [coder.id, coder],
    ]);
    const room = makeRoom({
      id: BotRoomId.make("room-g"),
      kind: "group",
      name: "指挥中心",
      adminBotId: chief.id,
      memberBotIds: [chief.id, coder.id],
    });
    const goal: BotGoal = {
      id: BotGoalId.make("goal-1"),
      roomId: room.id,
      title: "上线 Bot 工坊",
      description: "完成核心架构与 Windows 打包",
      status: "active",
      stages: [
        {
          id: "s1",
          title: "实现 DeepSeek Provider",
          assigneeBotId: coder.id,
          status: "in_progress",
          summary: null,
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    };
    const history: ReadonlyArray<BotMessage> = [
      {
        id: BotMessageId.make("m1"),
        roomId: room.id,
        sender: { kind: "user", label: "Carson" },
        text: "开始推进目标",
        status: "completed",
        mentions: [],
        handoffFromBotId: null,
        handoffDepth: 0,
        errorMessage: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: BotMessageId.make("m2"),
        roomId: room.id,
        sender: { kind: "bot", botId: chief.id, botSlug: chief.slug, botName: chief.name },
        text: "收到，@coder 请先实现 Provider。",
        status: "completed",
        mentions: [coder.slug],
        handoffFromBotId: null,
        handoffDepth: 0,
        errorMessage: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];

    const systemPrompt = buildBotSystemPrompt({
      bot: coder,
      room,
      botsById,
      memories: [],
      goals: [goal],
    });
    expect(systemPrompt).toContain("上线 Bot 工坊");
    expect(systemPrompt).toContain("@chief");

    const messages = buildBotTurnMessages({
      bot: coder,
      room,
      botsById,
      memories: [],
      goals: [goal],
      recentMessages: history,
    });
    expect(messages[0]?.role).toBe("system");
    expect(messages[1]).toEqual({ role: "user", content: "[Carson]: 开始推进目标" });
    expect(messages[2]).toEqual({
      role: "user",
      content: "[Chief (@chief)]: 收到，@coder 请先实现 Provider。",
    });
  });

  it("computes interval and daily routine next run timestamps accurately", () => {
    const base = Date.parse("2026-12-01T08:00:00.000Z");
    expect(computeNextRoutineRunAt({ kind: "manual" }, base)).toBeNull();
    expect(computeNextRoutineRunAt({ kind: "interval", everyMinutes: 30 }, base)).toBe(
      "2026-12-01T08:30:00.000Z",
    );
    expect(isRoutineDue("2026-12-01T07:59:59.000Z", base)).toBe(true);
    expect(isRoutineDue("2026-12-01T08:05:00.000Z", base)).toBe(false);
    expect(listBotTeamTemplateSummaries().length).toBeGreaterThanOrEqual(3);
  });
});
