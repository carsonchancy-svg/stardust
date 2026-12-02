import type { BotId, BotProfile, BotRoom, BotSlug } from "@t3tools/contracts";

const FENCED_CODE_BLOCK = /```[\s\S]*?```/g;
const INLINE_CODE_SPAN = /`[^`\n]*`/g;
// Match contract BotSlug (`[a-z0-9][a-z0-9_-]{0,31}`) including trailing hyphens/underscores.
const MENTION_PATTERN = /(^|[^\w@-])@([a-z0-9][a-z0-9_-]{0,31})(?![a-z0-9_-])/gi;

export const MAX_MESSAGE_MENTIONS = 24;
export const MAX_ROOM_ORCHESTRATION_TURNS = 8;

export function extractMentionSlugs(text: string): ReadonlyArray<string> {
  const cleaned = text.replace(FENCED_CODE_BLOCK, " ").replace(INLINE_CODE_SPAN, " ");
  const seen = new Set<string>();
  const mentions: Array<string> = [];
  for (const match of cleaned.matchAll(MENTION_PATTERN)) {
    const slug = match[2]?.toLowerCase();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    mentions.push(slug);
  }
  return mentions;
}

export interface ResolveRoomTargetsInput {
  readonly room: BotRoom;
  readonly botsById: ReadonlyMap<BotId, BotProfile>;
  readonly text: string;
  /** Non-null when a bot sent the message (evaluating a bot-to-bot handoff). */
  readonly senderBotId: BotId | null;
  /** Current handoff depth (0 for direct user messages). */
  readonly handoffDepth: number;
  readonly explicitTargetBotId?: BotId;
}

export interface ResolvedRoomTargets {
  readonly targetBotIds: ReadonlyArray<BotId>;
  readonly matchedSlugs: ReadonlyArray<BotSlug>;
  readonly handoffSuppressedByDepth: boolean;
}

// DM rooms route exclusively to their bound member bot; group rooms use @mentions/Admin fallback.
export function resolveRoomTargets(input: ResolveRoomTargetsInput): ResolvedRoomTargets {
  const memberBots: Array<BotProfile> = [];
  const memberBySlug = new Map<string, BotProfile>();
  for (const memberId of input.room.memberBotIds) {
    const bot = input.botsById.get(memberId);
    if (!bot || bot.status === "paused") continue;
    memberBots.push(bot);
    memberBySlug.set(bot.slug.toLowerCase(), bot);
  }

  if (memberBots.length === 0) {
    return { targetBotIds: [], matchedSlugs: [], handoffSuppressedByDepth: false };
  }

  const rawMentions = extractMentionSlugs(input.text);
  const matchedMemberBots: Array<BotProfile> = [];
  for (const slug of rawMentions) {
    const bot = memberBySlug.get(slug);
    if (!bot) continue;
    if (input.senderBotId && bot.id === input.senderBotId) continue;
    matchedMemberBots.push(bot);
  }

  if (input.room.kind === "dm") {
    if (input.senderBotId !== null) {
      return { targetBotIds: [], matchedSlugs: [], handoffSuppressedByDepth: false };
    }
    const boundMember = memberBots[0];
    if (!boundMember) {
      return { targetBotIds: [], matchedSlugs: [], handoffSuppressedByDepth: false };
    }
    // Reject explicitTargetBotId if it does not match this DM room's sole member bot.
    if (input.explicitTargetBotId && input.explicitTargetBotId !== boundMember.id) {
      return { targetBotIds: [], matchedSlugs: [], handoffSuppressedByDepth: false };
    }
    return {
      targetBotIds: [boundMember.id],
      matchedSlugs: matchedMemberBots.slice(0, MAX_MESSAGE_MENTIONS).map((b) => b.slug),
      handoffSuppressedByDepth: false,
    };
  }

  if (input.senderBotId !== null) {
    if (matchedMemberBots.length === 0) {
      return { targetBotIds: [], matchedSlugs: [], handoffSuppressedByDepth: false };
    }
    if (input.handoffDepth >= input.room.maxHandoffDepth) {
      return {
        targetBotIds: [],
        matchedSlugs: matchedMemberBots.slice(0, MAX_MESSAGE_MENTIONS).map((b) => b.slug),
        handoffSuppressedByDepth: true,
      };
    }
    return {
      targetBotIds: matchedMemberBots.map((b) => b.id),
      matchedSlugs: matchedMemberBots.slice(0, MAX_MESSAGE_MENTIONS).map((b) => b.slug),
      handoffSuppressedByDepth: false,
    };
  }

  if (input.explicitTargetBotId) {
    const explicit = memberBots.find((b) => b.id === input.explicitTargetBotId);
    if (!explicit) {
      return { targetBotIds: [], matchedSlugs: [], handoffSuppressedByDepth: false };
    }
    return {
      targetBotIds: [explicit.id],
      matchedSlugs: [explicit.slug],
      handoffSuppressedByDepth: false,
    };
  }

  if (rawMentions.includes("all")) {
    return {
      targetBotIds: memberBots.map((b) => b.id),
      matchedSlugs: memberBots.slice(0, MAX_MESSAGE_MENTIONS).map((b) => b.slug),
      handoffSuppressedByDepth: false,
    };
  }

  if (matchedMemberBots.length > 0) {
    return {
      targetBotIds: matchedMemberBots.map((b) => b.id),
      matchedSlugs: matchedMemberBots.slice(0, MAX_MESSAGE_MENTIONS).map((b) => b.slug),
      handoffSuppressedByDepth: false,
    };
  }

  const admin =
    (input.room.adminBotId
      ? memberBots.find((b) => b.id === input.room.adminBotId)
      : undefined) ?? memberBots[0];

  return {
    targetBotIds: admin ? [admin.id] : [],
    matchedSlugs: [],
    handoffSuppressedByDepth: false,
  };
}
