import {
  BotId,
  BotRoomId,
  type BotMessage,
  type BotProfile,
  type BotRoom,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  AlertCircleIcon,
  ArrowRightLeftIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  LayoutTemplateIcon,
  PanelRightIcon,
  PlusIcon,
  SearchIcon,
  SendHorizontalIcon,
  SettingsIcon,
  SquareIcon,
  UsersIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "../../env";
import { useUiText } from "../../i18n/useUiText";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { BotInspectorPanel } from "./BotInspectorPanel";
import { CreateBotModal, CreateGroupModal, TemplatesModal } from "./BotModals";

export interface BotsSearch {
  readonly room?: string;
}

function StatusDot({ status }: { readonly status: BotProfile["status"] }) {
  const color =
    status === "working"
      ? "bg-info"
      : status === "error"
        ? "bg-destructive"
        : status === "paused"
          ? "bg-muted-foreground/40"
          : "bg-success";
  return <span className={`inline-block size-2 shrink-0 rounded-full ${color}`} />;
}

function BotMessageRow({
  message,
  botsById,
}: {
  readonly message: BotMessage;
  readonly botsById: ReadonlyMap<BotId, BotProfile>;
}) {
  const t = useUiText();
  const [reasoningOpen, setReasoningOpen] = useState(false);

  if (message.sender.kind === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[78%] rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground shadow-xs">
          <div className="mb-0.5 text-3xs opacity-75">{message.sender.label}</div>
          <div className="whitespace-pre-wrap break-words leading-relaxed">{message.text}</div>
        </div>
      </div>
    );
  }

  if (message.sender.kind === "system") {
    return (
      <div className="flex justify-center">
        <span className="rounded-full bg-muted px-3 py-1 text-2xs text-muted-foreground">
          {message.text}
        </span>
      </div>
    );
  }

  const bot = botsById.get(message.sender.botId);
  const handoffSource = message.handoffFromBotId
    ? botsById.get(message.handoffFromBotId)
    : undefined;

  return (
    <div className="flex items-start gap-2.5">
      <div
        className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-border/60 text-base shadow-xs"
        style={{ backgroundColor: bot ? `${bot.accentColor}22` : undefined }}
      >
        {bot?.avatar ?? "🤖"}
      </div>
      <div className="min-w-0 max-w-[82%] flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-foreground">{message.sender.botName}</span>
          <span className="text-2xs text-muted-foreground">@{message.sender.botSlug}</span>
          {message.sender.modelLabel ? (
            <Badge size="sm" variant="secondary">
              {message.sender.modelLabel}
            </Badge>
          ) : null}
          {handoffSource ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-3xs text-primary">
              <ArrowRightLeftIcon className="size-2.5" />
              {t("Handoff from @{slug}", { slug: handoffSource.slug })}
            </span>
          ) : null}
          {message.status === "streaming" ? (
            <span className="text-3xs text-info">{t("Streaming...")}</span>
          ) : null}
          {message.status === "interrupted" ? (
            <span className="text-3xs text-warning">{t("Interrupted")}</span>
          ) : null}
        </div>

        {message.reasoning ? (
          <div className="mb-1.5 rounded-lg border border-border/70 bg-muted/40">
            <button
              type="button"
              onClick={() => setReasoningOpen((open) => !open)}
              className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
            >
              {reasoningOpen ? (
                <ChevronDownIcon className="size-3.5" />
              ) : (
                <ChevronRightIcon className="size-3.5" />
              )}
              <span>{t("Reasoning process ({count} chars)", { count: message.reasoning.length })}</span>
            </button>
            {reasoningOpen ? (
              <div className="border-t border-border/60 px-3 py-2 font-mono text-2xs whitespace-pre-wrap text-muted-foreground">
                {message.reasoning}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="rounded-2xl rounded-tl-sm border border-border/80 bg-card px-4 py-2.5 text-sm text-foreground shadow-xs">
          {message.status === "error" ? (
            <div className="flex items-start gap-2 text-xs text-destructive">
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
              <span className="whitespace-pre-wrap">
                {message.errorMessage ?? t("Execution failed")}
              </span>
            </div>
          ) : (
            <div className="whitespace-pre-wrap break-words leading-relaxed">
              {message.text || (message.status === "streaming" ? t("Thinking...") : "")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function BotsPage() {
  const t = useUiText();
  const search = useSearch({ from: "/_chat/bots" });
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const providersByEnvironment = useEnvironmentProviders();
  const providers = environmentId ? (providersByEnvironment.get(environmentId) ?? []) : [];

  const liveQuery = useEnvironmentQuery(
    environmentId ? serverEnvironment.botsLive({ environmentId, input: {} }) : null,
  );
  const snapshot = liveQuery.data?.snapshot ?? null;
  const liveMessagesByRoom = liveQuery.data?.liveMessagesByRoom ?? {};

  const [filterText, setFilterText] = useState("");
  const [composerText, setComposerText] = useState("");
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [createBotOpen, setCreateBotOpen] = useState(false);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const endOfMessagesRef = useRef<HTMLDivElement | null>(null);

  const upsertBotCmd = useAtomCommand(serverEnvironment.botsUpsertBot, { label: "bot upsert" });
  const deleteBotCmd = useAtomCommand(serverEnvironment.botsDeleteBot, { label: "bot delete" });
  const upsertRoomCmd = useAtomCommand(serverEnvironment.botsUpsertRoom, { label: "room upsert" });
  const deleteRoomCmd = useAtomCommand(serverEnvironment.botsDeleteRoom, { label: "room delete" });
  const sendMessageCmd = useAtomCommand(serverEnvironment.botsSendMessage, { label: "bot send" });
  const stopRoomCmd = useAtomCommand(serverEnvironment.botsStopRoom, { label: "bot stop" });
  const upsertMemoryCmd = useAtomCommand(serverEnvironment.botsUpsertMemory, {
    label: "bot memory upsert",
  });
  const deleteMemoryCmd = useAtomCommand(serverEnvironment.botsDeleteMemory, {
    label: "bot memory delete",
  });
  const upsertGoalCmd = useAtomCommand(serverEnvironment.botsUpsertGoal, {
    label: "bot goal upsert",
  });
  const deleteGoalCmd = useAtomCommand(serverEnvironment.botsDeleteGoal, {
    label: "bot goal delete",
  });
  const upsertRoutineCmd = useAtomCommand(serverEnvironment.botsUpsertRoutine, {
    label: "bot routine upsert",
  });
  const deleteRoutineCmd = useAtomCommand(serverEnvironment.botsDeleteRoutine, {
    label: "bot routine delete",
  });
  const runRoutineNowCmd = useAtomCommand(serverEnvironment.botsRunRoutineNow, {
    label: "bot routine run",
  });
  const applyTemplateCmd = useAtomCommand(serverEnvironment.botsApplyTemplate, {
    label: "bot apply template",
  });

  const bots = snapshot?.bots ?? [];
  const rooms = snapshot?.rooms ?? [];
  const botsById = new Map<BotId, BotProfile>(bots.map((bot) => [bot.id, bot]));

  const selectedRoom: BotRoom | null =
    rooms.length === 0
      ? null
      : (search.room ? rooms.find((r) => r.id === search.room) : undefined) ??
        rooms.find((r) => r.kind === "group") ??
        rooms[0] ??
        null;

  const historyQuery = useEnvironmentQuery(
    environmentId && selectedRoom
      ? serverEnvironment.botsGetMessages({
          environmentId,
          input: { roomId: selectedRoom.id, limit: 120 },
        })
      : null,
  );

  const mergedMessages = (() => {
    if (!selectedRoom) return [];
    const byId = new Map<string, BotMessage>();
    for (const msg of historyQuery.data?.messages ?? []) {
      byId.set(msg.id, msg);
    }
    for (const msg of liveMessagesByRoom[selectedRoom.id] ?? []) {
      byId.set(msg.id, msg);
    }
    return Array.from(byId.values()).toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  })();

  const scrollKey = `${selectedRoom?.id ?? ""}:${mergedMessages.length}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the message list DOM scrolled to the newest message.
  useEffect(() => {
    if (scrollKey.length > 0) {
      endOfMessagesRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [scrollKey]);

  const activeRoomIds = new Set(snapshot?.activeRoomIds ?? []);
  const isSelectedRoomActive = selectedRoom ? activeRoomIds.has(selectedRoom.id) : false;

  const filteredGroupRooms = rooms.filter(
    (r) =>
      r.kind === "group" &&
      (filterText.trim() === "" ||
        r.name.toLowerCase().includes(filterText.trim().toLowerCase())),
  );
  const filteredDmRooms = rooms.filter((r) => {
    if (r.kind !== "dm") return false;
    if (filterText.trim() === "") return true;
    const q = filterText.trim().toLowerCase();
    const bot = r.memberBotIds[0] ? botsById.get(r.memberBotIds[0]) : undefined;
    return (
      r.name.toLowerCase().includes(q) ||
      (bot?.slug.toLowerCase().includes(q) ?? false) ||
      (bot?.title.toLowerCase().includes(q) ?? false)
    );
  });

  const primaryBotForRoom =
    selectedRoom?.kind === "dm" && selectedRoom.memberBotIds[0]
      ? (botsById.get(selectedRoom.memberBotIds[0]) ?? null)
      : null;

  const roomMembers = (selectedRoom?.memberBotIds ?? [])
    .map((id) => botsById.get(id))
    .filter((b): b is BotProfile => b !== undefined);

  const mentionQueryMatch =
    selectedRoom?.kind === "group" ? composerText.match(/@([a-z0-9_-]*)$/i) : null;
  const allMembersLabel = t("All room members");
  const mentionSuggestions = (() => {
    if (!mentionQueryMatch) return [];
    const q = (mentionQueryMatch[1] ?? "").toLowerCase();
    const items: Array<{ readonly slug: string; readonly label: string; readonly avatar: string }> = [
      { slug: "all", label: allMembersLabel, avatar: "📢" },
      ...roomMembers.map((m) => ({ slug: m.slug, label: m.name, avatar: m.avatar })),
    ];
    return items.filter(
      (item) => item.slug.startsWith(q) || item.label.toLowerCase().includes(q),
    );
  })();

  const insertMention = (slug: string) => {
    if (mentionQueryMatch) {
      setComposerText((prev) => prev.replace(/@[a-z0-9_-]*$/i, `@${slug} `));
    } else {
      setComposerText((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@${slug} `);
    }
  };

  const handleSend = async () => {
    if (!environmentId || !selectedRoom || !composerText.trim()) return;
    const text = composerText.trim();
    setComposerText("");
    await sendMessageCmd({
      environmentId,
      input: { roomId: selectedRoom.id, text },
    });
  };

  const selectRoom = (roomId: BotRoomId) => {
    void navigate({ to: "/bots", search: { room: roomId }, replace: true });
  };

  const inspectorKey = selectedRoom
    ? `${selectedRoom.id}:${selectedRoom.updatedAt}:${primaryBotForRoom?.updatedAt ?? ""}`
    : "none";

  return (
    <SidebarInset className="flex h-dvh flex-col overflow-hidden">
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between border-b border-border"
        showQuota
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <BotIcon className="size-4 shrink-0 text-primary" />
          <h1 className="truncate text-sm font-semibold text-foreground">
            {t("Stardust Bot Workbench")}
          </h1>
          <Badge size="sm" variant="secondary" className="hidden 2xl:inline-flex">
            {t("Shared with Stardust")}
          </Badge>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setTemplatesOpen(true)}>
            <LayoutTemplateIcon className="mr-1 size-3.5" />
            {t("Templates")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setCreateGroupOpen(true)}>
            <UsersIcon className="mr-1 size-3.5" />
            {t("New Group")}
          </Button>
          <Button size="sm" onClick={() => setCreateBotOpen(true)}>
            <PlusIcon className="mr-1 size-3.5" />
            {t("New Bot")}
          </Button>
          <Button
            size="icon"
            variant={inspectorOpen ? "secondary" : "ghost"}
            aria-label={t("Toggle inspector panel")}
            onClick={() => setInspectorOpen((open) => !open)}
          >
            <PanelRightIcon className="size-4" />
          </Button>
        </div>
      </WorkspacePageHeader>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex h-full w-72 shrink-0 flex-col border-r border-border bg-card/40">
          <div className="p-2.5">
            <div className="flex items-center gap-1.5">
              <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <Input
                size="sm"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={t("Search bots or group rooms...")}
              />
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-2 pb-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between px-2 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
                <span>{t("Group Rooms ({count})", { count: filteredGroupRooms.length })}</span>
              </div>
              <div className="space-y-0.5">
                {filteredGroupRooms.map((room) => {
                  const selected = selectedRoom?.id === room.id;
                  const working = activeRoomIds.has(room.id);
                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => selectRoom(room.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                        selected
                          ? "bg-primary/12 text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      }`}
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-base">
                        {room.avatar}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">
                            {room.name}
                          </span>
                          {working ? (
                            <span className="size-2 shrink-0 rounded-full bg-info" />
                          ) : null}
                        </div>
                        <div className="truncate text-2xs text-muted-foreground">
                          {t("{count} members · {description}", {
                            count: room.memberBotIds.length,
                            description: room.description || t("Group collaboration"),
                          })}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between px-2 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
                <span>{t("Persistent Bots ({count})", { count: filteredDmRooms.length })}</span>
              </div>
              <div className="space-y-0.5">
                {filteredDmRooms.map((room) => {
                  const bot = room.memberBotIds[0] ? botsById.get(room.memberBotIds[0]) : undefined;
                  const selected = selectedRoom?.id === room.id;
                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => selectRoom(room.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                        selected
                          ? "bg-primary/12 text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      }`}
                    >
                      <span
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-base"
                        style={{ backgroundColor: bot ? `${bot.accentColor}22` : undefined }}
                      >
                        {bot?.avatar ?? room.avatar}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">
                            {bot?.name ?? room.name}
                          </span>
                          {bot ? <StatusDot status={bot.status} /> : null}
                        </div>
                        <div className="flex items-center gap-1.5 truncate text-2xs text-muted-foreground">
                          <span>@{bot?.slug ?? "bot"}</span>
                          <span>·</span>
                          <span className="truncate">
                            {bot?.modelSelection?.model ?? t("Auto model")}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="border-t border-border p-2.5">
            <Button
              size="xs"
              variant="outline"
              className="w-full justify-start overflow-hidden"
              onClick={() => void navigate({ to: "/settings/providers" })}
            >
              <SettingsIcon className="mr-1.5 size-3.5 shrink-0" />
              <span className="truncate">{t("Subscriptions & APIs")}</span>
            </Button>
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          {selectedRoom ? (
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card/30 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">{selectedRoom.avatar}</span>
                    <h2 className="truncate text-sm font-semibold text-foreground">
                      {selectedRoom.name}
                    </h2>
                    <Badge size="sm" variant="secondary">
                      {selectedRoom.kind === "group" ? t("Group Chat") : t("1:1 Persistent DM")}
                    </Badge>
                  </div>
                  {selectedRoom.description ? (
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {selectedRoom.description}
                    </p>
                  ) : null}
                </div>

                {selectedRoom.kind === "group" ? (
                  <div className="flex flex-wrap items-center gap-1">
                    {roomMembers.map((member) => (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => insertMention(member.slug)}
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-2xs text-foreground hover:border-primary"
                        aria-label={t("Click to mention @{slug}", { slug: member.slug })}
                      >
                        <span>{member.avatar}</span>
                        <span>@{member.slug}</span>
                        {selectedRoom.adminBotId === member.id ? (
                          <span className="text-3xs text-primary">{t("Admin")}</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
                {mergedMessages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center">
                    <div className="mb-3 text-4xl">{selectedRoom.avatar}</div>
                    <h3 className="text-sm font-semibold text-foreground">
                      {t("Start chatting with {name}", { name: selectedRoom.name })}
                    </h3>
                    <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                      {selectedRoom.kind === "group"
                        ? t(
                            "Send directly to let the Admin Bot reply, or use @slug / @all to route teammates. Bots can also hand off work via @slug.",
                          )
                        : t(
                            "Persistent 1:1 DM with private memory and a dedicated model. Edit persona, switch DeepSeek / Grok / Codex models, or add routines on the right.",
                          )}
                    </p>
                  </div>
                ) : (
                  mergedMessages.map((msg) => (
                    <BotMessageRow key={msg.id} message={msg} botsById={botsById} />
                  ))
                )}
                <div ref={endOfMessagesRef} />
              </div>

              <div className="relative shrink-0 border-t border-border bg-card/40 p-3">
                {mentionSuggestions.length > 0 ? (
                  <div className="absolute right-3 bottom-full left-3 mb-1.5 max-w-sm rounded-lg border border-border bg-popover p-1 shadow-lg">
                    {mentionSuggestions.map((item) => (
                      <button
                        key={item.slug}
                        type="button"
                        onClick={() => insertMention(item.slug)}
                        className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-accent"
                      >
                        <span>{item.avatar}</span>
                        <span className="font-medium text-foreground">@{item.slug}</span>
                        <span className="text-muted-foreground">{item.label}</span>
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="flex items-end gap-2">
                  <Textarea
                    rows={2}
                    className="min-h-11 flex-1 resize-none"
                    value={composerText}
                    onChange={(e) => setComposerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={
                      selectedRoom.kind === "group"
                        ? t(
                            "Message group (supports @slug or @all, Enter to send, Shift+Enter for newline)...",
                          )
                        : t("Message {name} (Enter to send, Shift+Enter for newline)...", {
                            name: selectedRoom.name,
                          })
                    }
                  />
                  {isSelectedRoomActive ? (
                    <Button
                      variant="destructive"
                      size="icon"
                      aria-label={t("Stop active bot run")}
                      onClick={() =>
                        environmentId
                          ? void stopRoomCmd({ environmentId, input: { roomId: selectedRoom.id } })
                          : undefined
                      }
                    >
                      <SquareIcon className="size-4" />
                    </Button>
                  ) : null}
                  <Button
                    disabled={!composerText.trim() || !environmentId}
                    onClick={() => void handleSend()}
                  >
                    <SendHorizontalIcon className="mr-1 size-4" />
                    {t("Send")}
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
              <BotIcon className="size-10 text-muted-foreground/50" />
              <div className="text-sm font-medium text-foreground">
                {liveQuery.isPending
                  ? t("Connecting to Bot Workbench...")
                  : t("No bots or group rooms yet")}
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => setTemplatesOpen(true)}>
                  {t("Import Starter Squad")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setCreateBotOpen(true)}>
                  {t("Create First Bot")}
                </Button>
              </div>
            </div>
          )}
        </main>

        {inspectorOpen && selectedRoom && environmentId ? (
          <BotInspectorPanel
            key={inspectorKey}
            room={selectedRoom}
            primaryBot={primaryBotForRoom}
            bots={bots}
            providers={providers}
            memories={snapshot?.memories ?? []}
            goals={snapshot?.goals ?? []}
            routines={snapshot?.routines ?? []}
            onSaveBot={async (bot) => {
              await upsertBotCmd({
                environmentId,
                input: {
                  id: bot.id,
                  slug: bot.slug,
                  name: bot.name,
                  title: bot.title,
                  avatar: bot.avatar,
                  accentColor: bot.accentColor,
                  role: bot.role,
                  systemPrompt: bot.systemPrompt,
                  modelSelection: bot.modelSelection,
                  projectId: bot.projectId,
                  cwd: bot.cwd,
                  runtimeMode: bot.runtimeMode,
                  enabledSkills: [...bot.enabledSkills],
                },
              });
            }}
            onDeleteBot={async (botId) => {
              await deleteBotCmd({ environmentId, input: { botId } });
            }}
            onSaveRoom={async (room) => {
              await upsertRoomCmd({
                environmentId,
                input: {
                  id: room.id,
                  kind: room.kind,
                  name: room.name,
                  description: room.description,
                  avatar: room.avatar,
                  adminBotId: room.adminBotId,
                  memberBotIds: [...room.memberBotIds],
                  maxHandoffDepth: room.maxHandoffDepth,
                },
              });
            }}
            onDeleteRoom={async (roomId) => {
              await deleteRoomCmd({ environmentId, input: { roomId } });
            }}
            onUpsertMemory={async (input) => {
              await upsertMemoryCmd({ environmentId, input });
            }}
            onDeleteMemory={async (memoryId) => {
              await deleteMemoryCmd({ environmentId, input: { memoryId } });
            }}
            onUpsertGoal={async (input) => {
              await upsertGoalCmd({ environmentId, input });
            }}
            onDeleteGoal={async (goalId) => {
              await deleteGoalCmd({ environmentId, input: { goalId } });
            }}
            onUpsertRoutine={async (input) => {
              await upsertRoutineCmd({ environmentId, input });
            }}
            onDeleteRoutine={async (routineId) => {
              await deleteRoutineCmd({ environmentId, input: { routineId } });
            }}
            onRunRoutineNow={async (routineId) => {
              await runRoutineNowCmd({ environmentId, input: { routineId } });
            }}
          />
        ) : null}
      </div>

      {createBotOpen && environmentId ? (
        <CreateBotModal
          providers={providers}
          onClose={() => setCreateBotOpen(false)}
          onSubmit={async (input) => {
            await upsertBotCmd({ environmentId, input });
          }}
        />
      ) : null}

      {createGroupOpen && environmentId ? (
        <CreateGroupModal
          bots={bots}
          onClose={() => setCreateGroupOpen(false)}
          onSubmit={async (input) => {
            await upsertRoomCmd({
              environmentId,
              input: {
                kind: "group",
                ...input,
              },
            });
          }}
        />
      ) : null}

      {templatesOpen && environmentId ? (
        <TemplatesModal
          templates={snapshot?.templates ?? []}
          onClose={() => setTemplatesOpen(false)}
          onApply={async (templateId) => {
            await applyTemplateCmd({ environmentId, input: { templateId } });
          }}
        />
      ) : null}
    </SidebarInset>
  );
}
