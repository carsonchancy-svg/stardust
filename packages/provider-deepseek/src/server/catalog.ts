import type { ModelCapabilities, ServerProviderModel } from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import type { DeepSeekApiPreset, DeepSeekSettings } from "../settings.ts";

export interface OpenAiCompatiblePresetConfig {
  readonly preset: DeepSeekApiPreset;
  readonly label: string;
  readonly defaultBaseUrl: string;
  readonly requiresApiKey: boolean;
  readonly envKeyNames: ReadonlyArray<string>;
  readonly defaultModels: ReadonlyArray<ServerProviderModel>;
}

export const EMPTY_DEEPSEEK_MODEL_CAPABILITIES: ModelCapabilities = createModelCapabilities({
  optionDescriptors: [],
});

const REASONER_CAPABILITIES: ModelCapabilities = createModelCapabilities({
  optionDescriptors: [
    {
      id: "reasoningEffort",
      label: "Reasoning",
      type: "select",
      currentValue: "medium",
      options: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium", isDefault: true },
        { id: "high", label: "High" },
      ],
    },
  ],
});

export const DEEPSEEK_API_PRESETS: Record<DeepSeekApiPreset, OpenAiCompatiblePresetConfig> = {
  deepseek: {
    preset: "deepseek",
    label: "DeepSeek",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    requiresApiKey: true,
    envKeyNames: ["DEEPSEEK_API_KEY"],
    defaultModels: [
      {
        slug: "deepseek-chat",
        name: "DeepSeek Chat (V3)",
        shortName: "V3",
        isCustom: false,
        capabilities: EMPTY_DEEPSEEK_MODEL_CAPABILITIES,
      },
      {
        slug: "deepseek-reasoner",
        name: "DeepSeek Reasoner (R1)",
        shortName: "R1",
        isCustom: false,
        capabilities: REASONER_CAPABILITIES,
      },
    ],
  },
  "xai-grok": {
    preset: "xai-grok",
    label: "xAI Grok API",
    defaultBaseUrl: "https://api.x.ai/v1",
    requiresApiKey: true,
    envKeyNames: ["XAI_API_KEY", "GROK_API_KEY"],
    defaultModels: [
      {
        slug: "grok-4",
        name: "Grok 4",
        shortName: "Grok 4",
        isCustom: false,
        capabilities: REASONER_CAPABILITIES,
      },
      {
        slug: "grok-3",
        name: "Grok 3",
        shortName: "Grok 3",
        isCustom: false,
        capabilities: EMPTY_DEEPSEEK_MODEL_CAPABILITIES,
      },
      {
        slug: "grok-3-mini",
        name: "Grok 3 Mini",
        shortName: "Grok 3 Mini",
        isCustom: false,
        capabilities: REASONER_CAPABILITIES,
      },
    ],
  },
  openrouter: {
    preset: "openrouter",
    label: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    requiresApiKey: true,
    envKeyNames: ["OPENROUTER_API_KEY"],
    defaultModels: [
      {
        slug: "deepseek/deepseek-r1",
        name: "DeepSeek R1 (OpenRouter)",
        shortName: "DS R1",
        isCustom: false,
        capabilities: REASONER_CAPABILITIES,
      },
      {
        slug: "deepseek/deepseek-chat",
        name: "DeepSeek V3 (OpenRouter)",
        shortName: "DS V3",
        isCustom: false,
        capabilities: EMPTY_DEEPSEEK_MODEL_CAPABILITIES,
      },
      {
        slug: "x-ai/grok-4",
        name: "Grok 4 (OpenRouter)",
        shortName: "Grok 4",
        isCustom: false,
        capabilities: REASONER_CAPABILITIES,
      },
    ],
  },
  ollama: {
    preset: "ollama",
    label: "Ollama (Local)",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    requiresApiKey: false,
    envKeyNames: ["OLLAMA_API_KEY"],
    defaultModels: [
      {
        slug: "deepseek-r1:latest",
        name: "DeepSeek R1 (Local Ollama)",
        shortName: "R1 Local",
        isCustom: false,
        capabilities: REASONER_CAPABILITIES,
      },
      {
        slug: "qwen2.5-coder:latest",
        name: "Qwen 2.5 Coder (Local Ollama)",
        shortName: "Qwen Coder",
        isCustom: false,
        capabilities: EMPTY_DEEPSEEK_MODEL_CAPABILITIES,
      },
    ],
  },
  custom: {
    preset: "custom",
    label: "OpenAI-Compatible API",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    requiresApiKey: true,
    envKeyNames: [],
    defaultModels: [
      {
        slug: "deepseek-chat",
        name: "DeepSeek Chat",
        shortName: "Chat",
        isCustom: false,
        capabilities: EMPTY_DEEPSEEK_MODEL_CAPABILITIES,
      },
      {
        slug: "deepseek-reasoner",
        name: "DeepSeek Reasoner",
        shortName: "Reasoner",
        isCustom: false,
        capabilities: REASONER_CAPABILITIES,
      },
    ],
  },
};

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : DEEPSEEK_API_PRESETS.deepseek.defaultBaseUrl;
}

export function resolveDeepSeekBaseUrl(
  settings: Pick<DeepSeekSettings, "preset" | "baseUrl">,
): string {
  const presetConfig = DEEPSEEK_API_PRESETS[settings.preset] ?? DEEPSEEK_API_PRESETS.deepseek;
  const override = settings.baseUrl.trim();
  return normalizeBaseUrl(override.length > 0 ? override : presetConfig.defaultBaseUrl);
}

export function resolveDeepSeekApiKey(
  settings: Pick<DeepSeekSettings, "preset" | "baseUrl" | "apiKey">,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const literal = typeof settings.apiKey === "string" ? settings.apiKey.trim() : "";
  if (literal.length > 0) return literal;
  const presetConfig = DEEPSEEK_API_PRESETS[settings.preset] ?? DEEPSEEK_API_PRESETS.deepseek;
  if (presetConfig.envKeyNames.length === 0) return "";
  // Never leak host environment API keys to a custom or overridden endpoint.
  if (resolveDeepSeekBaseUrl(settings) !== normalizeBaseUrl(presetConfig.defaultBaseUrl)) {
    return "";
  }
  for (const envName of presetConfig.envKeyNames) {
    const fromEnv = environment[envName]?.trim();
    if (fromEnv && fromEnv.length > 0) return fromEnv;
  }
  return "";
}

export function presetRequiresApiKey(preset: DeepSeekApiPreset): boolean {
  return (DEEPSEEK_API_PRESETS[preset] ?? DEEPSEEK_API_PRESETS.deepseek).requiresApiKey;
}

export function defaultModelsForPreset(preset: DeepSeekApiPreset): ReadonlyArray<ServerProviderModel> {
  return (DEEPSEEK_API_PRESETS[preset] ?? DEEPSEEK_API_PRESETS.deepseek).defaultModels;
}

export function isReasoningModelSlug(slug: string): boolean {
  const lower = slug.toLowerCase();
  return (
    lower.includes("reasoner") ||
    lower.includes("deepseek-r1") ||
    lower.includes("grok-4") ||
    lower.includes("grok-3-mini") ||
    lower.includes("thinking")
  );
}

export function parseDiscoveredOpenAiModels(payload: unknown): ReadonlyArray<ServerProviderModel> {
  if (typeof payload !== "object" || payload === null) return [];
  const data = (payload as { readonly data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const models: ServerProviderModel[] = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null) continue;
    const rawId = (item as { readonly id?: unknown }).id;
    if (typeof rawId !== "string") continue;
    const slug = rawId.trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const rawName = (item as { readonly name?: unknown }).name;
    const name = typeof rawName === "string" && rawName.trim().length > 0 ? rawName.trim() : slug;
    models.push({
      slug,
      name,
      isCustom: false,
      capabilities: isReasoningModelSlug(slug)
        ? REASONER_CAPABILITIES
        : EMPTY_DEEPSEEK_MODEL_CAPABILITIES,
    });
  }
  return models;
}
