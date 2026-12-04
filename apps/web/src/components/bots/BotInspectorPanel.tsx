import {
  BotId,
  type BotGoal,
  type BotGoalStage,
  type BotMemoryEntry,
  type BotMemoryScope,
  type BotProfile,
  type BotRoom,
  type BotRoutine,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import {
  BrainIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  PinIcon,
  PlayIcon,
  PlusIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  TargetIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { useUiText } from "../../i18n/useUiText";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

type InspectorTab = "config" | "memory" | "automation";

export function BotInspectorPanel({
  room,
  primaryBot,
  bots,
  providers,
  memories,
  goals,
  routines,
  onSaveBot,
  onDeleteBot,
  onSaveRoom,
  onDeleteRoom,
  onUpsertMemory,
  onDeleteMemory,
  onUpsertGoal,
  onDeleteGoal,
  onUpsertRoutine,
  onDeleteRoutine,
  onRunRoutineNow,
}: {
  readonly room: BotRoom;
  readonly primaryBot: BotProfile | null;
  readonly bots: ReadonlyArray<BotProfile>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly memories: ReadonlyArray<BotMemoryEntry>;
  readonly goals: ReadonlyArray<BotGoal>;
  readonly routines: ReadonlyArray<BotRoutine>;
  readonly onSaveBot: (bot: BotProfile) => Promise<void>;
  readonly onDeleteBot: (botId: BotId) => Promise<void>;
  readonly onSaveRoom: (room: BotRoom) => Promise<void>;
  readonly onDeleteRoom: (roomId: BotRoom["id"]) => Promise<void>;
  readonly onUpsertMemory: (input: {
    readonly scope: BotMemoryScope;
    readonly title: string;
    readonly content: string;
    readonly pinned: boolean;
  }) => Promise<void>;
  readonly onDeleteMemory: (memoryId: BotMemoryEntry["id"]) => Promise<void>;
  readonly onUpsertGoal: (input: {
    readonly id?: BotGoal["id"];
    readonly roomId: BotRoom["id"];
    readonly title: string;
    readonly description: string;
    readonly status?: BotGoal["status"];
    readonly stages: ReadonlyArray<BotGoalStage>;
  }) => Promise<void>;
  readonly onDeleteGoal: (goalId: BotGoal["id"]) => Promise<void>;
  readonly onUpsertRoutine: (input: {
    readonly id?: BotRoutine["id"];
    readonly name: string;
    readonly roomId: BotRoom["id"];
    readonly targetBotId: BotId | null;
    readonly prompt: string;
    readonly schedule: BotRoutine["schedule"];
    readonly enabled: boolean;
  }) => Promise<void>;
  readonly onDeleteRoutine: (routineId: BotRoutine["id"]) => Promise<void>;
  readonly onRunRoutineNow: (routineId: BotRoutine["id"]) => Promise<void>;
}) {
  const t = useUiText();
  const [tab, setTab] = useState<InspectorTab>("config");

  const [botName, setBotName] = useState(primaryBot?.name ?? "");
  const [botTitle, setBotTitle] = useState(primaryBot?.title ?? "");
  const [botPrompt, setBotPrompt] = useState(primaryBot?.systemPrompt ?? "");
  const [botCwd, setBotCwd] = useState(primaryBot?.cwd ?? "");
  const [botModelKey, setBotModelKey] = useState(
    primaryBot?.modelSelection
      ? `${primaryBot.modelSelection.instanceId}::${primaryBot.modelSelection.model}`
      : "auto",
  );

  const [roomName, setRoomName] = useState(room.name);
  const [roomDesc, setRoomDesc] = useState(room.description);
  const [roomAdmin, setRoomAdmin] = useState<string>(room.adminBotId ?? "");
  const [roomMembers, setRoomMembers] = useState<Array<BotId>>([...room.memberBotIds]);
  const [roomHandoff, setRoomHandoff] = useState(room.maxHandoffDepth);

  const [memScopeKind, setMemScopeKind] = useState<"scoped" | "team">("scoped");
  const [memTitle, setMemTitle] = useState("");
  const [memContent, setMemContent] = useState("");
  const [memPinned, setMemPinned] = useState(true);

  const [goalTitle, setGoalTitle] = useState("");
  const [goalStagesText, setGoalStagesText] = useState("");

  const [routineName, setRoutineName] = useState("");
  const [routinePrompt, setRoutinePrompt] = useState("");
  const [routineIntervalMin, setRoutineIntervalMin] = useState(60);

  const modelOptions = providers
    .filter((p) => p.enabled)
    .flatMap((p) => {
      const windows = p.usageLimits?.windows ?? [];
      const primaryWindow = windows.find((w) => w.kind === "weekly") ?? windows[0];
      const pct = primaryWindow ? remainingPercent(primaryWindow) : null;
      return p.models.map((m) => {
        const baseLabel = `${p.displayName ?? p.instanceId} · ${m.name}`;
        return {
          key: `${p.instanceId}::${m.slug}`,
          label: pct !== null ? t("{label} ({percent}% left)", { label: baseLabel, percent: pct }) : baseLabel,
          selection: { instanceId: p.instanceId, model: m.slug } satisfies ModelSelection,
        };
      });
    });

  const visibleMemories = memories.filter((entry) => {
    if (entry.scope.kind === "team") return true;
    if (room.kind === "dm" && primaryBot) {
      return entry.scope.kind === "bot" && entry.scope.botId === primaryBot.id;
    }
    if (room.kind === "group") {
      return entry.scope.kind === "group" && entry.scope.roomId === room.id;
    }
    return false;
  });

  const roomGoals = goals.filter((g) => g.roomId === room.id);
  const roomRoutines = routines.filter((r) => r.roomId === room.id);

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l border-border bg-card/50">
      <div className="flex items-center gap-1 border-b border-border p-2">
        <Button
          size="xs"
          variant={tab === "config" ? "secondary" : "ghost"}
          className="flex-1"
          onClick={() => setTab("config")}
        >
          <SlidersHorizontalIcon className="mr-1 size-3.5" />
          {t("Config")}
        </Button>
        <Button
          size="xs"
          variant={tab === "memory" ? "secondary" : "ghost"}
          className="flex-1"
          onClick={() => setTab("memory")}
        >
          <BrainIcon className="mr-1 size-3.5" />
          {t("Memory ({count})", { count: visibleMemories.length })}
        </Button>
        <Button
          size="xs"
          variant={tab === "automation" ? "secondary" : "ghost"}
          className="flex-1"
          onClick={() => setTab("automation")}
        >
          <CalendarClockIcon className="mr-1 size-3.5" />
          {t("Goals/Routines")}
        </Button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
        {tab === "config" ? (
          room.kind === "dm" && primaryBot ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">
                  {primaryBot.avatar} @{primaryBot.slug}
                </span>
                <Badge size="sm" variant="secondary">
                  {primaryBot.role === "chief"
                    ? t("Chief")
                    : primaryBot.role === "specialist"
                      ? t("Specialist")
                      : t("Assistant")}
                </Badge>
              </div>
              <div>
                <label className="mb-1 block text-muted-foreground">{t("Name")}</label>
                <Input value={botName} onChange={(e) => setBotName(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-muted-foreground">{t("Role Title")}</label>
                <Input value={botTitle} onChange={(e) => setBotTitle(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-muted-foreground">{t("Model Provider")}</label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  value={botModelKey}
                  onChange={(e) => setBotModelKey(e.target.value)}
                >
                  <option value="auto">
                    {t(
                      "Auto-pick ready Stardust subscription or API (GPT / Antigravity / Claude / DeepSeek)",
                    )}
                  </option>
                  {modelOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-muted-foreground">
                  {t("Working Directory (optional, Windows path)")}
                </label>
                <Input
                  value={botCwd}
                  onChange={(e) => setBotCwd(e.target.value)}
                  placeholder={t("e.g. G:\\workspace")}
                />
              </div>
              <div>
                <label className="mb-1 block text-muted-foreground">{t("System Prompt")}</label>
                <Textarea
                  rows={6}
                  value={botPrompt}
                  onChange={(e) => setBotPrompt(e.target.value)}
                />
              </div>
              <div className="flex items-center justify-between pt-1">
                <Button
                  size="sm"
                  onClick={() => {
                    const picked =
                      modelOptions.find((opt) => opt.key === botModelKey)?.selection ?? null;
                    void onSaveBot({
                      ...primaryBot,
                      name: botName.trim() || primaryBot.name,
                      title: botTitle.trim(),
                      systemPrompt: botPrompt,
                      cwd: botCwd.trim() || null,
                      modelSelection: picked,
                    });
                  }}
                >
                  {t("Save Config")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost-destructive"
                  onClick={() => void onDeleteBot(primaryBot.id)}
                >
                  <Trash2Icon className="mr-1 size-3.5" />
                  {t("Delete Bot")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="font-semibold text-foreground">{t("Group Settings")}</div>
              <div>
                <label className="mb-1 block text-muted-foreground">{t("Group Name")}</label>
                <Input value={roomName} onChange={(e) => setRoomName(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-muted-foreground">{t("Group Description")}</label>
                <Textarea
                  rows={2}
                  value={roomDesc}
                  onChange={(e) => setRoomDesc(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-muted-foreground">{t("Default Admin Bot")}</label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  value={roomAdmin}
                  onChange={(e) => setRoomAdmin(e.target.value)}
                >
                  {bots
                    .filter((b) => roomMembers.includes(b.id))
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.avatar} {b.name} (@{b.slug})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-muted-foreground">{t("Group Members")}</label>
                <div className="space-y-1">
                  {bots.map((b) => {
                    const active = roomMembers.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() =>
                          setRoomMembers((prev) =>
                            prev.includes(b.id)
                              ? prev.filter((id) => id !== b.id)
                              : [...prev, b.id],
                          )
                        }
                        className={`flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left transition ${
                          active
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border/50 text-muted-foreground hover:bg-muted/50"
                        }`}
                      >
                        <span>{b.avatar}</span>
                        <span className="truncate font-medium">{b.name}</span>
                        <span className="ml-auto text-3xs">@{b.slug}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-muted-foreground">
                  {t("Max @Handoff Depth")}
                </label>
                <Input
                  type="number"
                  min={1}
                  max={8}
                  value={roomHandoff}
                  onChange={(e) =>
                    setRoomHandoff(Math.min(8, Math.max(1, Number(e.target.value) || 3)))
                  }
                />
              </div>
              <div className="flex items-center justify-between pt-1">
                <Button
                  size="sm"
                  onClick={() =>
                    void onSaveRoom({
                      ...room,
                      name: roomName.trim() || room.name,
                      description: roomDesc.trim(),
                      adminBotId: roomAdmin ? BotId.make(roomAdmin) : null,
                      memberBotIds: roomMembers,
                      maxHandoffDepth: roomHandoff,
                    })
                  }
                >
                  {t("Save Group")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost-destructive"
                  onClick={() => void onDeleteRoom(room.id)}
                >
                  <Trash2Icon className="mr-1 size-3.5" />
                  {t("Delete Group")}
                </Button>
              </div>
            </div>
          )
        ) : null}

        {tab === "memory" ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-lg border border-border/80 bg-muted/40 p-2.5 text-2xs text-muted-foreground">
              <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-success" />
              <span>
                {room.kind === "group"
                  ? t(
                      "3-tier memory isolation active: this group reads Team + Group memory only and never exposes private DM memory.",
                    )
                  : t(
                      "3-tier memory isolation active: this DM reads Team + this bot's Private memory only.",
                    )}
              </span>
            </div>

            <div className="space-y-2 rounded-lg border border-border p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">{t("Add Persistent Memory")}</span>
                <select
                  className="rounded border border-input bg-background px-1.5 py-0.5 text-2xs"
                  value={memScopeKind}
                  onChange={(e) => setMemScopeKind(e.target.value as "scoped" | "team")}
                >
                  <option value="scoped">
                    {room.kind === "group" ? t("Group Shared Memory") : t("Bot Private Memory")}
                  </option>
                  <option value="team">{t("Team Global Memory")}</option>
                </select>
              </div>
              <Input
                value={memTitle}
                onChange={(e) => setMemTitle(e.target.value)}
                placeholder={t("Memory title (e.g. Coding conventions)")}
              />
              <Textarea
                rows={3}
                value={memContent}
                onChange={(e) => setMemContent(e.target.value)}
                placeholder={t("Durable rules, background facts, or preferences...")}
              />
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={memPinned}
                    onChange={(e) => setMemPinned(e.target.checked)}
                  />
                  {t("Pin for priority injection")}
                </label>
                <Button
                  size="sm"
                  disabled={!memTitle.trim() || !memContent.trim()}
                  onClick={async () => {
                    const scope: BotMemoryScope =
                      memScopeKind === "team"
                        ? { kind: "team" }
                        : room.kind === "group"
                          ? { kind: "group", roomId: room.id }
                          : { kind: "bot", botId: primaryBot?.id ?? room.memberBotIds[0]! };
                    await onUpsertMemory({
                      scope,
                      title: memTitle.trim(),
                      content: memContent.trim(),
                      pinned: memPinned,
                    });
                    setMemTitle("");
                    setMemContent("");
                  }}
                >
                  <PlusIcon className="mr-1 size-3.5" />
                  {t("Save Memory")}
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              {visibleMemories.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-lg border border-border/80 bg-background/70 p-2.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {entry.pinned ? <PinIcon className="size-3 shrink-0 text-warning" /> : null}
                      <span className="truncate font-medium text-foreground">{entry.title}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Badge size="sm" variant="secondary">
                        {entry.scope.kind === "team"
                          ? t("Team")
                          : entry.scope.kind === "group"
                            ? t("Group")
                            : t("Private")}
                      </Badge>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => void onDeleteMemory(entry.id)}
                      >
                        <Trash2Icon className="size-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-2xs leading-relaxed text-muted-foreground">
                    {entry.content}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {tab === "automation" ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <TargetIcon className="size-3.5 text-primary" />
                <span>{t("Shared Goals")}</span>
              </div>
              <div className="space-y-2 rounded-lg border border-border p-2.5">
                <Input
                  value={goalTitle}
                  onChange={(e) => setGoalTitle(e.target.value)}
                  placeholder={t("Goal title (e.g. Ship Windows v1.3)")}
                />
                <Textarea
                  rows={2}
                  value={goalStagesText}
                  onChange={(e) => setGoalStagesText(e.target.value)}
                  placeholder={t("One stage per line")}
                />
                <Button
                  size="sm"
                  disabled={!goalTitle.trim()}
                  onClick={async () => {
                    const lines = goalStagesText
                      .split("\n")
                      .map((l) => l.trim())
                      .filter(Boolean);
                    const stages: Array<BotGoalStage> = lines.map((line, index) => ({
                      id: `stage_${index + 1}`,
                      title: line.replace(/^\d+\.\s*/, ""),
                      assigneeBotId: room.adminBotId,
                      status: index === 0 ? "in_progress" : "pending",
                      summary: null,
                    }));
                    await onUpsertGoal({
                      roomId: room.id,
                      title: goalTitle.trim(),
                      description: "",
                      status: "active",
                      stages,
                    });
                    setGoalTitle("");
                    setGoalStagesText("");
                  }}
                >
                  <PlusIcon className="mr-1 size-3.5" />
                  {t("Add Goal")}
                </Button>
              </div>

              {roomGoals.map((goal) => (
                <div
                  key={goal.id}
                  className="rounded-lg border border-border bg-background/70 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">{goal.title}</span>
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => void onDeleteGoal(goal.id)}
                    >
                      <Trash2Icon className="size-3.5" />
                    </button>
                  </div>
                  <div className="mt-2 space-y-1">
                    {goal.stages.map((stage) => (
                      <button
                        key={stage.id}
                        type="button"
                        onClick={() => {
                          const nextStatus: BotGoalStage["status"] =
                            stage.status === "pending"
                              ? "in_progress"
                              : stage.status === "in_progress"
                                ? "completed"
                                : "pending";
                          const nextStages = goal.stages.map((s) =>
                            s.id === stage.id ? { ...s, status: nextStatus } : s,
                          );
                          void onUpsertGoal({
                            id: goal.id,
                            roomId: goal.roomId,
                            title: goal.title,
                            description: goal.description,
                            status: nextStages.every((s) => s.status === "completed")
                              ? "completed"
                              : "active",
                            stages: nextStages,
                          });
                        }}
                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-2xs hover:bg-muted/60"
                      >
                        <CheckCircle2Icon
                          className={`size-3.5 shrink-0 ${
                            stage.status === "completed"
                              ? "text-success"
                              : stage.status === "in_progress"
                                ? "text-primary"
                                : "text-muted-foreground/50"
                          }`}
                        />
                        <span
                          className={
                            stage.status === "completed"
                              ? "line-through text-muted-foreground"
                              : "text-foreground"
                          }
                        >
                          {stage.title}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2 border-t border-border pt-3">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <CalendarClockIcon className="size-3.5 text-primary" />
                <span>{t("Always-On Routines")}</span>
              </div>
              <div className="space-y-2 rounded-lg border border-border p-2.5">
                <Input
                  value={routineName}
                  onChange={(e) => setRoutineName(e.target.value)}
                  placeholder={t("Routine name (e.g. Hourly check)")}
                />
                <Textarea
                  rows={2}
                  value={routinePrompt}
                  onChange={(e) => setRoutinePrompt(e.target.value)}
                  placeholder={t("Prompt sent to the bot on schedule (supports @slug)")}
                />
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">{t("Every (min)")}</span>
                  <Input
                    type="number"
                    min={1}
                    max={10080}
                    className="h-8 w-20"
                    value={routineIntervalMin}
                    onChange={(e) =>
                      setRoutineIntervalMin(Math.max(1, Number(e.target.value) || 60))
                    }
                  />
                  <Button
                    size="sm"
                    className="ml-auto"
                    disabled={!routineName.trim() || !routinePrompt.trim()}
                    onClick={async () => {
                      await onUpsertRoutine({
                        name: routineName.trim(),
                        roomId: room.id,
                        targetBotId: room.adminBotId,
                        prompt: routinePrompt.trim(),
                        schedule: { kind: "interval", everyMinutes: routineIntervalMin },
                        enabled: true,
                      });
                      setRoutineName("");
                      setRoutinePrompt("");
                    }}
                  >
                    <PlusIcon className="mr-1 size-3.5" />
                    {t("Create Routine")}
                  </Button>
                </div>
              </div>

              {roomRoutines.map((routine) => (
                <div
                  key={routine.id}
                  className="rounded-lg border border-border bg-background/70 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-foreground">{routine.name}</span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t("Run routine now")}
                        onClick={() => void onRunRoutineNow(routine.id)}
                      >
                        <PlayIcon className="size-3" />
                      </Button>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => void onDeleteRoutine(routine.id)}
                      >
                        <Trash2Icon className="size-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 line-clamp-2 text-2xs text-muted-foreground">
                    {routine.prompt}
                  </p>
                  <div className="mt-2 flex items-center justify-between text-3xs text-muted-foreground">
                    <span>
                      {routine.schedule.kind === "interval"
                        ? t("Every {minutes} min", { minutes: routine.schedule.everyMinutes })
                        : routine.schedule.kind === "daily"
                          ? t("Daily at {time}", { time: routine.schedule.timeOfDay })
                          : t("Manual trigger")}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void onUpsertRoutine({
                          id: routine.id,
                          name: routine.name,
                          roomId: routine.roomId,
                          targetBotId: routine.targetBotId,
                          prompt: routine.prompt,
                          schedule: routine.schedule,
                          enabled: !routine.enabled,
                        })
                      }
                      className={`rounded px-1.5 py-0.5 font-medium ${
                        routine.enabled
                          ? "bg-success/15 text-success"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {routine.enabled ? t("Running") : t("Paused")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
