#!/usr/bin/env node
/**
 * Runs the local Antigravity CLI (`agy acp`) with its Gemini calls sent to a
 * remote OpenAI-compatible gateway instead of the user's Google sign-in. The
 * harness, prompts and tool handling stay Antigravity's; only the model
 * transport changes. Point the G2O swarm at it with
 * `G2O_AGY_BIN=<absolute path of this file>`.
 *
 * Reads `G2O_GEMINI_BASE_URL` and `G2O_GEMINI_API_KEY` from the environment
 * or from `~/.mcpjam/gemini-api.env` (owner-only). The CLI only ever sees a
 * one-time local token; the gateway key stays in this process.
 *
 * In this API-key mode `agy` offers only low and high thought levels, and a
 * bare model id runs at low. `G2O_GEMINI_REASONING_EFFORT` pins every call to
 * one level; each call's model, level and status go to
 * `~/.mcpjam/agy-gemini-gateway/requests.jsonl` so a run can show what it used.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { parseEnv } from "node:util";

const MODELS = /^\/v1beta\/models\/(gemini-[a-z0-9.-]+):(streamGenerateContent|generateContent)(?:\?|$)/;
const MAX_BODY_BYTES = 16_000_000;
/** One model call; the agent turn limit bounds the whole trial. */
const REQUEST_TIMEOUT_MS = 590_000;
const EFFORTS = new Set(["low", "medium", "high"]);

/** Gateway settings from the environment, then the private env file. */
export function loadGatewayConfig(env = process.env) {
  const file = join(env.HOME || homedir(), ".mcpjam", "gemini-api.env");
  let saved = {};
  if (existsSync(file)) {
    if (statSync(file).mode & 0o077) throw new Error(`${file} must be private (chmod 600).`);
    saved = parseEnv(readFileSync(file, "utf8"));
  }
  const baseURL = (env.G2O_GEMINI_BASE_URL || saved.G2O_GEMINI_BASE_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (env.G2O_GEMINI_API_KEY || saved.G2O_GEMINI_API_KEY || "").trim();
  if (!baseURL || !apiKey) {
    throw new Error("Set G2O_GEMINI_BASE_URL and G2O_GEMINI_API_KEY (or ~/.mcpjam/gemini-api.env).");
  }
  const pinned = (env.G2O_GEMINI_REASONING_EFFORT || saved.G2O_GEMINI_REASONING_EFFORT || "").trim();
  if (pinned && !EFFORTS.has(pinned)) throw new Error("G2O_GEMINI_REASONING_EFFORT must be low, medium or high.");
  return { baseURL, apiKey, pinnedEffort: pinned || null };
}

/** The pinned level, else the level `agy` asked for, else medium. */
export function requestedEffort(input, pinnedEffort) {
  if (pinnedEffort) return pinnedEffort;
  const level = String(input.generationConfig?.thinkingConfig?.thinkingLevel ?? "").toLowerCase();
  return EFFORTS.has(level) ? level : "medium";
}

/** Gemini `generateContent` request to an OpenAI chat completion request. */
export function toChatRequest(input, model, effort) {
  const messages = [];
  const pending = [];
  const text = (parts) => parts.filter((p) => !p.thought).map((p) => p.text ?? "").join("\n");
  if (input.systemInstruction?.parts) {
    messages.push({ role: "system", content: text(input.systemInstruction.parts) });
  }
  for (const { role, parts = [] } of input.contents ?? []) {
    if (parts.some((p) => p.inlineData || p.fileData)) throw new Error("Unsupported media part");
    const calls = [];
    for (const p of parts) {
      if (p.functionCall) {
        const { name, args, id = randomUUID() } = p.functionCall;
        pending.push({ name, id });
        calls.push({ id, type: "function", function: { name, arguments: JSON.stringify(args ?? {}) } });
      }
      if (p.functionResponse) {
        const { name, id, response } = p.functionResponse;
        const i = pending.findIndex((c) => (id ? c.id === id : c.name === name));
        if (i < 0) throw new Error(`Tool result without a matching call: ${name}`);
        messages.push({ role: "tool", tool_call_id: pending.splice(i, 1)[0].id, content: JSON.stringify(response) });
      }
    }
    const content = text(parts).trim();
    if (content || calls.length) {
      messages.push({
        role: role === "model" ? "assistant" : "user",
        content,
        ...(calls.length ? { tool_calls: calls } : {}),
      });
    }
  }
  const tools = (input.tools ?? [])
    .flatMap((t) => t.functionDeclarations ?? [])
    .map((f) => ({
      type: "function",
      function: {
        name: f.name,
        description: f.description,
        parameters: f.parametersJsonSchema ?? f.parameters ?? { type: "object", properties: {} },
      },
    }));
  return { model, messages, reasoning_effort: effort, stream: false, ...(tools.length ? { tools } : {}) };
}

/** OpenAI chat completion to a Gemini `generateContent` response. */
export function toGeminiResponse(result) {
  const choice = result.choices?.[0];
  if (!choice) throw new Error("Gateway reply has no choices");
  const parts = [];
  if (choice.message?.content) parts.push({ text: choice.message.content });
  for (const call of choice.message?.tool_calls ?? []) {
    parts.push({
      functionCall: { id: call.id, name: call.function.name, args: JSON.parse(call.function.arguments || "{}") },
    });
  }
  if (!parts.length) throw new Error("Gateway reply is empty");
  return {
    candidates: [
      {
        index: 0,
        content: { role: "model", parts },
        finishReason: choice.finish_reason === "length" ? "MAX_TOKENS" : "STOP",
      },
    ],
    usageMetadata: {
      promptTokenCount: result.usage?.prompt_tokens,
      candidatesTokenCount: result.usage?.completion_tokens,
      totalTokenCount: result.usage?.total_tokens,
    },
  };
}

/**
 * A loopback Gemini API that forwards to the gateway. Only callers with `token`
 * are served. `log` receives each call's model, level and status, never content.
 */
export async function startGatewayProxy({ baseURL, apiKey, pinnedEffort }, request = fetch, log = () => {}) {
  const token = randomUUID();
  const server = createServer(async (req, res) => {
    const reply = (code, body, type = "application/json") => {
      if (res.headersSent || res.destroyed) return;
      res.writeHead(code, { "content-type": type });
      res.end(body);
    };
    const fail = (code, message) => reply(code, JSON.stringify({ error: { code, message } }));
    if (req.headers["x-goog-api-key"] !== token) return fail(401, "Unauthorized");
    const match = MODELS.exec(req.url ?? "");
    if (!match || req.method !== "POST") return fail(400, "Only Gemini generateContent is served");
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) return fail(413, "Request too large");
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const effort = requestedEffort(input, pinnedEffort);
      const upstream = await request(`${baseURL}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify(toChatRequest(input, match[1], effort)),
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
      log({ at: new Date().toISOString(), model: match[1], effort, status: upstream.status });
      if (!upstream.ok) {
        const detail = (await upstream.text()).slice(0, 300);
        return fail(upstream.status, `Gemini gateway HTTP ${upstream.status}: ${detail}`);
      }
      const payload = JSON.stringify(toGeminiResponse(await upstream.json()));
      if (match[2] === "streamGenerateContent") reply(200, `data: ${payload}\n\n`, "text/event-stream");
      else reply(200, payload);
    } catch (error) {
      fail(502, `Gemini gateway request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { token, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** The real `agy`: `G2O_AGY_REAL_BIN`, else the first `agy` on PATH that is not this script. */
export function realAgy(env = process.env, self = realpathSync(process.argv[1])) {
  const candidates = env.G2O_AGY_REAL_BIN
    ? [env.G2O_AGY_REAL_BIN]
    : (env.PATH ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, "agy"));
  for (const candidate of candidates) {
    if (existsSync(candidate) && realpathSync(candidate) !== self) return candidate;
  }
  throw new Error("Could not find the Antigravity CLI (agy). Set G2O_AGY_REAL_BIN.");
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] !== "acp") {
    process.stderr.write("agy-gemini-gateway only runs `agy acp`.\n");
    process.exit(2);
  }
  process.umask(0o077);
  const config = loadGatewayConfig();
  // A separate profile keeps the gateway run away from the user's own Antigravity sign-in.
  const home = join(process.env.HOME || homedir(), ".mcpjam", "agy-gemini-gateway");
  const profile = join(home, ".gemini");
  mkdirSync(join(profile, "antigravity-cli"), { recursive: true });
  writeFileSync(join(profile, "antigravity-cli", "settings.json"), JSON.stringify({ modelProvider: "gemini" }));
  const requests = join(home, "requests.jsonl");
  const proxy = await startGatewayProxy(config, fetch, (entry) => appendFileSync(requests, `${JSON.stringify(entry)}\n`));
  const child = spawn(realAgy(), [...args, "--gemini-dir", profile], {
    stdio: "inherit",
    env: { HOME: home, PATH: process.env.PATH ?? "", GEMINI_API_KEY: proxy.token, GOOGLE_GEMINI_BASE_URL: proxy.url },
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  child.on("exit", (code, signal) => {
    proxy.close();
    process.exit(code ?? (signal ? 1 : 0));
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(new URL(import.meta.url).pathname)) {
  await main();
}
