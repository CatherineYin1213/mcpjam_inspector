import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  loadCommFixture,
  loadCommTasks,
  verifyCommSession,
} from "../datasets/workbench-comm.js";
import { isGoogleCalendarNotification } from "../environments/comm-backend.js";
import { getSuite } from "../suites.js";

beforeAll(() => {
  process.env.G2O_BENCH_DIR = fileURLToPath(
    new URL("../../../../examples/evals/g2o-bench", import.meta.url),
  );
});

describe("WorkBench Communication suite (Gmail + Calendar)", () => {
  it("loads 75 tasks in main split", () => {
    const suite = getSuite("workbench-comm");
    expect(suite.info.split).toBe("main");
    expect(suite.tasks()).toHaveLength(75);
  });

  it("verifies deleted emails and created/changed calendar events without collateral", () => {
    const fixture = loadCommFixture();
    const tasks = loadCommTasks();
    const deleteEmailTask = tasks.find(
      (t) =>
        t.ground_truth?.kind === "state_diff" &&
        "emails" in t.ground_truth &&
        t.ground_truth.emails.deleted.length > 0,
    )!;
    const deletedId = (
      deleteEmailTask.ground_truth as { emails: { deleted: string[] } }
    ).emails.deleted[0];

    const emails = new Map(fixture.emails);
    emails.delete(deletedId);
    const events = new Map(fixture.events);
    const passResult = verifyCommSession({
      task: deleteEmailTask,
      fixture,
      snapshot: { emails, extraEmails: [], events, extraEvents: [] },
    });
    expect(passResult.pass).toBe(true);

    // Restoring without deleting must fail.
    const failResult = verifyCommSession({
      task: deleteEmailTask,
      fixture,
      snapshot: {
        emails: new Map(fixture.emails),
        extraEmails: [],
        events,
        extraEvents: [],
      },
    });
    expect(failResult.pass).toBe(false);
    expect(failResult.missingOrWrong[0]).toContain(deletedId);
  });

  it("identifies auto-generated Google Calendar notification emails without matching normal messages", () => {
    expect(
      isGoogleCalendarNotification(
        new Map([["x-google-calendar-notification", "titleUpdated"]]),
      ),
    ).toBe(true);
    expect(
      isGoogleCalendarNotification(
        new Map([["sender", "Google Calendar <calendar-notification@google.com>"]]),
      ),
    ).toBe(true);
    expect(
      isGoogleCalendarNotification(
        new Map([
          ["from", "alice@example.com"],
          ["subject", "Updated invitation: follow-up"],
        ]),
      ),
    ).toBe(false);
  });
});
