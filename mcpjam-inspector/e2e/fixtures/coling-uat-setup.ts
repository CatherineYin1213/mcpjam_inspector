import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const inspectorDir = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = path.resolve(inspectorDir, "..");

function runNpm(args: string[], cwd: string): void {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npmCmd, args, {
    cwd,
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(
      `COLING UAT globalSetup failed: npm ${args.join(" ")} exited with ${result.status}`,
    );
  }
}

export default async function colingUatGlobalSetup() {
  const sdkDist = path.join(repoRoot, "sdk", "dist", "index.js");
  if (!existsSync(sdkDist)) {
    runNpm(["run", "sdk:build"], inspectorDir);
  }
  const copilotBridge = path.join(
    inspectorDir,
    "server",
    "utils",
    "harness",
    "copilot-cli",
    "generated",
    "bootstrap.ts",
  );
  if (!existsSync(copilotBridge)) {
    runNpm(["run", "bundle:all"], inspectorDir);
  }
}
