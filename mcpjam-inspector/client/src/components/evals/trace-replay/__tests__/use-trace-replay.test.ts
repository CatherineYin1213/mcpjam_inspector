import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTraceReplay } from "../use-trace-replay";

type AnimateOptions = {
  duration: number;
  ease: string;
  onUpdate: (value: number) => void;
  onComplete: () => void;
};

const animations: { from: number; to: number; options: AnimateOptions; stop: ReturnType<typeof vi.fn> }[] = [];

vi.mock("framer-motion", () => ({
  animate: (from: number, to: number, options: AnimateOptions) => {
    const stop = vi.fn();
    animations.push({ from, to, options, stop });
    return { stop };
  },
}));

function lastAnimation() {
  const animation = animations[animations.length - 1];
  expect(animation).toBeDefined();
  return animation!;
}

const STOPS = [0, 40, 1820, 2600, 4550];

function setup(durationMs = 4550) {
  return renderHook(({ duration }) => useTraceReplay(duration, STOPS), {
    initialProps: { duration: durationMs },
  });
}

beforeEach(() => {
  animations.length = 0;
});

describe("useTraceReplay", () => {
  it("starts off, with the playhead at the end so the whole run shows", () => {
    const { result } = setup();
    expect(result.current.active).toBe(false);
    expect(result.current.playing).toBe(false);
    expect(result.current.playheadMs).toBe(4550);
  });

  it("plays at 2x by default", () => {
    const { result } = setup();
    expect(result.current.speed).toBe(2);
    act(() => result.current.play());
    const { from, to, options } = lastAnimation();
    expect([from, to, options.ease]).toEqual([0, 4550, "linear"]);
    expect(options.duration).toBeCloseTo(4.55 / 2);
  });

  it("plays from the start to the end in real time at 1x", () => {
    const { result } = setup();
    act(() => result.current.setSpeed(1));
    act(() => result.current.play());
    expect(result.current.active).toBe(true);
    expect(result.current.playing).toBe(true);
    expect(result.current.playheadMs).toBe(0);
    const { from, to, options } = lastAnimation();
    expect([from, to, options.duration, options.ease]).toEqual([0, 4550, 4.55, "linear"]);
    act(() => options.onUpdate(1000));
    expect(result.current.playheadMs).toBe(1000);
  });

  it("plays the rest of the run faster when the speed goes up", () => {
    const { result } = setup();
    act(() => result.current.setSpeed(1));
    act(() => result.current.play());
    const first = lastAnimation();
    act(() => first.options.onUpdate(1000));
    act(() => result.current.setSpeed(4));
    expect(first.stop).toHaveBeenCalled();
    const { from, options } = lastAnimation();
    expect(from).toBe(1000);
    expect(options.duration).toBeCloseTo(3.55 / 4);
  });

  it("changes speed without starting playback when paused", () => {
    const { result } = setup();
    act(() => result.current.setSpeed(2));
    expect(animations).toHaveLength(0);
    expect(result.current.speed).toBe(2);
  });

  it("stops at the end and stays in replay", () => {
    const { result } = setup();
    act(() => result.current.play());
    const { options } = lastAnimation();
    act(() => {
      options.onUpdate(4550);
      options.onComplete();
    });
    expect(result.current.playheadMs).toBe(4550);
    expect(result.current.playing).toBe(false);
    expect(result.current.active).toBe(true);
  });

  it("stops playback when paused or when its controls unmount", () => {
    const { result } = setup();
    act(() => result.current.play());
    act(() => result.current.pause());
    expect(lastAnimation().stop).toHaveBeenCalled();
    expect(result.current.playing).toBe(false);

    act(() => result.current.play());
    const cleanup = result.current.stopOnUnmount(document.createElement("div"));
    cleanup();
    expect(lastAnimation().stop).toHaveBeenCalled();
  });

  it("restarts from the start when play is pressed at the end", () => {
    const { result } = setup();
    act(() => result.current.seek(4550));
    act(() => result.current.play());
    expect(result.current.playheadMs).toBe(0);
  });

  it("seeks into replay and keeps the playhead inside the run", () => {
    const { result } = setup();
    act(() => result.current.seek(2000));
    expect(result.current.active).toBe(true);
    expect(result.current.playheadMs).toBe(2000);
    act(() => result.current.seek(-5));
    expect(result.current.playheadMs).toBe(0);
    act(() => result.current.seek(9000));
    expect(result.current.playheadMs).toBe(4550);
  });

  it("steps between events and pauses", () => {
    const { result } = setup();
    act(() => result.current.seek(1000));
    act(() => result.current.play());
    act(() => result.current.next());
    expect(result.current.playheadMs).toBe(1820);
    expect(result.current.playing).toBe(false);
    act(() => result.current.previous());
    expect(result.current.playheadMs).toBe(40);
  });

  it("steps from the start or the end when replay is off", () => {
    const { result } = setup();
    act(() => result.current.next());
    expect(result.current.playheadMs).toBe(40);
    act(() => result.current.exit());
    act(() => result.current.previous());
    expect(result.current.playheadMs).toBe(2600);
  });

  it("leaves replay and shows the whole run again", () => {
    const { result } = setup();
    act(() => result.current.play());
    act(() => lastAnimation().options.onUpdate(500));
    act(() => result.current.exit());
    expect(result.current.active).toBe(false);
    expect(result.current.playing).toBe(false);
    expect(result.current.playheadMs).toBe(4550);
  });
});
