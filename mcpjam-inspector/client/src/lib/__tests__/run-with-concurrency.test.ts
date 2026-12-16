import { describe, expect, it } from "vitest";
import { runWithConcurrency } from "../run-with-concurrency";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("runWithConcurrency", () => {
  it("starts items in order and keeps at most `limit` running", async () => {
    const gates = Array.from({ length: 5 }, deferred);
    const started: number[] = [];
    let running = 0;
    let peak = 0;
    const done = runWithConcurrency([0, 1, 2, 3, 4], 2, async (index) => {
      started.push(index);
      running += 1;
      peak = Math.max(peak, running);
      await gates[index].promise;
      running -= 1;
    });

    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    gates[1].resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(started).toEqual([0, 1, 2]);
    for (const gate of gates) gate.resolve();
    await done;

    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
  });

  it("finishes the other items before throwing a failure", async () => {
    const finished: number[] = [];
    const run = runWithConcurrency([0, 1, 2], 2, async (index) => {
      if (index === 0) throw new Error("first failed");
      finished.push(index);
    });

    await expect(run).rejects.toThrow("first failed");
    expect(finished).toEqual([1, 2]);
  });

  it("throws every failure together when more than one task fails", async () => {
    const run = runWithConcurrency([0, 1], 2, async (index) => {
      throw new Error(`failed ${index}`);
    });

    await expect(run).rejects.toBeInstanceOf(AggregateError);
  });

  it("does nothing for an empty list", async () => {
    await expect(
      runWithConcurrency([], 4, async () => {
        throw new Error("never called");
      }),
    ).resolves.toBeUndefined();
  });
});
