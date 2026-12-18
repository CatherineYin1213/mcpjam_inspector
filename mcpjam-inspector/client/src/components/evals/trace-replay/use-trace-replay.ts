import { useCallback, useRef, useState } from "react";
import { animate, type AnimationPlaybackControls } from "framer-motion";
import {
  DEFAULT_REPLAY_SPEED,
  nextReplayStop,
  previousReplayStop,
  type ReplaySpeed,
} from "./replay-model";

export type TraceReplay = {
  /** Off means the timeline shows the whole run, as it did before replay. */
  active: boolean;
  playing: boolean;
  speed: ReplaySpeed;
  /** Milliseconds from the run's start; the run's end while replay is off. */
  playheadMs: number;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  /** Moves the playhead and stops playback. */
  seek: (ms: number) => void;
  next: () => void;
  previous: () => void;
  setSpeed: (speed: ReplaySpeed) => void;
  /** Stops and leaves replay: the whole run shows again. */
  exit: () => void;
  /** Ref for the controls' element: playback stops when it unmounts. */
  stopOnUnmount: (element: HTMLElement | null) => () => void;
};

/** Playback state for a run `durationMs` long that pauses at `stops` when stepped. */
export function useTraceReplay(durationMs: number, stops: number[]): TraceReplay {
  const [active, setActive] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeedState] = useState<ReplaySpeed>(DEFAULT_REPLAY_SPEED);
  const [position, setPosition] = useState(0);
  const positionRef = useRef(0);
  const playback = useRef<AnimationPlaybackControls | null>(null);

  const moveTo = (ms: number) => {
    const clamped = Math.min(Math.max(ms, 0), durationMs);
    positionRef.current = clamped;
    setPosition(clamped);
  };

  const stopPlayback = () => {
    playback.current?.stop();
    playback.current = null;
    setPlaying(false);
  };

  // Playback animates the playhead in real time, scaled by speed.
  const startPlayback = (from: number, rate: ReplaySpeed) => {
    playback.current?.stop();
    setPlaying(true);
    playback.current = animate(from, durationMs, {
      duration: (durationMs - from) / 1000 / rate,
      ease: "linear",
      onUpdate: moveTo,
      onComplete: () => {
        playback.current = null;
        setPlaying(false);
      },
    });
  };

  const play = () => {
    const from = !active || positionRef.current >= durationMs ? 0 : positionRef.current;
    moveTo(from);
    setActive(true);
    startPlayback(from, speed);
  };

  const seek = (ms: number) => {
    stopPlayback();
    setActive(true);
    moveTo(ms);
  };

  // Off, the next event is the first one and the previous event the last one.
  const step = (pick: (stops: number[], playheadMs: number) => number, fromWhenOff: number) =>
    seek(pick(stops, active ? positionRef.current : fromWhenOff));

  const stopOnUnmount = useCallback(() => () => playback.current?.stop(), []);

  return {
    active,
    playing,
    speed,
    playheadMs: active ? Math.min(position, durationMs) : durationMs,
    play,
    pause: stopPlayback,
    togglePlay: playing ? stopPlayback : play,
    seek,
    next: () => step(nextReplayStop, 0),
    previous: () => step(previousReplayStop, durationMs),
    setSpeed: (next) => {
      setSpeedState(next);
      if (playback.current) startPlayback(positionRef.current, next);
    },
    exit: () => {
      stopPlayback();
      setActive(false);
    },
    stopOnUnmount,
  };
}
