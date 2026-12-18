import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCodexExecArgs,
  CODEX_CLI_PREFIX,
  codexCompletion,
  parseCodexExecOutput,
} from "../codex-cli.js";

const originalBin = process.env.G2O_CODEX_BIN;

afterEach(() => {
  if (originalBin === undefined) delete process.env.G2O_CODEX_BIN;
  else process.env.G2O_CODEX_BIN = originalBin;
});

describe("codex-cli", () => {
  it("exports the codex/ prefix for CLI-backed simulated users", () => {
    expect(CODEX_CLI_PREFIX).toBe("codex/");
  });

  it("disables builtin tools and inherited MCP servers in codex exec args", () => {
    const argv = buildCodexExecArgs("gpt-6.3-astra", ["linear", "my.server"]);
    expect(argv).toContain('web_search="disabled"');
    expect(argv).toContain("features.shell_tool=false");
    expect(argv).toContain("features.apps=false");
    expect(argv).toContain("features.multi_agent=false");
    expect(argv).toContain("--disable");
    expect(argv).toContain("shell_tool");
    expect(argv).toContain('mcp_servers."linear".enabled=false');
    expect(argv).toContain('mcp_servers."my.server".enabled=false');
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

  it("throws the reported error message when the turn fails even after emitting text", () => {
    const stdout = [
      '{"type":"item.completed","item":{"id":"i0","type":"agent_message","text":"Partial commentary"}}',
      '{"type":"turn.failed","error":{"message":"Quota exceeded"}}',
    ].join("\n");

    expect(() => parseCodexExecOutput(stdout)).toThrow("Quota exceeded");
  });

  it("throws when codex does not emit turn.completed even after an agent_message", () => {
    const stdout = [
      '{"type":"item.completed","item":{"id":"i0","type":"agent_message","text":"Interim"}}',
    ].join("\n");

    expect(() => parseCodexExecOutput(stdout)).toThrow("Codex CLI did not complete the turn.");
  });

  it("throws when codex prints no assistant message on a completed turn", () => {
    expect(() => parseCodexExecOutput('{"type":"turn.completed"}\n')).toThrow(
      "Codex CLI printed no assistant message.",
    );
  });

  it("rejects cleanly on non-zero exit even when stdout contains an agent_message or stdin triggers EPIPE", async () => {
    const dir = await mkdtemp(join(tmpdir(), "g2o-codex-test-"));
    const script = join(dir, "fake-codex.sh");
    await writeFile(
      script,
      [
        "#!/bin/sh",
        'if [ "$1" = "mcp" ]; then echo "[]"; exit 0; fi',
        'echo \'{"type":"item.completed","item":{"id":"i0","type":"agent_message","text":"Interim"}}\'',
        "exit 1",
      ].join("\n"),
      "utf8",
    );
    await chmod(script, 0o755);
    process.env.G2O_CODEX_BIN = script;

    try {
      await expect(
        codexCompletion({
          model: "codex/gpt-6.3-astra",
          system: "sys",
          prompt: "x".repeat(256 * 1024),
        }),
      ).rejects.toThrow(/Codex CLI (exited with code 1|stdin error)/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
