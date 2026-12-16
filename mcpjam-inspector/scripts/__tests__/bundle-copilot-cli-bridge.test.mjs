import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const inspector = fileURLToPath(new URL("../../", import.meta.url));

test("Copilot rebuilds leave the watched bootstrap untouched until inputs change", async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), "copilot-bridge-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const scripts = join(scratch, "scripts");
  const root = join(scratch, "server/utils/harness/copilot-cli");
  const bridge = join(root, "bridge");
  const output = join(root, "generated/bootstrap.ts");
  await mkdir(scripts);
  await mkdir(bridge, { recursive: true });
  for (const name of [
    "bundle-copilot-cli-bridge.mjs",
    "bundle-codex-appserver-bridge.mjs",
  ]) {
    await cp(join(inspector, "scripts", name), join(scripts, name));
  }
  await symlink(
    join(inspector, "scripts/lib"),
    join(scripts, "lib"),
    "junction",
  );
  await symlink(
    join(inspector, "../node_modules"),
    join(scratch, "node_modules"),
    "junction",
  );
  await writeFile(join(bridge, "index.ts"), "export const value = 1;");
  await writeFile(join(bridge, "package.json"), "{}");
  await writeFile(join(bridge, "pnpm-workspace.yaml"), "");
  const lock = join(bridge, "pnpm-lock.yaml");
  await writeFile(lock, "lockfileVersion: '9.0'");
  const build = () =>
    execFileSync(process.execPath, [
      join(scripts, "bundle-copilot-cli-bridge.mjs"),
    ]);

  build();
  const original = await readFile(output, "utf8");
  const past = new Date("2020-01-01T00:00:00Z");
  await utimes(output, past, past);
  build();
  assert.equal(await readFile(output, "utf8"), original);
  assert.equal((await stat(output)).mtimeMs, past.getTime());

  await writeFile(lock, "lockfileVersion: '9.1'");
  build();
  assert.match(await readFile(output, "utf8"), /lockfileVersion: '9\.1'/);
});
