import type { BotMemoryEntry, BotProfile, BotRoom } from "@t3tools/contracts";

// Private bot memories are visible only in that bot's own DM room, never in group rooms.
export function selectScopedMemories(input: {
  readonly room: BotRoom;
  readonly bot: BotProfile;
  readonly memories: ReadonlyArray<BotMemoryEntry>;
}): ReadonlyArray<BotMemoryEntry> {
  const isRoomMember = input.room.memberBotIds.includes(input.bot.id);
  const matched = input.memories.filter((entry) => {
    if (entry.scope.kind === "team") return true;
    if (input.room.kind === "dm") {
      return isRoomMember && entry.scope.kind === "bot" && entry.scope.botId === input.bot.id;
    }
    return isRoomMember && entry.scope.kind === "group" && entry.scope.roomId === input.room.id;
  });

  return matched.toSorted((left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
    return right.updatedAt.localeCompare(left.updatedAt);
  });
}

function scopeBadge(entry: BotMemoryEntry): string {
  switch (entry.scope.kind) {
    case "team":
      return "TEAM";
    case "group":
      return "GROUP";
    case "bot":
      return "PRIVATE";
  }
}

export function formatScopedMemoryPrompt(
  memories: ReadonlyArray<BotMemoryEntry>,
  maxChars = 4_000,
): string {
  if (memories.length === 0) return "";
  const header = "## Scoped Memory Context\nUse these durable facts as authoritative context:";
  const truncatedNotice = "\n[Additional memory entries omitted for context budget.]";
  let output = header;

  for (const entry of memories) {
    const pinPrefix = entry.pinned ? "[PINNED] " : "";
    const normalizedContent = entry.content.trim().replace(/\n{3,}/g, "\n\n");
    const block = `\n- [${scopeBadge(entry)}] ${pinPrefix}**${entry.title}**: ${normalizedContent}`;
    if (output.length + block.length + truncatedNotice.length > maxChars) {
      return (output + truncatedNotice).slice(0, maxChars);
    }
    output += block;
  }

  return output;
}
