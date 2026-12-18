import { describe, expect, it } from "vitest";
import { CODEX_CLI_PREFIX, parseCodexExecOutput } from "../codex-cli.js";

describe("codex-cli", () => {
  it("exports the codex/ prefix for CLI-backed simulated users", () => {
    expect(CODEX_CLI_PREFIX).toBe("codex/");
  });

  it("extracts final_answer text and token usage from codex exec --json NDJSON", () => {
    const stdout = [
      'WARNING: non-JSON banner line',
      '{"type":"thread.started","thread_id":"t-1"}',
      '{"type":"item.completed","item":{"id":"i0","type":"agent_message","text":"Checking..."}}',
      '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"Sounds good, thanks!","phase":"final_answer"}}',
      '{"type":"turn.completed","usage":{"input_tokens":1200,"output_tokens":45}}',
    ].join("\n");

    expect(parseCodexExecOutput(stdout)).toEqual({
      text: "Sounds good, thanks!",
      inputTokens: 1200,
      outputTokens: 45,
    });
  });

  it("falls back to the last agent_message when no phase=final_answer is present", () => {
    const stdout = [
      '{"type":"item.completed","item":{"id":"i0","type":"agent_message","text":"First"}}',
      '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"Second"}}',
      '{"type":"turn.completed","usage":{"input_tokens":500,"output_tokens":12}}',
    ].join("\n");

    expect(parseCodexExecOutput(stdout)).toEqual({
      text: "Second",
      inputTokens: 500,
      outputTokens: 12,
    });
  });

  it("throws the reported error message when the turn fails with no assistant message", () => {
    const stdout = [
      '{"type":"turn.failed","error":{"message":"Quota exceeded"}}',
    ].join("\n");

    expect(() => parseCodexExecOutput(stdout)).toThrow("Quota exceeded");
  });

  it("throws when codex prints no assistant message", () => {
    expect(() => parseCodexExecOutput('{"type":"turn.started"}\n')).toThrow(
      "Codex CLI printed no assistant message.",
    );
  });
});
