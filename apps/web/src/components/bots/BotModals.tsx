import {
  BotId,
  BotSlug,
  type BotProfile,
  type BotRole,
  type BotTeamTemplateSummary,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { LayoutTemplateIcon, UsersIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useUiText } from "../../i18n/useUiText";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

const AVATAR_CHOICES = ["🤖", "🧭", "⚡", "🔭", "🛡️", "🧠", "🛠️", "📡", "✍️", "🦊", "🐋", "🚀"];
const COLOR_CHOICES = ["#3B82F6", "#10B981", "#8B5CF6", "#F59E0B", "#EC4899", "#06B6D4", "#F97316"];

export function CreateBotModal({
  providers,
  onClose,
  onSubmit,
}: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onClose: () => void;
  readonly onSubmit: (input: {
    readonly slug: BotSlug;
    readonly name: string;
    readonly title: string;
    readonly avatar: string;
    readonly accentColor: string;
    readonly role: BotRole;
    readonly systemPrompt: string;
    readonly modelSelection: ModelSelection | null;
  }) => Promise<void>;
}) {
  const t = useUiText();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [avatar, setAvatar] = useState("🤖");
  const [accentColor, setAccentColor] = useState("#3B82F6");
  const [role, setRole] = useState<BotRole>("specialist");
  const [systemPrompt, setSystemPrompt] = useState(
    "You are a persistent AI digital teammate. Keep answers practical, structured, and actionable.",
  );
  const [modelKey, setModelKey] = useState("auto");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          label:
            pct !== null
              ? t("{label} ({percent}% left)", { label: baseLabel, percent: pct })
              : baseLabel,
          selection: { instanceId: p.instanceId, model: m.slug } satisfies ModelSelection,
        };
      });
    });

  const handleSubmit = async () => {
    const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!name.trim()) {
      setError(t("Please enter a bot name"));
      return;
    }
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleanSlug)) {
      setError(
        t("Slug must start with a letter or digit and use lowercase letters, digits, _ or -"),
      );
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const picked = modelOptions.find((opt) => opt.key === modelKey)?.selection ?? null;
      await onSubmit({
        slug: BotSlug.make(cleanSlug),
        name: name.trim(),
        title: title.trim(),
        avatar,
        accentColor,
        role,
        systemPrompt: systemPrompt.trim(),
        modelSelection: picked,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to create bot"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/75 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-foreground">
              {t("Create Persistent Bot")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Share your Stardust subscriptions (GPT/Codex, Antigravity, Claude) or bind DeepSeek / Grok API",
              )}
            </p>
          </div>
          <Button size="icon" variant="ghost" onClick={onClose}>
            <XIcon className="size-4" />
          </Button>
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("Name")}
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("DeepSeek Architect")}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("Handle (@slug)")}
              </label>
              <Input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="ds_arch"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("Role Title")}
              </label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("Reasoning & Architecture")}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("Role")}
              </label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
                value={role}
                onChange={(e) => setRole(e.target.value as BotRole)}
              >
                <option value="chief">{t("Chief")}</option>
                <option value="specialist">{t("Specialist")}</option>
                <option value="assistant">{t("Assistant")}</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("Model Provider")}
            </label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
              value={modelKey}
              onChange={(e) => setModelKey(e.target.value)}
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

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-1">
              {AVATAR_CHOICES.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setAvatar(emoji)}
                  className={`flex size-8 items-center justify-center rounded-md border text-base transition ${
                    avatar === emoji
                      ? "border-primary bg-primary/15"
                      : "border-transparent hover:bg-muted"
                  }`}
                >
                  {emoji}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {COLOR_CHOICES.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setAccentColor(color)}
                  className={`size-5 rounded-full border-2 ${
                    accentColor === color ? "scale-110 border-foreground" : "border-transparent"
                  }`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("System Prompt")}
            </label>
            <Textarea
              rows={4}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
            />
          </div>

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button disabled={saving} onClick={() => void handleSubmit()}>
            {saving ? t("Creating...") : t("Create Bot")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function CreateGroupModal({
  bots,
  onClose,
  onSubmit,
}: {
  readonly bots: ReadonlyArray<BotProfile>;
  readonly onClose: () => void;
  readonly onSubmit: (input: {
    readonly name: string;
    readonly description: string;
    readonly avatar: string;
    readonly adminBotId: BotId | null;
    readonly memberBotIds: ReadonlyArray<BotId>;
    readonly maxHandoffDepth: number;
  }) => Promise<void>;
}) {
  const t = useUiText();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [avatar, setAvatar] = useState("🚀");
  const [memberIds, setMemberIds] = useState<Array<BotId>>(bots.slice(0, 3).map((b) => b.id));
  const [adminBotId, setAdminBotId] = useState<string>(bots[0]?.id ?? "");
  const [maxHandoffDepth, setMaxHandoffDepth] = useState(3);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleMember = (id: BotId) => {
    setMemberIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async () => {
    if (!name.trim()) {
      setError(t("Please enter a group name"));
      return;
    }
    if (memberIds.length === 0) {
      setError(t("Select at least 1 bot for the group"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const resolvedAdmin = memberIds.includes(BotId.make(adminBotId))
        ? BotId.make(adminBotId)
        : (memberIds[0] ?? null);
      await onSubmit({
        name: name.trim(),
        description: description.trim(),
        avatar,
        adminBotId: resolvedAdmin,
        memberBotIds: memberIds,
        maxHandoffDepth,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to create group"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/75 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UsersIcon className="size-4 text-primary" />
            <h3 className="text-base font-semibold text-foreground">
              {t("Create Multi-Bot Group")}
            </h3>
          </div>
          <Button size="icon" variant="ghost" onClick={onClose}>
            <XIcon className="size-4" />
          </Button>
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-4 gap-3">
            <div className="col-span-3">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("Group Name")}
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("Windows Release Squad")}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("Icon")}
              </label>
              <Input value={avatar} onChange={(e) => setAvatar(e.target.value)} maxLength={4} />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("Group Description")}
            </label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("Design, coding, Codex review, and Windows packaging")}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
              {t("Select Member Bots")}
            </label>
            <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg border border-border p-2">
              {bots.map((bot) => {
                const selected = memberIds.includes(bot.id);
                return (
                  <button
                    key={bot.id}
                    type="button"
                    onClick={() => toggleMember(bot.id)}
                    className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition ${
                      selected
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-transparent bg-muted/40 text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    <span>{bot.avatar}</span>
                    <span className="truncate font-medium">{bot.name}</span>
                    <span className="ml-auto text-3xs opacity-75">@{bot.slug}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("Default Admin Bot (when unmentioned)")}
              </label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
                value={adminBotId}
                onChange={(e) => setAdminBotId(e.target.value)}
              >
                {bots
                  .filter((b) => memberIds.includes(b.id))
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.avatar} {b.name} (@{b.slug})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("Max Handoff Depth (loop guard)")}
              </label>
              <Input
                type="number"
                min={1}
                max={8}
                value={maxHandoffDepth}
                onChange={(e) =>
                  setMaxHandoffDepth(Math.min(8, Math.max(1, Number(e.target.value) || 3)))
                }
              />
            </div>
          </div>

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button disabled={saving} onClick={() => void handleSubmit()}>
            {saving ? t("Creating...") : t("Create Group")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function TemplatesModal({
  templates,
  onClose,
  onApply,
}: {
  readonly templates: ReadonlyArray<BotTeamTemplateSummary>;
  readonly onClose: () => void;
  readonly onApply: (templateId: BotTeamTemplateSummary["id"]) => Promise<void>;
}) {
  const t = useUiText();
  const [applyingId, setApplyingId] = useState<string | null>(null);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/75 p-4 backdrop-blur-xs">
      <div className="w-full max-w-xl rounded-xl border border-border bg-card p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <LayoutTemplateIcon className="size-4 text-primary" />
            <h3 className="text-base font-semibold text-foreground">{t("Bot Team Templates")}</h3>
          </div>
          <Button size="icon" variant="ghost" onClick={onClose}>
            <XIcon className="size-4" />
          </Button>
        </div>
        <p className="mb-4 text-xs text-muted-foreground">
          {t(
            "Import a ready-made squad of bots, group room, and starter team memory without overwriting existing @slugs.",
          )}
        </p>

        <div className="space-y-2.5">
          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="flex items-start justify-between gap-3 rounded-lg border border-border bg-background/60 p-3.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-foreground">{tpl.name}</span>
                  <Badge size="sm" variant="secondary">
                    {tpl.badge}
                  </Badge>
                  <span className="text-2xs text-muted-foreground">
                    {t("{count} bots · Room {name}", {
                      count: tpl.botCount,
                      name: tpl.groupName,
                    })}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {tpl.description}
                </p>
              </div>
              <Button
                size="sm"
                disabled={applyingId !== null}
                onClick={async () => {
                  setApplyingId(tpl.id);
                  try {
                    await onApply(tpl.id);
                    onClose();
                  } finally {
                    setApplyingId(null);
                  }
                }}
              >
                {applyingId === tpl.id ? t("Importing...") : t("Import")}
              </Button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
