export { DeepSeekDriver, type DeepSeekDriverEnv } from "./server/driver.ts";
export {
  DEEPSEEK_PROVIDER,
  DeepSeekAdapterV2Driver,
  type DeepSeekAdapterV2DriverEnv,
} from "./server/adapter.ts";
export {
  DEEPSEEK_API_PRESETS,
  defaultModelsForPreset,
  parseDiscoveredOpenAiModels,
  presetRequiresApiKey,
  resolveDeepSeekApiKey,
  resolveDeepSeekBaseUrl,
} from "./server/catalog.ts";
export {
  OpenAiCompatibleHttpError,
  classifyHttpFailure,
  parseOpenAiSseDataLine,
  probeOpenAiModels,
  streamOpenAiChatCompletion,
  type OpenAiChatCompletionResult,
  type OpenAiChatMessage,
  type OpenAiStreamDelta,
  type OpenAiStreamUsage,
  type StreamOpenAiChatCompletionInput,
} from "./server/openaiStream.ts";
