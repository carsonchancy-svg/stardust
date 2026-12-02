import { TextGenerationError } from "@t3tools/contracts";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { DeepSeekSettings } from "../settings.ts";
import {
  defaultModelsForPreset,
  presetRequiresApiKey,
  resolveDeepSeekApiKey,
  resolveDeepSeekBaseUrl,
} from "./catalog.ts";
import { OpenAiCompatibleHttpError, streamOpenAiChatCompletion } from "./openaiStream.ts";

const isTextGenerationError = Schema.is(TextGenerationError);
const isOpenAiCompatibleHttpError = Schema.is(OpenAiCompatibleHttpError);

export function makeDeepSeekTextGeneration(
  settings: DeepSeekSettings,
  environment: NodeJS.ProcessEnv = process.env,
) {
  return Effect.sync(() => {
    const runJson: TextGenerationOperations.Runner = Effect.fn("DeepSeekTextGeneration.runJson")(
      function* (request) {
        const { operation, prompt, modelSelection } = request;
        const baseUrl = resolveDeepSeekBaseUrl(settings);
        const apiKey = resolveDeepSeekApiKey(settings, environment);
        if (presetRequiresApiKey(settings.preset) && apiKey.length === 0) {
          return yield* new TextGenerationError({
            operation,
            detail: "DeepSeek / API key is not configured.",
          });
        }
        const fallbackModel = defaultModelsForPreset(settings.preset)[0]?.slug ?? "deepseek-chat";
        const model =
          modelSelection.model && modelSelection.model !== "default"
            ? modelSelection.model
            : fallbackModel;

        const timedResult = yield* Effect.tryPromise({
          try: (signal) =>
            streamOpenAiChatCompletion({
              baseUrl,
              apiKey,
              model,
              messages: [
                {
                  role: "system",
                  content:
                    "Return valid JSON only matching the requested schema without markdown fences.",
                },
                { role: "user", content: prompt },
              ],
              signal,
            }),
          catch: (cause) =>
            new TextGenerationError({
              operation,
              detail: isOpenAiCompatibleHttpError(cause)
                ? cause.detail
                : "DeepSeek text generation failed.",
              cause,
            }),
        }).pipe(Effect.timeoutOption(Duration.seconds(90)));

        if (Option.isNone(timedResult)) {
          return yield* new TextGenerationError({
            operation,
            detail: "DeepSeek / API request timed out.",
          });
        }

        const text = timedResult.value.text.trim();
        if (!text) {
          return yield* new TextGenerationError({
            operation,
            detail: "DeepSeek / API returned empty output.",
          });
        }
        return yield* TextGenerationOperations.decodeJsonReply(request, "DeepSeek", text);
      },
      (effect, request) =>
        effect.pipe(
          Effect.mapError((cause) =>
            isTextGenerationError(cause)
              ? cause
              : new TextGenerationError({
                  operation: request.operation,
                  detail: "DeepSeek text generation failed.",
                  cause,
                }),
          ),
        ),
    );

    return TextGenerationOperations.fromRunner(
      "DeepSeekTextGeneration",
      TextGenerationOperations.withoutInvestigation("DeepSeek", runJson),
    );
  });
}
