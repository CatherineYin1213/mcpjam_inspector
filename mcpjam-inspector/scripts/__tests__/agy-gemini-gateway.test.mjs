import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadGatewayConfig,
  requestedEffort,
  startGatewayProxy,
  toChatRequest,
  toGeminiResponse,
} from "../agy-gemini-gateway.mjs";

const turn = {
  systemInstruction: { parts: [{ text: "Use the tools." }] },
  contents: [
    { role: "user", parts: [{ text: "Find the paper." }] },
    { role: "model", parts: [{ thought: true, text: "hidden" }, { functionCall: { id: "c1", name: "search", args: { q: "x" } } }] },
    { role: "user", parts: [{ functionResponse: { id: "c1", name: "search", response: { hits: 1 } } }] },
  ],
  tools: [{ functionDeclarations: [{ name: "search", description: "Search", parametersJsonSchema: { type: "object" } }] }],
};

test("converts a Gemini tool turn to a chat request and back", () => {
  const body = toChatRequest(turn, "gemini-4-neon", "medium");
  assert.equal(body.reasoning_effort, "medium");
  assert.deepEqual(body.messages.map((m) => m.role), ["system", "user", "assistant", "tool"]);
  assert.equal(body.messages[2].content, "");
  assert.equal(body.messages[2].tool_calls[0].function.arguments, '{"q":"x"}');
  assert.equal(body.messages[3].tool_call_id, "c1");
  assert.equal(body.tools[0].function.name, "search");
  const reply = toGeminiResponse({
    choices: [{ finish_reason: "tool_calls", message: { content: "", tool_calls: [{ id: "c2", function: { name: "search", arguments: '{"q":"y"}' } }] } }],
    usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
  });
  assert.deepEqual(reply.candidates[0].content.parts, [{ functionCall: { id: "c2", name: "search", args: { q: "y" } } }]);
  assert.equal(reply.usageMetadata.totalTokenCount, 7);
});

test("rejects a tool result without its call", () => {
  const orphan = { contents: [{ role: "user", parts: [{ functionResponse: { id: "zz", name: "search", response: {} } }] }] };
  assert.throws(() => toChatRequest(orphan, "gemini-4-neon", "medium"), /without a matching call/);
});

test("a pinned level overrides the level agy asks for", () => {
  const asks = { generationConfig: { thinkingConfig: { thinkingLevel: "LOW" } } };
  assert.equal(requestedEffort(asks, null), "low");
  assert.equal(requestedEffort(asks, "medium"), "medium");
  assert.equal(requestedEffort({}, null), "medium");
});

test("reads a private env file and refuses a shared one", () => {
  const home = mkdtempSync(join(tmpdir(), "gw-home-"));
  mkdirSync(join(home, ".mcpjam"));
  const file = join(home, ".mcpjam", "gemini-api.env");
  writeFileSync(file, "G2O_GEMINI_BASE_URL=https://gateway.example/v1/\nG2O_GEMINI_API_KEY=test-key\nG2O_GEMINI_REASONING_EFFORT=medium\n");
  chmodSync(file, 0o600);
  assert.deepEqual(loadGatewayConfig({ HOME: home }), {
    baseURL: "https://gateway.example/v1",
    apiKey: "test-key",
    pinnedEffort: "medium",
  });
  chmodSync(file, 0o644);
  assert.throws(() => loadGatewayConfig({ HOME: home }), /must be private/);
});

test("the proxy serves only its token and passes gateway errors through", async () => {
  const sent = [];
  const logged = [];
  let status = 200;
  const gateway = async (url, init) => {
    sent.push({ url, auth: init.headers.authorization, body: JSON.parse(init.body) });
    return status === 200
      ? new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "OK" } }] }))
      : new Response("quota", { status });
  };
  const proxy = await startGatewayProxy(
    { baseURL: "https://gateway.example/v1", apiKey: "test-key", pinnedEffort: "medium" },
    gateway,
    (entry) => logged.push(entry),
  );
  try {
    const call = (token) =>
      fetch(`${proxy.url}/v1beta/models/gemini-4-hydrogen:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": token, "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }),
      });
    assert.equal((await call("wrong")).status, 401);
    const ok = await call(proxy.token);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).candidates[0].content.parts[0].text, "OK");
    assert.equal(sent[0].url, "https://gateway.example/v1/chat/completions");
    assert.equal(sent[0].auth, "Bearer test-key");
    assert.equal(sent[0].body.model, "gemini-4-hydrogen");
    assert.equal(sent[0].body.reasoning_effort, "medium");
    status = 429;
    const limited = await call(proxy.token);
    assert.equal(limited.status, 429);
    assert.match((await limited.json()).error.message, /HTTP 429/);
    assert.deepEqual(logged.map((e) => [e.model, e.effort, e.status]), [
      ["gemini-4-hydrogen", "medium", 200],
      ["gemini-4-hydrogen", "medium", 429],
    ]);
  } finally {
    proxy.close();
  }
});
