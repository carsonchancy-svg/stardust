import * as Schema from "effect/Schema";

export interface OpenAiChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface OpenAiStreamUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly cachedPromptTokens?: number;
}

export interface OpenAiStreamDelta {
  readonly textDelta?: string;
  readonly reasoningDelta?: string;
  readonly usage?: OpenAiStreamUsage;
  readonly finishReason?: string | null;
  readonly model?: string;
}

export interface OpenAiStreamErrorFrame {
  readonly kind: "error";
  readonly status: number;
  readonly failureClass: OpenAiHttpFailureClass;
  readonly detail: string;
}

export interface OpenAiChatCompletionResult {
  readonly text: string;
  readonly reasoning: string;
  readonly finishReason: string | null;
  readonly model: string;
  readonly usage?: OpenAiStreamUsage;
}

export const OpenAiHttpFailureClass = Schema.Literals([
  "auth",
  "usage_limit",
  "bad_request",
  "server",
  "network",
]);
export type OpenAiHttpFailureClass = typeof OpenAiHttpFailureClass.Type;

export class OpenAiCompatibleHttpError extends Schema.TaggedError<
  OpenAiCompatibleHttpError,
  { readonly brand: unique symbol }
>()("OpenAiCompatibleHttpError", {
  status: Schema.Number,
  detail: Schema.String,
  failureClass: OpenAiHttpFailureClass,
}) {
  override get message(): string {
    return this.detail;
  }
}

const SAFE_UPSTREAM_ERROR_CODES = new Map<
  string,
  { readonly failureClass: OpenAiHttpFailureClass; readonly summary: string }
>([
  [
    "invalid_api_key",
    { failureClass: "auth", summary: "Authentication failed: invalid API key." },
  ],
  [
    "authentication_error",
    { failureClass: "auth", summary: "Authentication failed: check your API key." },
  ],
  [
    "permission_error",
    { failureClass: "auth", summary: "Access denied by upstream API provider." },
  ],
  [
    "insufficient_quota",
    { failureClass: "usage_limit", summary: "API quota or account balance exhausted." },
  ],
  [
    "insufficient_balance",
    { failureClass: "usage_limit", summary: "API account balance is insufficient." },
  ],
  [
    "rate_limit_exceeded",
    { failureClass: "usage_limit", summary: "API rate limit exceeded. Please retry later." },
  ],
  [
    "model_not_found",
    { failureClass: "bad_request", summary: "Requested model was not found at this endpoint." },
  ],
  [
    "context_length_exceeded",
    { failureClass: "bad_request", summary: "Prompt exceeded the model context length limit." },
  ],
  [
    "invalid_request_error",
    { failureClass: "bad_request", summary: "Upstream API rejected the request parameters." },
  ],
  [
    "overloaded_error",
    { failureClass: "server", summary: "Upstream API service is temporarily overloaded." },
  ],
  [
    "server_error",
    { failureClass: "server", summary: "Upstream API encountered an internal server error." },
  ],
]);

function extractSafeErrorCode(rawError: unknown): string | undefined {
  if (typeof rawError !== "object" || rawError === null) return undefined;
  const record = rawError as Record<string, unknown>;
  for (const field of [record.code, record.type]) {
    if (typeof field === "string") {
      const normalized = field.trim().toLowerCase();
      if (SAFE_UPSTREAM_ERROR_CODES.has(normalized)) return normalized;
    }
  }
  return undefined;
}

export function classifyHttpFailure(
  status: number,
  bodyText: string,
): OpenAiHttpFailureClass {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "usage_limit";
  try {
    const parsed = JSON.parse(bodyText) as { readonly error?: unknown };
    const safeCode = extractSafeErrorCode(parsed.error);
    if (safeCode) {
      return SAFE_UPSTREAM_ERROR_CODES.get(safeCode)!.failureClass;
    }
  } catch {
    // Non-JSON error payload: fall through to status-based classification.
  }
  if (/rate.?limit|quota|insufficient.?balance/i.test(bodyText)) {
    return "usage_limit";
  }
  if (status >= 500) return "server";
  return "bad_request";
}

// Never echo raw upstream response bodies into status, errors, or persistence (prevents API key leaks).
export function formatSafeHttpFailure(
  status: number,
  bodyText: string,
): { readonly failureClass: OpenAiHttpFailureClass; readonly detail: string } {
  const statusTag = status > 0 ? `HTTP ${status}: ` : "";
  try {
    const parsed = JSON.parse(bodyText) as { readonly error?: unknown };
    const safeCode = extractSafeErrorCode(parsed.error);
    if (safeCode) {
      const mapped = SAFE_UPSTREAM_ERROR_CODES.get(safeCode)!;
      return {
        failureClass: status === 401 || status === 403 ? "auth" : mapped.failureClass,
        detail: `${statusTag}${mapped.summary}`,
      };
    }
  } catch {
    // Fall back to status-based message without inspecting raw text.
  }

  const failureClass = classifyHttpFailure(status, bodyText);
  if (failureClass === "auth") {
    return {
      failureClass,
      detail: `${statusTag}Authentication failed. Check your API key and endpoint.`,
    };
  }
  if (failureClass === "usage_limit") {
    return {
      failureClass,
      detail: `${statusTag}API rate limit or quota exceeded.`,
    };
  }
  if (status === 404) {
    return {
      failureClass: "bad_request",
      detail: `${statusTag}Model or API endpoint not found.`,
    };
  }
  if (failureClass === "server") {
    return {
      failureClass,
      detail: `${statusTag}Upstream API server error.`,
    };
  }
  if (failureClass === "network") {
    return {
      failureClass,
      detail: "Network error while contacting API endpoint.",
    };
  }
  return {
    failureClass: "bad_request",
    detail: `${statusTag}Upstream API rejected the request.`,
  };
}

function parseUsage(raw: unknown): OpenAiStreamUsage | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const promptTokens = typeof record.prompt_tokens === "number" ? record.prompt_tokens : 0;
  const completionTokens =
    typeof record.completion_tokens === "number" ? record.completion_tokens : 0;
  const totalTokens =
    typeof record.total_tokens === "number"
      ? record.total_tokens
      : promptTokens + completionTokens;
  const cachedDetails =
    typeof record.prompt_tokens_details === "object" && record.prompt_tokens_details !== null
      ? (record.prompt_tokens_details as Record<string, unknown>).cached_tokens
      : record.prompt_cache_hit_tokens;
  const cachedPromptTokens = typeof cachedDetails === "number" ? cachedDetails : undefined;
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    ...(cachedPromptTokens !== undefined ? { cachedPromptTokens } : {}),
  };
}

function parseStreamErrorObject(rawError: unknown): OpenAiStreamErrorFrame {
  const safeCode = extractSafeErrorCode(rawError);
  if (safeCode) {
    const mapped = SAFE_UPSTREAM_ERROR_CODES.get(safeCode)!;
    return {
      kind: "error",
      status: mapped.failureClass === "auth" ? 401 : mapped.failureClass === "usage_limit" ? 429 : 500,
      failureClass: mapped.failureClass,
      detail: mapped.summary,
    };
  }
  return {
    kind: "error",
    status: 500,
    failureClass: "server",
    detail: "Upstream stream returned an error.",
  };
}

export function isOpenAiStreamErrorFrame(
  value: OpenAiStreamDelta | OpenAiStreamErrorFrame | "done" | null,
): value is OpenAiStreamErrorFrame {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "error"
  );
}

/**
 * Parses one JSON payload from an OpenAI-compatible SSE `data:` line.
 * Supports `delta.content`, DeepSeek/xAI `delta.reasoning_content`, and top-level `error` frames.
 */
export function parseOpenAiSseDataLine(
  data: string,
): OpenAiStreamDelta | OpenAiStreamErrorFrame | "done" | null {
  const trimmed = data.trim();
  if (!trimmed) return null;
  if (trimmed === "[DONE]") return "done";
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const root = parsed as Record<string, unknown>;
  if ("error" in root && root.error !== undefined && root.error !== null) {
    return parseStreamErrorObject(root.error);
  }
  const model = typeof root.model === "string" ? root.model : undefined;
  const usage = parseUsage(root.usage);
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = choices[0];
  let textDelta: string | undefined;
  let reasoningDelta: string | undefined;
  let finishReason: string | null | undefined;
  if (typeof first === "object" && first !== null) {
    const choice = first as Record<string, unknown>;
    if (typeof choice.finish_reason === "string" || choice.finish_reason === null) {
      finishReason = choice.finish_reason;
    }
    const delta =
      typeof choice.delta === "object" && choice.delta !== null
        ? (choice.delta as Record<string, unknown>)
        : typeof choice.message === "object" && choice.message !== null
          ? (choice.message as Record<string, unknown>)
          : undefined;
    if (delta) {
      if (typeof delta.content === "string" && delta.content.length > 0) {
        textDelta = delta.content;
      }
      const rawReasoning =
        typeof delta.reasoning_content === "string"
          ? delta.reasoning_content
          : typeof delta.reasoning === "string"
            ? delta.reasoning
            : undefined;
      if (rawReasoning && rawReasoning.length > 0) {
        reasoningDelta = rawReasoning;
      }
    }
  }
  if (
    textDelta === undefined &&
    reasoningDelta === undefined &&
    usage === undefined &&
    finishReason === undefined &&
    model === undefined
  ) {
    return null;
  }
  return {
    ...(textDelta !== undefined ? { textDelta } : {}),
    ...(reasoningDelta !== undefined ? { reasoningDelta } : {}),
    ...(usage !== undefined ? { usage } : {}),
    ...(finishReason !== undefined ? { finishReason } : {}),
    ...(model !== undefined ? { model } : {}),
  };
}

export interface StreamOpenAiChatCompletionInput {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly messages: ReadonlyArray<OpenAiChatMessage>;
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly onDelta?: (delta: OpenAiStreamDelta) => void;
}

export async function streamOpenAiChatCompletion(
  input: StreamOpenAiChatCompletionInput,
): Promise<OpenAiChatCompletionResult> {
  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  const endpoint = `${input.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream, application/json",
  };
  if (input.apiKey.trim().length > 0) {
    headers.Authorization = `Bearer ${input.apiKey.trim()}`;
  }

  const body: Record<string, unknown> = {
    model: input.model,
    messages: input.messages,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (typeof input.temperature === "number") body.temperature = input.temperature;
  if (typeof input.maxTokens === "number") body.max_tokens = input.maxTokens;

  let response: Response;
  try {
    response = await fetchFn(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch (error) {
    if (input.signal?.aborted) {
      throw error;
    }
    throw new OpenAiCompatibleHttpError({
      status: 0,
      detail: "Network error while contacting API endpoint.",
      failureClass: "network",
    });
  }

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    const safe = formatSafeHttpFailure(response.status, errorBody);
    throw new OpenAiCompatibleHttpError({
      status: response.status,
      detail: safe.detail,
      failureClass: safe.failureClass,
    });
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (
    contentType.includes("application/json") ||
    (!contentType.includes("text/event-stream") && !response.body)
  ) {
    const rawText = await response.text();
    const parsed = parseOpenAiSseDataLine(rawText);
    if (isOpenAiStreamErrorFrame(parsed)) {
      throw new OpenAiCompatibleHttpError({
        status: parsed.status,
        detail: parsed.detail,
        failureClass: parsed.failureClass,
      });
    }
    if (parsed && parsed !== "done") {
      input.onDelta?.(parsed);
      return {
        text: parsed.textDelta ?? "",
        reasoning: parsed.reasoningDelta ?? "",
        finishReason: parsed.finishReason ?? "stop",
        model: parsed.model ?? input.model,
        ...(parsed.usage ? { usage: parsed.usage } : {}),
      };
    }
    throw new OpenAiCompatibleHttpError({
      status: 502,
      detail: "Upstream API returned an unreadable JSON response.",
      failureClass: "server",
    });
  }

  if (!response.body) {
    throw new OpenAiCompatibleHttpError({
      status: 502,
      detail: "Upstream API returned an empty response body.",
      failureClass: "server",
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let reasoning = "";
  let finishReason: string | null = null;
  let model = input.model;
  let usage: OpenAiStreamUsage | undefined;
  let sawDone = false;
  let streamCompletedEof = false;

  const processDataPayload = (payload: string) => {
    const parsed = parseOpenAiSseDataLine(payload);
    if (parsed === "done") {
      sawDone = true;
      return "done" as const;
    }
    if (isOpenAiStreamErrorFrame(parsed)) {
      throw new OpenAiCompatibleHttpError({
        status: parsed.status,
        detail: parsed.detail,
        failureClass: parsed.failureClass,
      });
    }
    if (parsed === null) return "continue" as const;
    if (parsed.textDelta) text += parsed.textDelta;
    if (parsed.reasoningDelta) reasoning += parsed.reasoningDelta;
    if (parsed.finishReason !== undefined && parsed.finishReason !== null) {
      finishReason = parsed.finishReason;
    }
    if (parsed.model) model = parsed.model;
    if (parsed.usage) usage = parsed.usage;
    input.onDelta?.(parsed);
    return "continue" as const;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        streamCompletedEof = true;
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
        buffer = buffer.slice(newlineIndex + 1);
        newlineIndex = buffer.indexOf("\n");
        if (!line.startsWith("data:")) continue;
        if (processDataPayload(line.slice(5)) === "done") {
          return {
            text,
            reasoning,
            finishReason: finishReason ?? "stop",
            model,
            ...(usage ? { usage } : {}),
          };
        }
      }
    }
  } finally {
    if (!streamCompletedEof) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }

  const trailing = buffer.trim();
  if (trailing.startsWith("data:")) {
    processDataPayload(trailing.slice(5));
  }

  if (!sawDone && finishReason === null) {
    throw new OpenAiCompatibleHttpError({
      status: 0,
      detail: "Upstream stream ended unexpectedly before completion.",
      failureClass: "network",
    });
  }

  return {
    text,
    reasoning,
    finishReason: finishReason ?? "stop",
    model,
    ...(usage ? { usage } : {}),
  };
}

export async function probeOpenAiModels(input: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
}): Promise<
  | { readonly ok: true; readonly payload: unknown }
  | { readonly ok: false; readonly status: number; readonly message: string }
> {
  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (input.apiKey.trim().length > 0) {
      headers.Authorization = `Bearer ${input.apiKey.trim()}`;
    }
    const response = await fetchFn(`${input.baseUrl.replace(/\/+$/, "")}/models`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(input.timeoutMs ?? 6_000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const safe = formatSafeHttpFailure(response.status, text);
      return {
        ok: false,
        status: response.status,
        message: safe.detail,
      };
    }
    const payload = await response.json();
    return { ok: true, payload };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return {
      ok: false,
      status: 0,
      message: timedOut
        ? "Timed out contacting OpenAI-compatible endpoint."
        : "Failed to reach OpenAI-compatible endpoint.",
    };
  }
}
