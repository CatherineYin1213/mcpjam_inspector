import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { makeMcpmarkSuite } from "../datasets/mcpmark.js";
import {
  createMcpmarkGithubBackend,
  mcpmarkGithubBackend,
  mcpmarkNeonBackend,
} from "../environments/mcpmark-backends.js";
import { neonMcpProjectUrl } from "../mcp-util.js";
import { getSuite } from "../suites.js";

beforeAll(() => {
  process.env.G2O_BENCH_DIR = fileURLToPath(
    new URL("../../../../examples/evals/g2o-bench", import.meta.url),
  );
});

describe("MCPMark suites (Notion, GitHub, Neon/Supabase PostgreSQL)", () => {
  it("loads all 4 MCPMark suites in main split with exact dataset counts", () => {
    const expected: Record<string, number> = {
      "mcpmark-notion": 38,
      "mcpmark-github": 33,
      "mcpmark-postgres-neon": 31,
      "mcpmark-postgres-supabase": 31,
    };
    for (const [id, count] of Object.entries(expected)) {
      const suite = getSuite(id);
      expect(suite.info.split).toBe("main");
      expect(suite.tasks()).toHaveLength(count);
    }
  });

  it("fails readiness without MCPMARK_DIR GitHubStateManager/tokens and refuses no-op resets", async () => {
    const task = getSuite("mcpmark-github").task(
      "mcpmark-github-easy-claude-code-add_terminal_shortcuts_doc",
    )!;

    await expect(mcpmarkGithubBackend.resetTask(undefined)).rejects.toThrow(
      "without the completed task metadata",
    );
    await expect(mcpmarkGithubBackend.resetTask(task)).rejects.toThrow(
      "no prepared repository recorded by GitHubStateManager",
    );

    const incompleteBackend = createMcpmarkGithubBackend({
      evalEnv: {},
      mcpmarkRoot: null,
    });
    const problems = incompleteBackend.readiness();
    expect(problems.some((p) => p.includes("github_state_manager.py"))).toBe(true);
    expect(problems.some((p) => p.includes("MCPMARK_GITHUB_TOKEN"))).toBe(true);
  });

  it("recognizes MCPMARK_GITHUB_TOKEN and GITHUB_PAT with precedence MCPMARK_GITHUB_TOKEN > GITHUB_TOKENS > GITHUB_PAT", async () => {
    const mockRoot = mkdtempSync(join(tmpdir(), "g2o-mcpmark-creds-"));
    try {
      mkdirSync(join(mockRoot, "src", "mcp_services", "github"), { recursive: true });
      writeFileSync(
        join(mockRoot, "src", "mcp_services", "github", "github_state_manager.py"),
        "# stub",
      );
      const capturedEnvs: Array<NodeJS.ProcessEnv | undefined> = [];
      const evalEnv = {
        MCPMARK_GITHUB_TOKEN: "ghp_mcpmark_primary",
        GITHUB_TOKENS: "ghp_pool_a,ghp_pool_b",
        GITHUB_PAT: "ghp_pat_secondary,ghp_pat_extra",
      };
      const backend = createMcpmarkGithubBackend({
        mcpmarkRoot: mockRoot,
        evalEnv,
        execFileFn: async (_file, _args, opts) => {
          capturedEnvs.push(opts?.env);
          return {
            stdout:
              "__MCPJAM_GH_STATE__:" +
              JSON.stringify({
                repositoryUrl: "https://github.com/custom-eval-org/claude-code",
                evalOrg: "custom-eval-org",
                repoName: "claude-code",
                cleanupRepos: [["custom-eval-org", "claude-code"]],
              }),
            stderr: "",
          };
        },
      });
      expect(backend.readiness()).toEqual([]);
      const task = getSuite("mcpmark-github").task(
        "mcpmark-github-easy-claude-code-add_terminal_shortcuts_doc",
      )!;
      await backend.prepareTask?.(task);
      expect(JSON.parse(capturedEnvs[0]?.G2O_GITHUB_TOKENS_JSON ?? "[]")).toEqual([
        "ghp_mcpmark_primary",
        "ghp_pool_a",
        "ghp_pool_b",
        "ghp_pat_secondary",
        "ghp_pat_extra",
      ]);

      const patOnlyBackend = createMcpmarkGithubBackend({
        mcpmarkRoot: mockRoot,
        evalEnv: { GITHUB_PAT: "ghp_pat_only_1,ghp_pat_only_2" },
        execFileFn: async (_file, _args, opts) => {
          capturedEnvs.push(opts?.env);
          return {
            stdout:
              "__MCPJAM_GH_STATE__:" +
              JSON.stringify({
                repositoryUrl: "https://github.com/custom-eval-org/claude-code",
                evalOrg: "custom-eval-org",
                repoName: "claude-code",
                cleanupRepos: [["custom-eval-org", "claude-code"]],
              }),
            stderr: "",
          };
        },
      });
      expect(patOnlyBackend.readiness()).toEqual([]);
      await patOnlyBackend.prepareTask?.(task);
      expect(JSON.parse(capturedEnvs[1]?.G2O_GITHUB_TOKENS_JSON ?? "[]")).toEqual([
        "ghp_pat_only_1",
        "ghp_pat_only_2",
      ]);
    } finally {
      rmSync(mockRoot, { recursive: true, force: true });
    }
  });

  it("integrates with upstream GitHubStateManager for private CDN setup, URL prompt injection, verifier env, and cleanup", async () => {
    const mockRoot = mkdtempSync(join(tmpdir(), "g2o-mcpmark-root-"));
    try {
      mkdirSync(join(mockRoot, "src", "mcp_services", "github"), { recursive: true });
      writeFileSync(
        join(mockRoot, "src", "mcp_services", "github", "github_state_manager.py"),
        "# stub",
      );
      mkdirSync(join(mockRoot, "tasks", "github", "easy", "claude-code", "add_terminal_shortcuts_doc"), {
        recursive: true,
      });
      writeFileSync(
        join(
          mockRoot,
          "tasks",
          "github",
          "easy",
          "claude-code",
          "add_terminal_shortcuts_doc",
          "verify.py",
        ),
        "# stub",
      );

      const calls: Array<{ file: string; args: string[]; env?: NodeJS.ProcessEnv }> = [];
      const backend = createMcpmarkGithubBackend({
        mcpmarkRoot: mockRoot,
        evalEnv: {
          GITHUB_TOKENS: "ghp_test_pool_1,ghp_test_pool_2",
          GITHUB_EVAL_ORG: "custom-eval-org",
        },
        execFileFn: async (file, args, opts) => {
          calls.push({ file, args, env: opts?.env });
          const inlineScript = args[1] ?? "";
          if (inlineScript.includes("mgr.set_up(task)")) {
            return {
              stdout:
                "log noise\n__MCPJAM_GH_STATE__:" +
                JSON.stringify({
                  repositoryUrl: "https://github.com/custom-eval-org/claude-code",
                  evalOrg: "custom-eval-org",
                  repoName: "claude-code",
                  cleanupRepos: [["custom-eval-org", "claude-code"]],
                  verifierToken: "ghp_test_pool_2",
                }),
              stderr: "",
            };
          }
          return { stdout: "verified\n", stderr: "" };
        },
      });

      const backendWithEvalEnv = createMcpmarkGithubBackend({
        mcpmarkRoot: mockRoot,
        evalEnv: {
          MCPMARK_GITHUB_TOKEN: "ghp_from_eval_env",
        },
      });
      expect(
        backendWithEvalEnv
          .readiness()
          .filter((p) => p.includes("MCPMARK_DIR") || p.includes("GITHUB_TOKENS")),
      ).toEqual([]);

      expect(backend.readiness().filter((p) => p.includes("MCPMARK_DIR") || p.includes("GITHUB_TOKENS"))).toEqual([]);

      const suite = makeMcpmarkSuite(backend);
      const task = suite.task("mcpmark-github-easy-claude-code-add_terminal_shortcuts_doc")!;
      const session = await suite.open();
      try {
        await session.prepareWave?.([task]);
        const prompt = session.openingMessage?.(task) ?? "";
        expect(prompt).toContain("https://github.com/custom-eval-org/claude-code");
        expect(prompt).toContain("custom-eval-org/claude-code");
        expect(prompt).not.toContain("mcpmark-eval/claude-code");

        const verification = await session.verifyWave(
          [{ task, wroteKeys: new Set(), answer: "" }],
          { judgeModel: "test" },
        );
        expect(verification.verifications[0]?.pass).toBe(true);

        const leftovers = await session.reset();
        expect(leftovers).toEqual([]);

        expect(calls).toHaveLength(3);
        expect(calls[0]?.args[1]).toContain("mgr.set_up(task)");
        expect(calls[0]?.args.join(" ")).not.toContain("ghp_test_pool");
        expect(calls[0]?.env?.G2O_GITHUB_TOKENS_JSON).toBe(
          JSON.stringify(["ghp_test_pool_1", "ghp_test_pool_2"]),
        );
        expect(calls[1]?.args[0]).toContain("verify.py");
        expect(calls[1]?.env?.MCP_GITHUB_TOKEN).toBe("ghp_test_pool_2");
        expect(calls[1]?.env?.GITHUB_EVAL_ORG).toBe("custom-eval-org");
        expect(calls[2]?.args[1]).toContain("mgr.clean_up(task)");
        expect(calls[2]?.args[2]).toContain("custom-eval-org");
      } finally {
        await session.close();
      }
    } finally {
      rmSync(mockRoot, { recursive: true, force: true });
    }
  });
});

describe("MCPMark Neon project scope", () => {
  it("pins the agent URL to NEON_PROJECT_ID and rejects a different projectId", () => {
    expect(neonMcpProjectUrl("https://mcp.neon.tech/mcp", "gentle-tooth-76832556")).toBe(
      "https://mcp.neon.tech/mcp?projectId=gentle-tooth-76832556",
    );
    expect(
      neonMcpProjectUrl("https://mcp.neon.tech/mcp?readonly=true", "gentle-tooth-76832556"),
    ).toBe("https://mcp.neon.tech/mcp?projectId=gentle-tooth-76832556");
    expect(() =>
      neonMcpProjectUrl(
        "https://mcp.neon.tech/mcp?projectId=delicate-forest-72133450",
        "gentle-tooth-76832556",
      ),
    ).toThrow(/does not match NEON_PROJECT_ID/);
  });

  it("reports an unscoped Neon connection until NEON_PROJECT_ID is set", () => {
    const dir = mkdtempSync(join(tmpdir(), "g2o-neon-scope-"));
    const envFile = join(dir, "eval.env");
    writeFileSync(envFile, "NEON_DATABASE_URL=postgres://u:p@localhost/neondb\nNEON_API_KEY=test\n");
    const previous = {
      evalEnv: process.env.MCPJAM_EVAL_ENV,
      projectId: process.env.NEON_PROJECT_ID,
      mcpUrl: process.env.NEON_MCP_URL,
    };
    process.env.MCPJAM_EVAL_ENV = envFile;
    delete process.env.NEON_PROJECT_ID;
    delete process.env.NEON_MCP_URL;
    try {
      expect(mcpmarkNeonBackend.readiness().some((problem) => problem.includes("Set NEON_PROJECT_ID"))).toBe(
        true,
      );
      process.env.NEON_PROJECT_ID = "gentle-tooth-76832556";
      expect(mcpmarkNeonBackend.readiness().some((problem) => problem.includes("NEON_PROJECT_ID"))).toBe(
        false,
      );
    } finally {
      if (previous.evalEnv === undefined) delete process.env.MCPJAM_EVAL_ENV;
      else process.env.MCPJAM_EVAL_ENV = previous.evalEnv;
      if (previous.projectId === undefined) delete process.env.NEON_PROJECT_ID;
      else process.env.NEON_PROJECT_ID = previous.projectId;
      if (previous.mcpUrl === undefined) delete process.env.NEON_MCP_URL;
      else process.env.NEON_MCP_URL = previous.mcpUrl;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
