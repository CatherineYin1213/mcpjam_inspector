/**
 * Environment backends for MCPMark suites: Notion (`mcpmark-notion`), GitHub
 * (`mcpmark-github`), and PostgreSQL (`mcpmark-postgres-neon` /
 * `mcpmark-postgres-supabase`). Each uses MCPMark's upstream `verify.py`
 * scripts deterministically when verified against a live workspace.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { MCPClientManager } from "@mcpjam/sdk";
import { BenchMcpClientManager } from "./bench-mcp-client.js";
import { HOSTED_MODE } from "../../config.js";
import {
  localAuthHeaders,
  localCredentialProblem,
  loadEvalEnv,
  postgresMcpAuthHeaders,
  runSeedReset,
  neonMcpProjectUrl,
  writableUrl,
} from "../mcp-util.js";
import type { G2OTask } from "../types.js";
import { pgEnvFromUrl } from "./crm-backends.js";
import { writableGitHubHeaders } from "./github-wb.js";
import { notionMcpmark } from "./notion-mcpmark.js";
import { benchDir } from "../datasets/workbench.js";

const execFileAsync = promisify(execFile);
const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";
const NEON_MCP_URL = "https://mcp.neon.tech/mcp";
const SUPABASE_MCP_URL = "https://mcp.supabase.com/mcp";

export function mcpmarkDir(): string | null {
  const configured = process.env.MCPMARK_DIR?.trim() || loadEvalEnv().MCPMARK_DIR;
  if (configured && existsSync(configured)) return resolve(configured);
  return null;
}

export async function runMcpmarkVerifier(args: {
  task: G2OTask;
  env?: NodeJS.ProcessEnv;
  mcpmarkRoot?: string | null;
  execFileFn?: (
    file: string,
    args: string[],
    opts?: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number; maxBuffer?: number },
  ) => Promise<{ stdout: string; stderr: string }>;
}): Promise<{ pass: boolean; details: string }> {
  const root = args.mcpmarkRoot !== undefined ? args.mcpmarkRoot : mcpmarkDir();
  const rel = args.task.verifier?.path;
  if (!root || !rel) {
    return {
      pass: false,
      details: "Set MCPMARK_DIR to an eval-sys/mcpmark checkout to run upstream verify.py scripts.",
    };
  }
  const script = join(root, rel);
  if (!existsSync(script)) {
    return { pass: false, details: `Missing MCPMark verifier script: ${script}` };
  }
  const execFn = args.execFileFn ?? execFileAsync;
  try {
    const { stdout, stderr } = await execFn(
      process.env.PYTHON?.trim() || "python3",
      [script],
      { cwd: root, env: { ...process.env, ...args.env }, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
    );
    return { pass: true, details: (stdout || stderr).trim() };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { pass: false, details: detail.slice(0, 400) };
  }
}

export interface McpmarkPreparedState {
  repositoryUrl?: string;
  evalOrg?: string;
  repoName?: string;
  cleanupRepos?: Array<[string, string]>;
  verifierToken?: string;
}

export interface McpmarkBackend {
  id: string;
  suiteId: string;
  label: string;
  product: string;
  serverId: string;
  datasetSubdir: "mcpmark" | "mcpmark_postgres";
  serviceFilter?: "notion" | "github";
  readiness(): string[];
  createManager(): MCPClientManager;
  prepareTask?(task: G2OTask): Promise<McpmarkPreparedState | void>;
  verifyTask(task: G2OTask, prepared?: McpmarkPreparedState): Promise<{ pass: boolean; details: string }>;
  resetTask(task?: G2OTask, prepared?: McpmarkPreparedState): Promise<string[]>;
}

export const mcpmarkNotionBackend: McpmarkBackend = {
  id: "notion-mcpmark",
  suiteId: "mcpmark-notion",
  label: "Notion",
  product: "Notion",
  serverId: "notion_mcpmark",
  datasetSubdir: "mcpmark",
  serviceFilter: "notion",
  readiness() {
    const problems = [...notionMcpmark.readiness()];
    if (!mcpmarkDir()) {
      problems.push("Set MCPMARK_DIR to an eval-sys/mcpmark checkout for verify.py end-state grading.");
    }
    return problems;
  },
  createManager() {
    const url = "https://mcp.notion.com/mcp";
    return new BenchMcpClientManager({
      notion_mcpmark: { url, requestInit: { headers: localAuthHeaders(url) } },
    });
  },
  verifyTask: (task) => runMcpmarkVerifier({ task }),
  resetTask: () => notionMcpmark.reset(),
};

const GITHUB_STATE_MARKER = "__MCPJAM_GH_STATE__:";
const GITHUB_STATE_MANAGER_REL = join("src", "mcp_services", "github", "github_state_manager.py");

export type McpmarkGithubDeps = {
  execFileFn?: (
    file: string,
    args: string[],
    opts?: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number; maxBuffer?: number },
  ) => Promise<{ stdout: string; stderr: string }>;
  evalEnv?: Record<string, string>;
  mcpmarkRoot?: string | null;
  checkFileExistsFn?: (path: string) => boolean;
};

function splitTokens(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Resolves GitHub tokens for MCPMark setup and verification with clear precedence
 * and no logging: `MCPMARK_GITHUB_TOKEN` > `GITHUB_TOKENS` > `GITHUB_TOKEN` >
 * `GH_TOKEN` > `GITHUB_PAT` > GitHub MCP Bearer header.
 */
function githubTokens(evalEnv: Record<string, string>): string[] {
  const ordered = [
    ...splitTokens(evalEnv.MCPMARK_GITHUB_TOKEN),
    ...splitTokens(evalEnv.GITHUB_TOKENS),
    ...splitTokens(evalEnv.GITHUB_TOKEN),
    ...splitTokens(evalEnv.GH_TOKEN),
    ...splitTokens(evalEnv.GITHUB_PAT),
  ];
  const auth = localAuthHeaders(GITHUB_MCP_URL).Authorization ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (match?.[1]) ordered.push(match[1]);
  return [...new Set(ordered)];
}

/**
 * Auth headers for the agent's GitHub MCP connection (`GITHUB_MCP_URL`):
 * prefers `~/.mcpjam/local-secrets.json` when active, otherwise falls back to
 * `GITHUB_PAT` > `GITHUB_TOKEN` > `GH_TOKEN` > `MCPMARK_GITHUB_TOKEN` in eval env.
 */
function githubMcpAuthHeaders(evalEnv: Record<string, string>): Record<string, string> {
  const local = localAuthHeaders(GITHUB_MCP_URL);
  if (local.Authorization) return local;
  if (HOSTED_MODE) return local;
  const fallback = [
    ...splitTokens(evalEnv.GITHUB_PAT),
    ...splitTokens(evalEnv.GITHUB_TOKEN),
    ...splitTokens(evalEnv.GH_TOKEN),
    ...splitTokens(evalEnv.GITHUB_TOKENS),
    ...splitTokens(evalEnv.MCPMARK_GITHUB_TOKEN),
  ][0];
  return fallback ? { ...local, Authorization: `Bearer ${fallback}` } : local;
}

function resolveGithubStateManagerRoot(deps?: McpmarkGithubDeps): {
  root: string | null;
  stateManagerPath: string | null;
} {
  const existsFn = deps?.checkFileExistsFn ?? existsSync;
  const root = deps?.mcpmarkRoot !== undefined ? deps.mcpmarkRoot : mcpmarkDir();
  if (!root) return { root: null, stateManagerPath: null };
  const candidate = join(root, GITHUB_STATE_MANAGER_REL);
  return { root, stateManagerPath: existsFn(candidate) ? candidate : null };
}

function parseGithubStateOutput(stdout: string): McpmarkPreparedState {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const raw = line.startsWith(GITHUB_STATE_MARKER)
      ? line.slice(GITHUB_STATE_MARKER.length).trim()
      : line.startsWith("{")
        ? line
        : null;
    if (!raw) continue;
    const parsed = JSON.parse(raw) as McpmarkPreparedState;
    if (parsed.repositoryUrl && parsed.evalOrg) return parsed;
  }
  throw new Error("Upstream GitHubStateManager did not output repository state metadata.");
}

function githubTaskPayload(task: G2OTask, root: string): Record<string, unknown> {
  const init = task.initial_state as { name?: string } | undefined;
  const categoryId = String(task.source.initial_state ?? init?.name ?? "").trim();
  const taskId = String(task.source.task_id ?? task.goal_id);
  const repoPath = String(task.source.repo_path ?? "");
  return {
    categoryId,
    taskId,
    taskDir: repoPath ? join(root, repoPath) : root,
  };
}

function githubTemplatesRoot(root: string, env: Record<string, string>, existsFn: (p: string) => boolean): string {
  const configured = env.MCPMARK_GITHUB_TEMPLATES_ROOT?.trim() || env.GITHUB_TEMPLATES_ROOT?.trim();
  if (configured) return configured;
  const repoTemplates = join(root, "github_state");
  if (existsFn(repoTemplates)) return repoTemplates;
  return join(homedir(), ".mcpjam", "cache", "mcpmark", "github_state");
}

function buildGithubStateManagerScript(action: "setup" | "cleanup"): string {
  const common = [
    "import json, os, sys",
    "from pathlib import Path",
    "from src.mcp_services.github.github_state_manager import GitHubStateManager",
    "from src.mcp_services.github.github_task_manager import GitHubTask",
    "tokens = json.loads(os.environ['G2O_GITHUB_TOKENS_JSON'])",
    "eval_org = os.environ['GITHUB_EVAL_ORG']",
    "templates_root = os.environ['MCPMARK_GITHUB_TEMPLATES_ROOT']",
    "Path(templates_root).mkdir(parents=True, exist_ok=True)",
    "mgr = GitHubStateManager(",
    "    github_token=tokens if len(tokens) > 1 else tokens[0],",
    "    eval_org=eval_org,",
    "    templates_root=templates_root,",
    ")",
    "payload = json.loads(sys.argv[1])",
    "task_dir = Path(payload['taskDir'])",
    "task = GitHubTask(",
    "    task_instruction_path=task_dir / 'description.md',",
    "    task_verification_path=task_dir / 'verify.py',",
    "    service='github',",
    "    category_id=payload['categoryId'],",
    "    task_id=payload['taskId'],",
    "    task_name=payload['taskId'],",
    ")",
  ];
  if (action === "setup") {
    return [
      ...common,
      "if not mgr.set_up(task):",
      "    raise RuntimeError(f'GitHubStateManager.set_up failed for {task.name}')",
      "mgr.set_verification_environment()",
      "cleanup_repos = [[o, r] for (o, r) in getattr(mgr, '_repos_to_cleanup', [])]",
      "repo_url = task.repository_url or ''",
      "repo_name = repo_url.rstrip('/').split('/')[-1] if repo_url else ''",
      "info = {",
      "    'repositoryUrl': repo_url,",
      "    'evalOrg': mgr.eval_org,",
      "    'repoName': repo_name,",
      "    'cleanupRepos': cleanup_repos,",
      "    'verifierToken': os.environ.get('MCP_GITHUB_TOKEN') or mgr.github_token,",
      "}",
      `print('${GITHUB_STATE_MARKER}' + json.dumps(info))`,
    ].join("\n");
  }
  return [
    ...common,
    "cleanup_repos = payload.get('cleanupRepos') or []",
    "if not cleanup_repos:",
    "    raise RuntimeError('No prepared MCPMark GitHub repository recorded for cleanup.')",
    "mgr._repos_to_cleanup = [(item[0], item[1]) for item in cleanup_repos]",
    "if not mgr.clean_up(task):",
    "    raise RuntimeError(f'GitHubStateManager.clean_up failed for {cleanup_repos}')",
  ].join("\n");
}

async function runGithubStateManager(args: {
  action: "setup" | "cleanup";
  task: G2OTask;
  cleanupRepos?: Array<[string, string]>;
  deps?: McpmarkGithubDeps;
}): Promise<McpmarkPreparedState | void> {
  const execFn = args.deps?.execFileFn ?? execFileAsync;
  const existsFn = args.deps?.checkFileExistsFn ?? existsSync;
  const env = args.deps?.evalEnv ?? loadEvalEnv();
  const { root, stateManagerPath } = resolveGithubStateManagerRoot(args.deps);
  if (!root || !stateManagerPath) {
    throw new Error(
      `Cannot run MCPMark GitHubStateManager: set MCPMARK_DIR to an eval-sys/mcpmark checkout containing ${GITHUB_STATE_MANAGER_REL}.`,
    );
  }
  const tokens = githubTokens(env);
  if (tokens.length === 0) {
    throw new Error(
      "Cannot run MCPMark GitHubStateManager: set GITHUB_TOKENS, GITHUB_TOKEN, or GH_TOKEN.",
    );
  }
  const evalOrg = env.GITHUB_EVAL_ORG?.trim() || env.G2O_MCPMARK_GITHUB_OWNER?.trim() || "mcpmark-eval";
  const templatesRoot = githubTemplatesRoot(root, env, existsFn);
  const payload = {
    ...githubTaskPayload(args.task, root),
    ...(args.cleanupRepos ? { cleanupRepos: args.cleanupRepos } : {}),
  };
  const { stdout } = await execFn(
    env.PYTHON?.trim() || "python3",
    ["-c", buildGithubStateManagerScript(args.action), JSON.stringify(payload)],
    {
      cwd: root,
      env: {
        ...process.env,
        PYTHONPATH: root,
        G2O_GITHUB_TOKENS_JSON: JSON.stringify(tokens),
        GITHUB_EVAL_ORG: evalOrg,
        MCPMARK_GITHUB_TEMPLATES_ROOT: templatesRoot,
      },
      timeout: 300_000,
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  if (args.action === "setup") {
    return parseGithubStateOutput(stdout);
  }
}

export function createMcpmarkGithubBackend(deps?: McpmarkGithubDeps): McpmarkBackend {
  return {
    id: "github-mcpmark",
    suiteId: "mcpmark-github",
    label: "GitHub",
    product: "GitHub",
    serverId: "github_mcpmark",
    datasetSubdir: "mcpmark",
    serviceFilter: "github",
    readiness() {
      if (HOSTED_MODE) return ["Runs only in a local build."];
      const problems: string[] = [];
      const env = deps?.evalEnv ?? loadEvalEnv();
      const hasMcpAuth = Boolean(githubMcpAuthHeaders(env).Authorization);
      if (!hasMcpAuth) {
        const cred = localCredentialProblem(GITHUB_MCP_URL, "GitHub");
        if (cred) problems.push(cred);
      }
      const { root, stateManagerPath } = resolveGithubStateManagerRoot(deps);
      if (!root || !stateManagerPath) {
        problems.push(
          `Set MCPMARK_DIR to an eval-sys/mcpmark checkout containing ${GITHUB_STATE_MANAGER_REL} for CDN repository setup, cleanup, and verify.py.`,
        );
      }
      if (githubTokens(env).length === 0) {
        problems.push(
          "Set MCPMARK_GITHUB_TOKEN, GITHUB_TOKENS, GITHUB_TOKEN, GH_TOKEN, or GITHUB_PAT so MCPMark GitHubStateManager can recreate private repositories per task, verify end state, and clean up afterward.",
        );
      }
      return problems;
    },
    createManager() {
      const env = deps?.evalEnv ?? loadEvalEnv();
      const headers = writableGitHubHeaders(githubMcpAuthHeaders(env));
      return new BenchMcpClientManager({
        github_mcpmark: { url: GITHUB_MCP_URL, requestInit: { headers } },
      });
    },
    async prepareTask(task) {
      return (await runGithubStateManager({ action: "setup", task, deps })) as McpmarkPreparedState;
    },
    async verifyTask(task, prepared) {
      const env = deps?.evalEnv ?? loadEvalEnv();
      const token = prepared?.verifierToken?.trim() || githubTokens(env)[0];
      const evalOrg =
        prepared?.evalOrg?.trim() || env.GITHUB_EVAL_ORG?.trim() || env.G2O_MCPMARK_GITHUB_OWNER?.trim();
      if (!token || !evalOrg) {
        return {
          pass: false,
          details:
            "Missing MCP_GITHUB_TOKEN or GITHUB_EVAL_ORG from MCPMark GitHubStateManager setup; cannot verify repository.",
        };
      }
      return runMcpmarkVerifier({
        task,
        mcpmarkRoot: deps?.mcpmarkRoot,
        execFileFn: deps?.execFileFn,
        env: {
          MCP_GITHUB_TOKEN: token,
          GITHUB_EVAL_ORG: evalOrg,
          ...(prepared?.repositoryUrl ? { GITHUB_REPO_URL: prepared.repositoryUrl } : {}),
        },
      });
    },
    async resetTask(task, prepared) {
      if (!task) {
        throw new Error("Cannot reset MCPMark GitHub repository without the completed task metadata.");
      }
      if (!prepared?.cleanupRepos?.length) {
        throw new Error(
          `Cannot reset MCPMark GitHub repository for ${task.goal_id}: no prepared repository recorded by GitHubStateManager.`,
        );
      }
      await runGithubStateManager({
        action: "cleanup",
        task,
        cleanupRepos: prepared.cleanupRepos,
        deps,
      });
      return [];
    },
  };
}

export const mcpmarkGithubBackend: McpmarkBackend = createMcpmarkGithubBackend();

function makeMcpmarkPostgresBackend(args: {
  server: "neon" | "supabase";
  label: string;
  product: string;
  mcpUrl: string;
  readonlyMcpUrl: string;
  apiKeyEnv: string;
  mcpEnvVar: string;
  dbUrlVar: string;
  /** When set, the agent MCP URL must include this env var as `projectId`. */
  projectIdEnv?: string;
}): McpmarkBackend {
  const resolveMcpUrl = (env: Record<string, string>): { url: string; problem?: string } => {
    const raw = env[args.mcpEnvVar] || args.mcpUrl;
    if (!args.projectIdEnv) return { url: writableUrl(raw) };
    const projectId = env[args.projectIdEnv]?.trim();
    if (!projectId) {
      return {
        url: writableUrl(raw),
        problem:
          `Set ${args.projectIdEnv} to the Neon project that owns ${args.dbUrlVar}. ` +
          "Without ?projectId= the agent can write a different Neon project than verify.py grades.",
      };
    }
    try {
      return { url: neonMcpProjectUrl(raw, projectId) };
    } catch (error) {
      return {
        url: writableUrl(raw),
        problem: error instanceof Error ? error.message : String(error),
      };
    }
  };
  const mcpUrl = () => {
    const resolved = resolveMcpUrl(loadEvalEnv());
    if (resolved.problem) throw new Error(resolved.problem);
    return resolved.url;
  };
  // Stored credentials are keyed by the unscoped URL, so look them up before `?projectId=` is added.
  const authHeaders = () =>
    postgresMcpAuthHeaders(
      writableUrl(loadEvalEnv()[args.mcpEnvVar] || args.mcpUrl),
      args.readonlyMcpUrl,
      args.apiKeyEnv,
    );
  return {
    id: `mcpmark-${args.server}`,
    suiteId: `mcpmark-postgres-${args.server}`,
    label: args.label,
    product: args.product,
    serverId: args.server,
    datasetSubdir: "mcpmark_postgres",
    readiness() {
      if (HOSTED_MODE) return ["Runs only in a local build."];
      const problems: string[] = [];
      if (!authHeaders().Authorization) {
        const cred = localCredentialProblem(args.readonlyMcpUrl, args.product);
        if (cred) problems.push(cred);
      }
      const env = loadEvalEnv();
      if (!env[args.dbUrlVar]) {
        problems.push(`Set ${args.dbUrlVar} in ~/.mcpjam/eval.env for writable Postgres resets & verification.`);
      }
      const scoped = resolveMcpUrl(env);
      if (scoped.problem) problems.push(scoped.problem);
      if (!mcpmarkDir()) {
        problems.push("Set MCPMARK_DIR to an eval-sys/mcpmark checkout for verify.py end-state grading.");
      }
      return problems;
    },
    createManager() {
      const url = mcpUrl();
      return new BenchMcpClientManager({
        [args.server]: { url, requestInit: { headers: authHeaders() } },
      });
    },
    async prepareTask(task) {
      const category = String((task.initial_state as { database?: string } | undefined)?.database ?? "");
      if (!category) return;
      await runSeedReset({ benchDir: benchDir(), servers: [args.server], category });
    },
    async verifyTask(task) {
      const dbUrl = loadEvalEnv()[args.dbUrlVar];
      const pgEnv = dbUrl ? pgEnvFromUrl(dbUrl) : undefined;
      return runMcpmarkVerifier({
        task,
        env: pgEnv
          ? {
              POSTGRES_HOST: pgEnv.PGHOST,
              POSTGRES_PORT: pgEnv.PGPORT,
              POSTGRES_DATABASE: pgEnv.PGDATABASE,
              POSTGRES_USERNAME: pgEnv.PGUSER,
              POSTGRES_PASSWORD: pgEnv.PGPASSWORD,
            }
          : undefined,
      });
    },
    async resetTask(task) {
      const category = String((task?.initial_state as { database?: string } | undefined)?.database ?? "");
      if (category) {
        await runSeedReset({ benchDir: benchDir(), servers: [args.server], category });
      }
      return [];
    },
  };
}

export const mcpmarkNeonBackend = makeMcpmarkPostgresBackend({
  server: "neon",
  label: "Neon",
  product: "Neon PostgreSQL",
  mcpUrl: NEON_MCP_URL,
  readonlyMcpUrl: `${NEON_MCP_URL}?readonly=true`,
  apiKeyEnv: "NEON_API_KEY",
  mcpEnvVar: "NEON_MCP_URL",
  dbUrlVar: "NEON_DATABASE_URL",
  projectIdEnv: "NEON_PROJECT_ID",
});

export const mcpmarkSupabaseBackend = makeMcpmarkPostgresBackend({
  server: "supabase",
  label: "Supabase",
  product: "Supabase PostgreSQL",
  mcpUrl: SUPABASE_MCP_URL,
  readonlyMcpUrl: `${SUPABASE_MCP_URL}?read_only=true`,
  apiKeyEnv: "SUPABASE_ACCESS_TOKEN",
  mcpEnvVar: "SUPABASE_MCP_URL",
  dbUrlVar: "SUPABASE_DATABASE_URL",
});
