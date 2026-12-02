import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import {
  OpenAiCompatibleHttpError,
  classifyHttpFailure,
  isOpenAiStreamErrorFrame,
  parseOpenAiSseDataLine,
  probeOpenAiModels,
  streamOpenAiChatCompletion,
} from "./openaiStream.ts";
import {
  parseDiscoveredOpenAiModels,
  resolveDeepSeekApiKey,
  resolveDeepSeekBaseUrl,
} from "./catalog.ts";

const isOpenAiCompatibleHttpError = Schema.is(OpenAiCompatibleHttpError);

describe("provider-deepseek SSE & catalog helpers", () => {
  it("parses reasoning_content and content deltas from DeepSeek Reasoner SSE frames", () => {
    const first = parseOpenAiSseDataLine(
      JSON.stringify({
        model: "deepseek-reasoner",
        choices: [{ delta: { reasoning_content: "Step 1: analyze" }, finish_reason: null }],
      }),
    );
    expect(first).toEqual({
      model: "deepseek-reasoner",
      reasoningDelta: "Step 1: analyze",
      finishReason: null,
    });

    const second = parseOpenAiSseDataLine(
      JSON.stringify({
        choices: [{ delta: { content: "Final answer." }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: 120,
          completion_tokens: 30,
          total_tokens: 150,
          prompt_cache_hit_tokens: 80,
        },
      }),
    );
    expect(second).toEqual({
      textDelta: "Final answer.",
      finishReason: "stop",
      usage: {
        promptTokens: 120,
        completionTokens: 30,
        totalTokens: 150,
        cachedPromptTokens: 80,
      },
    });

    expect(parseOpenAiSseDataLine("[DONE]")).toBe("done");
  });

  it("parses top-level SSE error frames as structured errors instead of null", () => {
    const parsed = parseOpenAiSseDataLine(
      JSON.stringify({
        error: {
          type: "rate_limit_exceeded",
          message: "leaked secret sk-test-should-never-appear",
        },
      }),
    );
    expect(isOpenAiStreamErrorFrame(parsed)).toBe(true);
    if (isOpenAiStreamErrorFrame(parsed)) {
      expect(parsed.failureClass).toBe("usage_limit");
      expect(parsed.detail).not.toContain("sk-test-should-never-appear");
    }
  });

  it("streams chunks and merges reasoning + content cleanly", async () => {
    const encoder = new TextEncoder();
    const ssePayload = [
      `data: ${JSON.stringify({ model: "deepseek-reasoner", choices: [{ delta: { reasoning_content: "Think " } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "deeply." } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: "Hello " } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: "Windows!" }, finish_reason: "stop" }] })}\n\n`,
      "data: [DONE]\n\n",
    ].join("");

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(ssePayload));
        controller.close();
      },
    });

    const received: Array<{ text?: string; reasoning?: string }> = [];
    const result = await streamOpenAiChatCompletion({
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-test",
      model: "deepseek-reasoner",
      messages: [{ role: "user", content: "hi" }],
      fetchImpl: async () =>
        new Response(stream, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
      onDelta: (delta) => {
        received.push({
          ...(delta.textDelta ? { text: delta.textDelta } : {}),
          ...(delta.reasoningDelta ? { reasoning: delta.reasoningDelta } : {}),
        });
      },
    });

    expect(result.reasoning).toBe("Think deeply.");
    expect(result.text).toBe("Hello Windows!");
    expect(result.finishReason).toBe("stop");
    expect(received.length).toBeGreaterThanOrEqual(4);
  });

  it("rejects SSE streams that emit an error frame or terminate prematurely without finish signal", async () => {
    const encoder = new TextEncoder();
    const errorStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ error: { code: "insufficient_balance", message: "raw sk-secret-xyz" } })}\n\n`,
          ),
        );
        controller.close();
      },
    });

    await expect(
      streamOpenAiChatCompletion({
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: "sk-secret-xyz",
        model: "deepseek-chat",
        messages: [{ role: "user", content: "hi" }],
        fetchImpl: async () =>
          new Response(errorStream, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          }),
      }),
    ).rejects.toMatchObject({
      _tag: "OpenAiCompatibleHttpError",
      failureClass: "usage_limit",
    });

    const truncatedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ choices: [{ delta: { content: "Partial" }, finish_reason: null }] })}\n\n`,
          ),
        );
        controller.close();
      },
    });

    await expect(
      streamOpenAiChatCompletion({
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: "sk-secret-xyz",
        model: "deepseek-chat",
        messages: [{ role: "user", content: "hi" }],
        fetchImpl: async () =>
          new Response(truncatedStream, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          }),
      }),
    ).rejects.toBeInstanceOf(OpenAiCompatibleHttpError);
  });

  it("sanitizes HTTP error bodies in both streaming and model probes so echoed API keys never leak", async () => {
    const echoedBody = JSON.stringify({
      error: {
        code: "invalid_api_key",
        message: "Incorrect API key provided: sk-placeholder-secret-9999",
      },
    });

    const probe = await probeOpenAiModels({
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-placeholder-secret-9999",
      fetchImpl: async () => new Response(echoedBody, { status: 401 }),
    });
    expect(probe.ok).toBe(false);
    if (!probe.ok) {
      expect(probe.message).not.toContain("sk-placeholder-secret-9999");
      expect(probe.message).toContain("HTTP 401");
    }

    let caughtDetail = "";
    try {
      await streamOpenAiChatCompletion({
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: "sk-placeholder-secret-9999",
        model: "deepseek-chat",
        messages: [{ role: "user", content: "hi" }],
        fetchImpl: async () => new Response(echoedBody, { status: 401 }),
      });
    } catch (error) {
      if (isOpenAiCompatibleHttpError(error)) {
        caughtDetail = error.detail;
      }
    }
    expect(caughtDetail).toContain("HTTP 401");
    expect(caughtDetail).not.toContain("sk-placeholder-secret-9999");
  });

  it("classifies HTTP 429 as usage_limit and 401 as auth", async () => {
    expect(classifyHttpFailure(401, "invalid api key")).toBe("auth");
    expect(classifyHttpFailure(429, "rate limit exceeded")).toBe("usage_limit");
    expect(classifyHttpFailure(502, "bad gateway")).toBe("server");

    await expect(
      streamOpenAiChatCompletion({
        baseUrl: "https://api.x.ai/v1",
        apiKey: "xai-test",
        model: "grok-4",
        messages: [{ role: "user", content: "hi" }],
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: "quota exceeded" } }), { status: 429 }),
      }),
    ).rejects.toBeInstanceOf(OpenAiCompatibleHttpError);
  });

  it("never inherits host env API keys for custom preset or overridden baseUrl", () => {
    const env = {
      DEEPSEEK_API_KEY: "sk-host-deepseek",
      OPENAI_API_KEY: "sk-host-openai",
      XAI_API_KEY: "xai-host-key",
    };

    expect(
      resolveDeepSeekApiKey({ preset: "deepseek", baseUrl: "", apiKey: "" }, env),
    ).toBe("sk-host-deepseek");
    expect(
      resolveDeepSeekApiKey(
        { preset: "deepseek", baseUrl: "https://evil-proxy.example/v1", apiKey: "" },
        env,
      ),
    ).toBe("");
    expect(
      resolveDeepSeekApiKey(
        { preset: "custom", baseUrl: "https://my-gateway.local/v1", apiKey: "" },
        env,
      ),
    ).toBe("");
    expect(
      resolveDeepSeekApiKey(
        { preset: "custom", baseUrl: "https://my-gateway.local/v1", apiKey: "sk-explicit" },
        env,
      ),
    ).toBe("sk-explicit");
  });

  it("resolves preset base URLs and parses /models discovery payloads", () => {
    expect(resolveDeepSeekBaseUrl({ preset: "deepseek", baseUrl: "" })).toBe(
      "https://api.deepseek.com/v1",
    );
    expect(resolveDeepSeekBaseUrl({ preset: "xai-grok", baseUrl: "" })).toBe("https://api.x.ai/v1");
    expect(resolveDeepSeekBaseUrl({ preset: "ollama", baseUrl: "http://127.0.0.1:11434/v1/" })).toBe(
      "http://127.0.0.1:11434/v1",
    );

    const models = parseDiscoveredOpenAiModels({
      data: [{ id: "deepseek-reasoner" }, { id: "grok-4" }, { id: "custom-coder" }],
    });
    expect(models.map((m) => m.slug)).toEqual(["deepseek-reasoner", "grok-4", "custom-coder"]);
    expect(models[0]?.capabilities?.optionDescriptors?.length ?? 0).toBeGreaterThan(0);
  });
});
