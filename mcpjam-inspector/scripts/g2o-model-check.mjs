#!/usr/bin/env node
/**
 * Checks that the G2O swarm's model works before a run: one small chat call
 * with a tool, which must come back as a tool call (the swarm's agent drives
 * MCP servers through tool calls). Reads the same environment as the server:
 *
 *   G2O_SWARM_BASE_URL + G2O_SWARM_API_KEY (+ G2O_SWARM_MODEL)  OpenAI-compatible
 *   otherwise ANTHROPIC_API_KEY (+ G2O_SWARM_MODEL)              Anthropic
 *
 * Prints the endpoint, model and verdict, never the key. Exit code 0 when the
 * model returned a tool call.
 */
const TOOL_PROMPT = "What is the weather in Paris? Use the tool.";
const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";

const env = (name) => process.env[name]?.trim() || "";

function errorText(status, body) {
  const message =
    body?.error?.message ?? body?.message ?? (typeof body === "string" ? body.slice(0, 200) : "");
  return `HTTP ${status}${message ? `: ${message}` : ""}`;
}

async function post(url, headers, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: response.status, ok: response.ok, body };
}

async function checkCompatible(baseURL, apiKey, model) {
  const url = `${baseURL.replace(/\/+$/, "")}/chat/completions`;
  const result = await post(url, { Authorization: `Bearer ${apiKey}` }, {
    model,
    max_tokens: 1024,
    messages: [{ role: "user", content: TOOL_PROMPT }],
    tools: [
      {
        type: "function",
        function: {
          name: "get_weather",
          description: "Get the weather for a city",
          parameters: {
            type: "object",
            properties: { city: { type: "string" } },
            required: ["city"],
          },
        },
      },
    ],
  });
  if (!result.ok) return { ok: false, detail: errorText(result.status, result.body) };
  const calls = result.body?.choices?.[0]?.message?.tool_calls ?? [];
  return calls.length
    ? { ok: true, detail: `tool call ${calls[0]?.function?.name ?? "?"}` }
    : { ok: false, detail: "the model answered without a tool call; pick a model that supports tool calling" };
}

async function checkAnthropic(apiKey, model) {
  const result = await post(
    "https://api.anthropic.com/v1/messages",
    { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    {
      model,
      max_tokens: 1024,
      messages: [{ role: "user", content: TOOL_PROMPT }],
      tools: [
        {
          name: "get_weather",
          description: "Get the weather for a city",
          input_schema: {
            type: "object",
            properties: { city: { type: "string" } },
            required: ["city"],
          },
        },
      ],
    },
  );
  if (!result.ok) return { ok: false, detail: errorText(result.status, result.body) };
  const call = (result.body?.content ?? []).find((part) => part?.type === "tool_use");
  return call
    ? { ok: true, detail: `tool call ${call.name}` }
    : { ok: false, detail: "the model answered without a tool call" };
}

async function main() {
  const baseURL = env("G2O_SWARM_BASE_URL");
  const compatibleKey = env("G2O_SWARM_API_KEY");
  const anthropicKey = env("ANTHROPIC_API_KEY");
  let label;
  let check;
  if (baseURL && compatibleKey) {
    const model = env("G2O_SWARM_MODEL");
    if (!model) {
      console.error("G2O_SWARM_MODEL is not set; an OpenAI-compatible endpoint needs a model name.");
      process.exit(1);
    }
    label = `${model} via ${baseURL}`;
    check = () => checkCompatible(baseURL, compatibleKey, model);
  } else if (anthropicKey) {
    const model = env("G2O_SWARM_MODEL") || DEFAULT_ANTHROPIC_MODEL;
    label = `${model} via Anthropic`;
    check = () => checkAnthropic(anthropicKey, model);
  } else {
    console.error("No model set: ANTHROPIC_API_KEY, or G2O_SWARM_BASE_URL + G2O_SWARM_API_KEY.");
    process.exit(1);
  }
  try {
    const { ok, detail } = await check();
    console.log(`G2O swarm model ${label}: ${ok ? "OK" : "FAILED"} (${detail})`);
    process.exit(ok ? 0 : 1);
  } catch (error) {
    console.log(`G2O swarm model ${label}: FAILED (${error instanceof Error ? error.message : String(error)})`);
    process.exit(1);
  }
}

await main();
