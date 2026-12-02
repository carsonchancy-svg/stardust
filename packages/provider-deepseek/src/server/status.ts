import {
  ProviderDriverKind,
  type ServerProviderModel,
} from "@t3tools/contracts";
import {
  buildServerProvider,
  providerModelsFromSettings,
  type ServerProviderDraft,
} from "@t3tools/provider-core/server/snapshotProbe";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { DeepSeekSettings } from "../settings.ts";
import {
  DEEPSEEK_API_PRESETS,
  defaultModelsForPreset,
  EMPTY_DEEPSEEK_MODEL_CAPABILITIES,
  parseDiscoveredOpenAiModels,
  presetRequiresApiKey,
  resolveDeepSeekApiKey,
  resolveDeepSeekBaseUrl,
} from "./catalog.ts";
import { probeOpenAiModels } from "./openaiStream.ts";

export const DEEPSEEK_DRIVER_KIND = ProviderDriverKind.make("deepseek");

function presentationForSettings(settings: DeepSeekSettings) {
  const preset = DEEPSEEK_API_PRESETS[settings.preset] ?? DEEPSEEK_API_PRESETS.deepseek;
  return {
    displayName: preset.label,
    showInteractionModeToggle: false,
    supportedRuntimeModes: ["approval-required", "auto-accept-edits", "full-access"] as const,
    reportsContextWindow: false,
  };
}

function mergeModels(
  settings: DeepSeekSettings,
  discovered: ReadonlyArray<ServerProviderModel> = [],
): ReadonlyArray<ServerProviderModel> {
  const defaults = defaultModelsForPreset(settings.preset);
  const seen = new Set(defaults.map((m) => m.slug));
  const combined = [...defaults, ...discovered.filter((m) => !seen.has(m.slug))];
  return providerModelsFromSettings(
    combined,
    settings.customModels,
    EMPTY_DEEPSEEK_MODEL_CAPABILITIES,
  );
}

export const buildInitialDeepSeekProviderSnapshot = Effect.fn(
  "buildInitialDeepSeekProviderSnapshot",
)(function* (
  settings: DeepSeekSettings,
  environment: NodeJS.ProcessEnv = process.env,
): Effect.fn.Return<ServerProviderDraft> {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const apiKey = resolveDeepSeekApiKey(settings, environment);
  const needsKey = presetRequiresApiKey(settings.preset);
  const authenticated = !needsKey || apiKey.length > 0;
  const presetLabel = (DEEPSEEK_API_PRESETS[settings.preset] ?? DEEPSEEK_API_PRESETS.deepseek).label;

  return buildServerProvider({
    driver: DEEPSEEK_DRIVER_KIND,
    presentation: presentationForSettings(settings),
    enabled: settings.enabled,
    checkedAt,
    models: mergeModels(settings),
    probe: {
      installed: true,
      version: "api-v1",
      status: authenticated ? "ready" : "warning",
      auth: authenticated
        ? { status: "authenticated", type: "apiKey", label: presetLabel }
        : { status: "unauthenticated" },
      ...(authenticated
        ? {}
        : {
            message: `Configure an API key in Settings -> Providers to activate ${presetLabel}.`,
          }),
    },
  });
});

export const checkDeepSeekProviderStatus = Effect.fn("checkDeepSeekProviderStatus")(function* (
  settings: DeepSeekSettings,
  environment: NodeJS.ProcessEnv = process.env,
): Effect.fn.Return<ServerProviderDraft> {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const baseUrl = resolveDeepSeekBaseUrl(settings);
  const apiKey = resolveDeepSeekApiKey(settings, environment);
  const needsKey = presetRequiresApiKey(settings.preset);
  const presetLabel = (DEEPSEEK_API_PRESETS[settings.preset] ?? DEEPSEEK_API_PRESETS.deepseek).label;

  if (!settings.enabled) {
    return buildServerProvider({
      driver: DEEPSEEK_DRIVER_KIND,
      presentation: presentationForSettings(settings),
      enabled: false,
      checkedAt,
      models: mergeModels(settings),
      probe: {
        installed: true,
        version: "api-v1",
        status: "ready",
        auth: apiKey.length > 0 || !needsKey
          ? { status: "authenticated", type: "apiKey", label: presetLabel }
          : { status: "unauthenticated" },
      },
    });
  }

  if (needsKey && apiKey.length === 0) {
    return buildServerProvider({
      driver: DEEPSEEK_DRIVER_KIND,
      presentation: presentationForSettings(settings),
      enabled: true,
      checkedAt,
      models: mergeModels(settings),
      probe: {
        installed: true,
        version: "api-v1",
        status: "warning",
        auth: { status: "unauthenticated" },
        message: `Missing API key for ${presetLabel} (${baseUrl}).`,
      },
    });
  }

  const probe = yield* Effect.promise(() =>
    probeOpenAiModels({
      baseUrl,
      apiKey,
      timeoutMs: 6_000,
    }),
  );

  if (!probe.ok) {
    const authFailed = probe.status === 401 || probe.status === 403;
    return buildServerProvider({
      driver: DEEPSEEK_DRIVER_KIND,
      presentation: presentationForSettings(settings),
      enabled: true,
      checkedAt,
      models: mergeModels(settings),
      probe: {
        installed: true,
        version: "api-v1",
        status: authFailed ? "error" : "warning",
        auth: authFailed
          ? { status: "unauthenticated" }
          : { status: "authenticated", type: "apiKey", label: presetLabel },
        message: probe.message,
      },
    });
  }

  const discovered = parseDiscoveredOpenAiModels(probe.payload);
  return buildServerProvider({
    driver: DEEPSEEK_DRIVER_KIND,
    presentation: presentationForSettings(settings),
    enabled: true,
    checkedAt,
    models: mergeModels(settings, discovered),
    probe: {
      installed: true,
      version: "api-v1",
      status: "ready",
      auth: { status: "authenticated", type: "apiKey", label: presetLabel },
    },
  });
});
