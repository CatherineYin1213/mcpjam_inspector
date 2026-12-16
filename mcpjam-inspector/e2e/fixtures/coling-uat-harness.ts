import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const INSPECTOR_DIR = fileURLToPath(new URL("../../", import.meta.url));
export const REPO_ROOT = path.resolve(INSPECTOR_DIR, "..");
export const TSX_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "tsx");

export async function getFreePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to allocate TCP port")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHttpOk(
  url: string,
  label: string,
  child?: ChildProcess,
  outputRef?: { text: string },
  timeoutMs = 90_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response yet";
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(
        `${label} exited early with code ${child.exitCode}.\n${outputRef?.text ?? ""}`,
      );
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(
    `Timed out waiting for ${label} at ${url} (${lastError}).\n${outputRef?.text ?? ""}`,
  );
}

function killProcessTree(child: ChildProcess | null): void {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform !== "win32" && child.pid) {
      process.kill(-child.pid, "SIGTERM");
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    // Ignore ESRCH if process already exited.
  }
}

export interface FixtureMcpHandle {
  url: string;
  port: number;
  recordedHeaders: Array<{
    method: string;
    path: string;
    authorization?: string;
    customHeaders: Record<string, string | string[] | undefined>;
  }>;
  stop: () => Promise<void>;
}

/**
 * Starts the repo's real `mcp-check-fixture` streamable-HTTP MCP server behind
 * a transparent local HTTP proxy that records incoming request headers (e.g.
 * to verify `MCPJAM_LOCAL_SECRETS=1` header injection without modifying the fixture).
 */
export async function startFixtureMcpServer(): Promise<FixtureMcpHandle> {
  const upstreamPort = await getFreePort();
  const proxyPort = await getFreePort();
  const fixtureEntry = path.join(
    INSPECTOR_DIR,
    "test-servers",
    "mcp-check-fixture",
    "src",
    "server.ts",
  );
  const outputRef = { text: "" };
  const upstream = spawn(TSX_BIN, [fixtureEntry], {
    cwd: INSPECTOR_DIR,
    detached: process.platform !== "win32",
    env: {
      ...process.env,
      PORT: String(upstreamPort),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  upstream.stdout?.on("data", (chunk: Buffer) => {
    outputRef.text += chunk.toString();
  });
  upstream.stderr?.on("data", (chunk: Buffer) => {
    outputRef.text += chunk.toString();
  });

  const recordedHeaders: FixtureMcpHandle["recordedHeaders"] = [];
  const proxy = http.createServer((req, res) => {
    recordedHeaders.push({
      method: req.method ?? "GET",
      path: req.url ?? "/",
      authorization: req.headers.authorization,
      customHeaders: { ...req.headers },
    });
    const upstreamReq = http.request(
      {
        hostname: "127.0.0.1",
        port: upstreamPort,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstreamReq.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502);
      }
      res.end(String(err));
    });
    req.pipe(upstreamReq);
  });

  await new Promise<void>((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(proxyPort, "127.0.0.1", () => resolve());
  });

  await waitForHttpOk(
    `http://127.0.0.1:${upstreamPort}/health`,
    "mcp-check-fixture",
    upstream,
    outputRef,
    30_000,
  ).catch(async () => {
    // mcp-check-fixture responds 404/405 to GET /health or only serves POST /mcp;
    // probe POST /mcp initialize instead if /health is not mounted.
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if (upstream.exitCode !== null) {
        throw new Error(
          `mcp-check-fixture exited early (${upstream.exitCode}):\n${outputRef.text}`,
        );
      }
      try {
        const res = await fetch(`http://127.0.0.1:${upstreamPort}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-06-18",
              capabilities: {},
              clientInfo: { name: "uat-probe", version: "1.0.0" },
            },
          }),
        });
        if (res.ok) return;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`mcp-check-fixture did not answer initialize:\n${outputRef.text}`);
  });

  // Clear probe traffic from recordedHeaders so tests see only Inspector traffic.
  recordedHeaders.length = 0;

  return {
    url: `http://127.0.0.1:${proxyPort}/mcp`,
    port: proxyPort,
    recordedHeaders,
    stop: async () => {
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
      killProcessTree(upstream);
    },
  };
}

export interface ColingUatAppHandle {
  clientUrl: string;
  serverUrl: string;
  token: string;
  accessUrl: (pathName?: string) => string;
  scratchDir: string;
  localEvalsDir: string;
  g2oRunsDir: string;
  logs: () => string;
  stop: () => Promise<void>;
}

/**
 * Starts an isolated local `dev:worktree` instance (`--no-worker --skip-prepare`)
 * in Vite development mode (signed-out local mode, COLING demo nav active by default).
 */
export async function startColingUatApp(
  extraEnv: Record<string, string | undefined> = {},
): Promise<ColingUatAppHandle> {
  const clientPort = await getFreePort();
  const serverPort = await getFreePort();
  const scratchDir = mkdtempSync(path.join(tmpdir(), "mcpjam-coling-uat-"));
  const localEvalsDir = path.join(scratchDir, "local-evals");
  const g2oRunsDir = path.join(scratchDir, "g2o-runs");
  const token =
    extraEnv.MCPJAM_SESSION_TOKEN ?? "coling-uat-session-token-32chars";

  const outputRef = { text: "" };
  const child = spawn(
    process.execPath,
    [
      "scripts/dev-worktree.mjs",
      "auto",
      "--no-worker",
      "--skip-prepare",
      "--client-port",
      String(clientPort),
      "--server-port",
      String(serverPort),
    ],
    {
      cwd: INSPECTOR_DIR,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        MCPJAM_SESSION_TOKEN: token,
        MCPJAM_INSPECTOR_SUPPRESS_AUTO_OPEN: "1",
        LOCAL_EVALS_DIR: localEvalsDir,
        G2O_SWARM_RUNS_DIR: g2oRunsDir,
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", (chunk: Buffer) => {
    outputRef.text += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    outputRef.text += chunk.toString();
  });

  const serverUrl = `http://127.0.0.1:${serverPort}`;
  const clientUrl = `http://localhost:${clientPort}`;

  try {
    await Promise.all([
      waitForHttpOk(`${serverUrl}/health`, "inspector server", child, outputRef),
      waitForHttpOk(`${clientUrl}/`, "inspector vite client", child, outputRef),
    ]);
  } catch (error) {
    killProcessTree(child);
    rmSync(scratchDir, { recursive: true, force: true });
    throw error;
  }

  return {
    clientUrl,
    serverUrl,
    token,
    accessUrl: (pathName = "/servers") => {
      const normalized = pathName.startsWith("/") ? pathName : `/${pathName}`;
      return `${clientUrl}${normalized}#token=${token}`;
    },
    scratchDir,
    localEvalsDir,
    g2oRunsDir,
    logs: () => outputRef.text,
    stop: async () => {
      killProcessTree(child);
      await new Promise((r) => setTimeout(r, 400));
      rmSync(scratchDir, { recursive: true, force: true });
    },
  };
}
