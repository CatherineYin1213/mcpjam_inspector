import { describe, expect, it } from "vitest";
import type { WorkbenchBackend } from "../environments/workbench-backend.js";
import {
  evalServerNames,
  restorableEnvironments,
  withEnvironmentRestore,
} from "../environment-restore.js";

function backend(id: string, label: string, ready = true): WorkbenchBackend {
  return {
    id,
    label,
    serverId: id.replace("-", "_"),
    readiness: () => (ready ? [] : ["no credential"]),
  } as unknown as WorkbenchBackend;
}

const linear = backend("linear-wb", "Linear WB");
const jira = backend("jira-wb", "Jira WB");

describe("environment restore", () => {
  it("matches WorkBench environments by server name or id", () => {
    expect(restorableEnvironments(["Linear WB", "Slack"], [linear, jira])).toEqual([linear]);
    expect(restorableEnvironments(["jira_wb"], [linear, jira])).toEqual([jira]);
    expect(restorableEnvironments(["Linear"], [linear, jira])).toEqual([]);
    expect(
      evalServerNames(["srv_1"], {
        servers: ["srv_1"],
        serverBindings: [{ serverName: "Linear WB", projectServerId: "srv_1" }, null],
      }),
    ).toEqual(["srv_1", "srv_1", "Linear WB"]);
  });

  it("resets before and after each holder, one holder at a time", async () => {
    const events: string[] = [];
    const reset = async (b: WorkbenchBackend) => {
      events.push(`reset ${b.id}`);
      return [];
    };
    const run = (name: string) =>
      withEnvironmentRestore(
        ["Linear WB"],
        async () => {
          events.push(`start ${name}`);
          await Promise.resolve();
          events.push(`end ${name}`);
          return name;
        },
        { backends: [linear], reset },
      );
    await expect(Promise.all([run("a"), run("b")])).resolves.toEqual(["a", "b"]);
    expect(events).toEqual([
      "reset linear-wb",
      "start a",
      "end a",
      "reset linear-wb",
      "reset linear-wb",
      "start b",
      "end b",
      "reset linear-wb",
    ]);
  });

  it("still runs the work and frees the environment when a reset fails", async () => {
    const reset = async () => {
      throw new Error("Linear is down");
    };
    const opts = { backends: [linear], reset };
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
        backends: [linear],
        reset,
      }),
    ).rejects.toThrow("boom");
    expect(events).toEqual(["reset", "reset"]);
    await expect(
      withEnvironmentRestore(["Linear WB"], async () => "ok", {
        backends: [backend("linear-wb", "Linear WB", false)],
        reset,
      }),
    ).resolves.toBe("ok");
    expect(events).toEqual(["reset", "reset"]);
  });

  it("stops waiting when the run is cancelled", async () => {
    let finishFirst!: () => void;
    const reset = async () => [];
    const first = withEnvironmentRestore(
      ["Linear WB"],
      () => new Promise<void>((resolve) => (finishFirst = resolve)),
      { backends: [linear], reset },
    );
    await Promise.resolve();
    const controller = new AbortController();
    const second = withEnvironmentRestore(["Linear WB"], async () => "late", {
      backends: [linear],
      reset,
      signal: controller.signal,
    });
    controller.abort(new Error("cancelled"));
    await expect(second).rejects.toThrow("cancelled");
    for (let i = 0; i < 5 && !finishFirst; i++) await Promise.resolve();
    finishFirst();
    await first;
    await expect(
      withEnvironmentRestore(["Linear WB"], async () => "next", { backends: [linear], reset }),
    ).resolves.toBe("next");
  });
});
