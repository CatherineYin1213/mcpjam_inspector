import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  evalServerNames,
  restorableEnvironments,
  withEnvironmentHeld,
  withEnvironmentRestore,
  type RestorableEnvironment,
} from "../environment-restore.js";

function environment(
  id: string,
  label: string,
  opts: { ready?: boolean; aliases?: string[]; reset?: () => Promise<string[]> } = {},
): RestorableEnvironment {
  return {
    id,
    label,
    serverNames: [id, label, id.replace("-", "_"), ...(opts.aliases ?? [])],
    readiness: () => (opts.ready === false ? ["no credential"] : []),
    reset: opts.reset ?? (async () => []),
  };
}

const linear = environment("linear-wb", "Linear WB");
const jira = environment("jira-wb", "Jira WB", { aliases: ["Jira"] });

describe("environment restore", () => {
  it("matches environments by server name, id or alias", () => {
    expect(restorableEnvironments(["Linear WB", "Slack"], [linear, jira])).toEqual([linear]);
    expect(restorableEnvironments(["jira_wb"], [linear, jira])).toEqual([jira]);
    expect(restorableEnvironments(["Jira"], [linear, jira])).toEqual([jira]);
    expect(restorableEnvironments(["Linear"], [linear, jira])).toEqual([]);
    expect(
      evalServerNames(["srv_1"], {
        servers: ["srv_1"],
        serverBindings: [{ serverName: "Linear WB", projectServerId: "srv_1" }, null],
      }),
    ).toEqual(["srv_1", "srv_1", "Linear WB"]);
  });

  it("covers every write family's servers", () => {
    const ids = (names: string[]) => restorableEnvironments(names).map((env) => env.id);
    expect(ids(["Linear WB", "Jira", "GitHub WB"])).toEqual(["linear-wb", "jira-wb", "github-wb"]);
    expect(
      ids(["Neon", "Supabase", "Google Sheets", "Stripe", "Paddle", "Gmail", "Google Calendar", "Cloudflare"]),
    ).toEqual(["neon", "supabase", "gsheets", "stripe", "paddle", "gmail", "gcalendar", "cloudflare"]);
    // Evaluate's Linear is another workspace, its GitHub is read-only, and read-only servers hold no fixture.
    expect(ids(["Notion"])).toEqual(["notion-mcpmark"]);
    expect(ids(["Linear", "GitHub", "Exa", "arXiv"])).toEqual([]);
  });

  it("resets before and after each holder, one at a time, skipping a reset the last holder just did", async () => {
    const events: string[] = [];
    const env = environment("linear-wb", "Linear WB", {
      reset: async () => {
        events.push("reset linear-wb");
        return [];
      },
    });
    const run = (name: string) =>
      withEnvironmentRestore(
        ["Linear WB"],
        async () => {
          events.push(`start ${name}`);
          await Promise.resolve();
          events.push(`end ${name}`);
          return name;
        },
        { environments: [env] },
      );
    await expect(Promise.all([run("a"), run("b")])).resolves.toEqual(["a", "b"]);
    expect(events).toEqual([
      "reset linear-wb",
      "start a",
      "end a",
      "reset linear-wb",
      "start b",
      "end b",
      "reset linear-wb",
    ]);
  });

  it("still runs the work and frees the environment when a reset fails", async () => {
    const failing = environment("linear-wb", "Linear WB", {
      reset: async () => {
        throw new Error("Linear is down");
      },
    });
    const opts = { environments: [failing] };
    await expect(withEnvironmentRestore(["Linear WB"], async () => 1, opts)).resolves.toBe(1);
    await expect(withEnvironmentRestore(["Linear WB"], async () => 2, opts)).resolves.toBe(2);
  });

  it("frees the environment when the work throws, and skips servers it cannot reset", async () => {
    const events: string[] = [];
    const reset = async () => {
      events.push("reset");
      return [];
    };
    await expect(
      withEnvironmentRestore(["Linear WB"], async () => Promise.reject(new Error("boom")), {
        environments: [environment("linear-wb", "Linear WB", { reset })],
      }),
    ).rejects.toThrow("boom");
    expect(events).toEqual(["reset", "reset"]);
    await expect(
      withEnvironmentRestore(["Linear WB"], async () => "ok", {
        environments: [environment("linear-wb", "Linear WB", { ready: false, reset })],
      }),
    ).resolves.toBe("ok");
    expect(events).toEqual(["reset", "reset"]);
  });

  it("resolves dataset IDs in strict benchmark mode without changing ordinary matches", async () => {
    for (const name of ["Google Sheets", "Google Calendar"]) {
      const [registered] = restorableEnvironments([name]);
      const fixture = { ...registered, readiness: () => ["missing credentials"] };
      expect(restorableEnvironments([fixture.id], [fixture])).toEqual([]);
      await expect(
        withEnvironmentRestore([fixture.id], async () => "ran", {
          environments: [fixture],
          strict: true,
        }),
      ).rejects.toThrow("Fixture not ready");
    }
  });

  it("refuses an unready or dirty fixture only in strict mode", async () => {
    let calls = 0;
    const run = (env: RestorableEnvironment) =>
      withEnvironmentRestore(["Linear WB"], async () => ++calls, {
        environments: [env],
        strict: true,
      });
    await expect(
      run(environment("linear-wb", "Linear WB", { ready: false })),
    ).rejects.toThrow("Fixture not ready");
    let dirty = true;
    const env = environment("linear-wb", "Linear WB", {
      reset: async () => (dirty ? ["unexpected issue"] : []),
    });
    await expect(run(env)).rejects.toThrow("Fixture reset failed");
    expect(calls).toBe(0);
    dirty = false;
    await expect(run(env)).resolves.toBe(1);
    dirty = true;
    await expect(run(env)).rejects.toThrow("Fixture cleanup failed");
    await expect(run(env)).rejects.toThrow("Fixture reset failed");
    expect(calls).toBe(2);
  });

  it("stops waiting when the run is cancelled", async () => {
    let finishFirst!: () => void;
    const first = withEnvironmentRestore(
      ["Linear WB"],
      () => new Promise<void>((resolve) => (finishFirst = resolve)),
      { environments: [linear] },
    );
    await Promise.resolve();
    const controller = new AbortController();
    const second = withEnvironmentRestore(["Linear WB"], async () => "late", {
      environments: [linear],
      signal: controller.signal,
    });
    controller.abort(new Error("cancelled"));
    await expect(second).rejects.toThrow("cancelled");
    for (let i = 0; i < 5 && !finishFirst; i++) await Promise.resolve();
    finishFirst();
    await first;
    await expect(
      withEnvironmentRestore(["Linear WB"], async () => "next", { environments: [linear] }),
    ).resolves.toBe("next");
  });

  it("enforces a cross-process lockfile and cleans stale dead-PID locks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "g2o-lock-test-"));
    const prevLockDir = process.env.G2O_SWARM_LOCK_DIR;
    process.env.G2O_SWARM_LOCK_DIR = dir;
    try {
      const lockFile = join(dir, "linear-wb.lock");

      // Dead PID lock is reclaimed immediately.
      writeFileSync(lockFile, "99999999\n");
      const reclaimed = await withEnvironmentRestore(["Linear WB"], async () => "reclaimed", {
        environments: [linear],
      });
      expect(reclaimed).toBe("reclaimed");

      // Live PID lock (current process) blocks until removed, and aborts cleanly if cancelled.
      writeFileSync(lockFile, `${process.pid}\n`);
      const abortCtrl = new AbortController();
      const blocked = withEnvironmentRestore(["Linear WB"], async () => "blocked", {
        environments: [linear],
        signal: abortCtrl.signal,
      });
      setTimeout(() => abortCtrl.abort(new Error("aborted waiting on peer process")), 40);
      await expect(blocked).rejects.toThrow("aborted waiting on peer process");

      // Removing the external lock lets the next run proceed cleanly.
      setTimeout(() => {
        unlinkSync(lockFile);
      }, 60);
      await expect(
        withEnvironmentRestore(["Linear WB"], async () => "unblocked", {
          environments: [linear],
        }),
      ).resolves.toBe("unblocked");
    } finally {
      if (prevLockDir === undefined) delete process.env.G2O_SWARM_LOCK_DIR;
      else process.env.G2O_SWARM_LOCK_DIR = prevLockDir;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("holds cross-process locks for aliases, multi-service environments, and fallback suite IDs", async () => {
    const idsWithDataset = (names: string[]) =>
      restorableEnvironments(names, undefined, true).map((env) => env.id);
    expect(idsWithDataset(["mcpmark-neon"])).toEqual(["neon"]);
    expect(idsWithDataset(["mcpmark-supabase"])).toEqual(["supabase"]);
    expect(idsWithDataset(["comm"])).toEqual(["gmail", "gcalendar"]);
    expect(idsWithDataset(["notion-mcpmark"])).toEqual(["notion-mcpmark"]);
    expect(idsWithDataset(["gsheets"])).toEqual(["gsheets"]);

    const dir = mkdtempSync(join(tmpdir(), "g2o-held-lock-test-"));
    const prevLockDir = process.env.G2O_SWARM_LOCK_DIR;
    process.env.G2O_SWARM_LOCK_DIR = dir;
    try {
      await withEnvironmentHeld("mcpmark-neon", async () => {
        expect(existsSync(join(dir, "neon.lock"))).toBe(true);
      });
      expect(existsSync(join(dir, "neon.lock"))).toBe(false);

      await withEnvironmentHeld("comm", async () => {
        expect(existsSync(join(dir, "gmail.lock"))).toBe(true);
        expect(existsSync(join(dir, "gcalendar.lock"))).toBe(true);
      });
      expect(existsSync(join(dir, "gmail.lock"))).toBe(false);
      expect(existsSync(join(dir, "gcalendar.lock"))).toBe(false);

      for (const id of ["notion-mcpmark", "github-mcpmark", "excalidraw", "drawio"]) {
        await withEnvironmentHeld(id, async () => {
          expect(existsSync(join(dir, `${id}.lock`))).toBe(true);
        });
        expect(existsSync(join(dir, `${id}.lock`))).toBe(false);
      }
    } finally {
      if (prevLockDir === undefined) delete process.env.G2O_SWARM_LOCK_DIR;
      else process.env.G2O_SWARM_LOCK_DIR = prevLockDir;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
