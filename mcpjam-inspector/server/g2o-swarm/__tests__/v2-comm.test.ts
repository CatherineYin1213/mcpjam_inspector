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

describe("WorkBench Communication suite (Google Calendar)", () => {
  it("loads 9 tasks in main split", () => {
    const suite = getSuite("workbench-comm");
    expect(suite.info.split).toBe("main");
    expect(suite.tasks()).toHaveLength(9);
  });

  it("verifies changed calendar events without collateral", () => {
    const fixture = loadCommFixture();
    const tasks = loadCommTasks();
    const updateEventTask = tasks.find((t) => t.goal_id === "wb-cal-011")!;
    const events = new Map(fixture.events);
    const baseEvent = events.get("00000020")!;
    events.set("00000020", { ...baseEvent, event_name: "casual catch-up" });

    const passResult = verifyCommSession({
      task: updateEventTask,
      fixture,
      snapshot: {
        emails: new Map(fixture.emails),
        extraEmails: [],
        events,
        extraEvents: [],
      },
    });
    expect(passResult.pass).toBe(true);

    // Leaving the event unchanged must fail.
    const failResult = verifyCommSession({
      task: updateEventTask,
      fixture,
      snapshot: {
        emails: new Map(fixture.emails),
        extraEmails: [],
        events: new Map(fixture.events),
        extraEvents: [],
      },
    });
    expect(failResult.pass).toBe(false);
    expect(failResult.missingOrWrong[0]).toContain("00000020");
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
