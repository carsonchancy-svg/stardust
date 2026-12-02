// Shared with the client settings form; keep schema code browser-safe.
import {
  CustomModelSetting,
  makeProviderSettingsSchema,
  SettingsSecretValue,
  TrimmedString,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const DeepSeekApiPreset = Schema.Literals([
  "deepseek",
  "xai-grok",
  "openrouter",
  "ollama",
  "custom",
]);
export type DeepSeekApiPreset = typeof DeepSeekApiPreset.Type;

export const DeepSeekSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    preset: DeepSeekApiPreset.pipe(
      Schema.withDecodingDefault(Effect.succeed("deepseek" as const)),
      Schema.annotateKey({
        title: "API preset",
        description:
          "Endpoint preset (DeepSeek Official, xAI Grok API, OpenRouter, local Ollama, or custom OpenAI-compatible gateway).",
      }),
    ),
    baseUrl: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Base URL override",
        description:
          "Optional OpenAI-compatible base URL (for example https://api.deepseek.com/v1 or https://api.x.ai/v1). Leave empty to use the selected preset.",
        providerSettingsForm: {
          placeholder: "https://api.deepseek.com/v1",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    apiKey: SettingsSecretValue.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "API key",
        description:
          "API key for DeepSeek, xAI Grok, OpenRouter, or your custom OpenAI-compatible endpoint. Stored securely and redacted from clients.",
        providerSettingsForm: { placeholder: "sk-..." },
      }),
    ),
    defaultSystemPrompt: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Default system prompt",
        description: "Optional default system instructions prepended to conversations on this instance.",
        providerSettingsForm: { clearWhenEmpty: "omit" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["preset", "baseUrl", "apiKey", "defaultSystemPrompt"],
  },
);
export type DeepSeekSettings = typeof DeepSeekSettings.Type;
