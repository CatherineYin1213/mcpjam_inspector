import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { AGENT_CLI_IDS } from "../../../../shared/agent-session-protocol.js";
import {
  AGENT_CLI_REGISTRY,
  buildAgentCliEnv,
  detectAgentClis,
  resolveAgentCli,
  resolveExecutableOnPath,
} from "../agent-registry.js";

let dir: string;

function install(binDir: string, name: string, mode = 0o755): string {
  mkdirSync(binDir, { recursive: true });
  const path = join(binDir, name);
  writeFileSync(path, "#!/bin/sh\nexit 0\n");
  chmodSync(path, mode);
  return path;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcpjam-agent-registry-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("agent CLI registry", () => {
  it("has exactly one entry per protocol CLI id", () => {
    expect(AGENT_CLI_REGISTRY.map((entry) => entry.id).sort()).toEqual(
      [...AGENT_CLI_IDS].sort(),
    );
  });

  it("launches each CLI's ACP server with fixed arguments", () => {
    const byId = Object.fromEntries(
      AGENT_CLI_REGISTRY.map((entry) => [entry.id, [entry.command, ...entry.args]]),
    );
    expect(byId).toMatchObject({
      "claude-code": ["claude-agent-acp"],
      codex: ["codex-acp"],
      cursor: ["agent", "acp"],
      opencode: ["opencode", "acp"],
      copilot: ["copilot", "--acp"],
      antigravity: ["agy", "acp"],
    });
  });
});

describe.skipIf(process.platform === "win32")("resolveExecutableOnPath", () => {
  it("returns the first executable match as an absolute path", () => {
    const first = install(join(dir, "a"), "codex-acp");
    install(join(dir, "b"), "codex-acp");
    const env = { PATH: [join(dir, "a"), join(dir, "b")].join(delimiter) };
    expect(resolveExecutableOnPath("codex-acp", env)).toBe(first);
  });

  it("skips non-executable files, directories and relative PATH entries", () => {
    install(join(dir, "noexec"), "opencode", 0o644);
    mkdirSync(join(dir, "dirs", "opencode"), { recursive: true });
    const env = {
      PATH: ["relative/bin", join(dir, "noexec"), join(dir, "dirs")].join(
        delimiter,
      ),
    };
    expect(resolveExecutableOnPath("opencode", env)).toBeNull();
  });

  it("skips the Inspector's dependency bin but keeps a global install", () => {
    const appBin = join(dir, "app", "node_modules", ".bin");
    const inspectorDir = join(dir, "app", "node_modules", "@mcpjam", "x");
    install(appBin, "copilot");
    const env = { PATH: appBin };
    expect(
      resolveExecutableOnPath("copilot", env, "darwin", inspectorDir),
    ).toBeNull();

    const global = install(join(dir, "global", "bin"), "copilot");
    env.PATH = [appBin, join(dir, "global", "bin")].join(delimiter);
    expect(
      resolveExecutableOnPath("copilot", env, "darwin", inspectorDir),
    ).toBe(global);
  });

  it("keeps a node_modules/.bin the Inspector is not part of", () => {
    const toolsBin = join(dir, "tools", "node_modules", ".bin");
    const own = install(toolsBin, "claude-agent-acp");
    const inspectorDir = join(dir, "app", "node_modules", "@mcpjam", "x");
    expect(
      resolveExecutableOnPath(
        "claude-agent-acp",
        { PATH: toolsBin },
        "darwin",
        inspectorDir,
      ),
    ).toBe(own);
  });

  it("refuses names with a path separator and Windows", () => {
    install(join(dir, "bin"), "agent");
    const env = { PATH: join(dir, "bin") };
    expect(resolveExecutableOnPath("../bin/agent", env)).toBeNull();
    expect(resolveExecutableOnPath("agent", env, "win32")).toBeNull();
  });

  it("detects which CLIs are installed and resolves one", () => {
    const path = install(join(dir, "bin"), "claude-agent-acp");
    const env = { PATH: join(dir, "bin") };
    const detected = detectAgentClis(env);
    expect(detected.find((agent) => agent.id === "claude-code")).toMatchObject(
      { installed: true, displayName: "Claude Code" },
    );
    expect(detected.find((agent) => agent.id === "codex")?.installed).toBe(
      false,
    );
    expect(resolveAgentCli("claude-code", env)?.executable).toBe(path);
    expect(resolveAgentCli("codex", env)).toBeNull();
  });

  it("finds agy in $HOME/.local/bin when it is not on PATH", () => {
    const fakeHome = join(dir, "home");
    const agyPath = install(join(fakeHome, ".local", "bin"), "agy");
    const env = { PATH: join(dir, "empty-bin"), HOME: fakeHome };
    expect(resolveAgentCli("antigravity", env)?.executable).toBe(agyPath);
    expect(
      detectAgentClis(env).find((agent) => agent.id === "antigravity")?.installed,
    ).toBe(true);
  });
});

describe("buildAgentCliEnv", () => {
  it("selects the login home only for an opted-in ACP demo", () => {
    const base = {
      HOME: "/demo",
      MCPJAM_LOCAL_DEMO: "true",
      MCPJAM_DEMO_AGENT_HOME: "/operator",
    };
    expect(buildAgentCliEnv(base)).toEqual({ HOME: "/demo" });
    expect(buildAgentCliEnv({ ...base, MCPJAM_DEMO_AGENTS: "true" }))
      .toEqual({ HOME: "/operator" });
  });

  it("passes the user's home, PATH and CLI config dirs but no secrets", () => {
    const env = buildAgentCliEnv({
      HOME: "/home/dev",
      PATH: "/usr/bin",
      CODEX_HOME: "/home/dev/.codex",
      COPILOT_HOME: "/home/dev/.copilot",
      COPILOT_CACHE_HOME: "/home/dev/.cache/copilot",
      XDG_CONFIG_HOME: "/home/dev/.config",
      ANTHROPIC_API_KEY: "sk-secret",
      CONVEX_DEPLOY_KEY: "secret",
    });
    expect(env).toEqual({
      HOME: "/home/dev",
      PATH: "/usr/bin",
      CODEX_HOME: "/home/dev/.codex",
      COPILOT_HOME: "/home/dev/.copilot",
      COPILOT_CACHE_HOME: "/home/dev/.cache/copilot",
      XDG_CONFIG_HOME: "/home/dev/.config",
    });
  });
});
