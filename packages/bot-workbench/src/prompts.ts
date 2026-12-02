import type {
  BotGoal,
  BotId,
  BotMemoryEntry,
  BotMessage,
  BotProfile,
  BotRoom,
} from "@t3tools/contracts";

import { formatScopedMemoryPrompt, selectScopedMemories } from "./memory.ts";

export interface PromptChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface BuildBotTurnPromptInput {
  readonly bot: BotProfile;
  readonly room: BotRoom;
  readonly botsById: ReadonlyMap<BotId, BotProfile>;
  readonly memories: ReadonlyArray<BotMemoryEntry>;
  readonly goals: ReadonlyArray<BotGoal>;
  readonly recentMessages: ReadonlyArray<BotMessage>;
  readonly maxHistoryMessages?: number;
}

function formatGoalsSection(
  goals: ReadonlyArray<BotGoal>,
  botsById: ReadonlyMap<BotId, BotProfile>,
): string {
  const activeGoals = goals.filter((goal) => goal.status === "active");
  if (activeGoals.length === 0) return "";
  const lines: Array<string> = ["## Active Room Goals"];
  for (const goal of activeGoals) {
    lines.push(`### ${goal.title}`);
    if (goal.description.trim().length > 0) {
      lines.push(goal.description.trim());
    }
    for (const [index, stage] of goal.stages.entries()) {
      const assignee = stage.assigneeBotId ? botsById.get(stage.assigneeBotId) : undefined;
      const ownerTag = assignee ? ` (@${assignee.slug})` : "";
      const summary = stage.summary ? `: ${stage.summary}` : "";
      lines.push(`${index + 1}. [${stage.status}] ${stage.title}${ownerTag}${summary}`);
    }
  }
  return lines.join("\n");
}

function formatGroupRosterSection(
  room: BotRoom,
  bot: BotProfile,
  botsById: ReadonlyMap<BotId, BotProfile>,
): string {
  if (room.kind !== "group") return "";
  const teammates = room.memberBotIds
    .map((id) => botsById.get(id))
    .filter((member): member is BotProfile => member !== undefined && member.id !== bot.id);

  const lines: Array<string> = [
    `## Group Collaboration Room: ${room.name}`,
    room.description.trim().length > 0 ? `Room purpose: ${room.description.trim()}` : "",
    room.adminBotId === bot.id
      ? "You are the **Admin Bot** of this room. Coordinate work, answer directly when appropriate, and hand off specialized work to teammates using `@slug`."
      : "You are a specialist teammate in this group room. Focus on your expertise and answer concisely.",
  ].filter((line) => line.length > 0);

  if (teammates.length > 0) {
    lines.push("Teammates available for handoff via `@slug`:");
    for (const mate of teammates) {
      const roleNote = mate.title.trim() ? `: ${mate.title.trim()}` : ` (${mate.role})`;
      lines.push(`- @${mate.slug} (${mate.name})${roleNote}`);
    }
    lines.push(
      "Handoff rule: Only `@mention` another teammate when you genuinely need them to act next. Do not ping teammates casually or repeat what they already answered.",
    );
  }

  return lines.join("\n");
}

export function buildBotSystemPrompt(input: Omit<BuildBotTurnPromptInput, "recentMessages">): string {
  const sections: Array<string> = [
    `# Identity\nYou are **${input.bot.name}** (\`@${input.bot.slug}\`), role: ${input.bot.role}.${
      input.bot.title.trim() ? ` Focus: ${input.bot.title.trim()}.` : ""
    }`,
  ];

  if (input.bot.systemPrompt.trim().length > 0) {
    sections.push(`# Persona & Instructions\n${input.bot.systemPrompt.trim()}`);
  }

  if (input.bot.cwd || input.bot.enabledSkills.length > 0) {
    const envLines: Array<string> = ["# Workspace & Capabilities"];
    if (input.bot.cwd) envLines.push(`- Working directory: \`${input.bot.cwd}\``);
    if (input.bot.enabledSkills.length > 0) {
      envLines.push(`- Enabled skills: ${input.bot.enabledSkills.join(", ")}`);
    }
    sections.push(envLines.join("\n"));
  }

  const groupSection = formatGroupRosterSection(input.room, input.bot, input.botsById);
  if (groupSection) sections.push(groupSection);

  const roomGoals = input.goals.filter((g) => g.roomId === input.room.id);
  const goalsSection = formatGoalsSection(roomGoals, input.botsById);
  if (goalsSection) sections.push(goalsSection);

  const scopedMemories = selectScopedMemories({
    room: input.room,
    bot: input.bot,
    memories: input.memories,
  });
  const memorySection = formatScopedMemoryPrompt(scopedMemories);
  if (memorySection) sections.push(memorySection);

  return sections.join("\n\n");
}

/**
 * Builds the chat completion messages array for a bot's turn.
 * Maps the current bot's own previous replies as `assistant`, while user messages
 * and other teammates' messages are clearly attributed as `user` turns.
 */
export function buildBotTurnMessages(
  input: BuildBotTurnPromptInput,
): ReadonlyArray<PromptChatMessage> {
  const systemPrompt = buildBotSystemPrompt(input);
  const messages: Array<PromptChatMessage> = [{ role: "system", content: systemPrompt }];
  const maxHistory = input.maxHistoryMessages ?? 24;
  const completedHistory = input.recentMessages
    .filter((msg) => msg.status === "completed" && msg.text.trim().length > 0)
    .slice(-maxHistory);

  for (const msg of completedHistory) {
    if (msg.sender.kind === "bot" && msg.sender.botId === input.bot.id) {
      messages.push({ role: "assistant", content: msg.text });
      continue;
    }
    if (msg.sender.kind === "bot") {
      messages.push({
        role: "user",
        content: `[${msg.sender.botName} (@${msg.sender.botSlug})]: ${msg.text}`,
      });
      continue;
    }
    if (msg.sender.kind === "system") {
      messages.push({ role: "user", content: `[System]: ${msg.text}` });
      continue;
    }
    const prefix = input.room.kind === "group" ? `[${msg.sender.label}]: ` : "";
    messages.push({ role: "user", content: `${prefix}${msg.text}` });
  }

  return messages;
}
