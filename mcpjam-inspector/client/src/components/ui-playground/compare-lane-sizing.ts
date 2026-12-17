/** Each lane's share of the row; 1 is an equal share. */
export type LaneShares = Readonly<Record<string, number>>;

/**
 * Splits `available` by share, with no lane under `min`. Lanes held at the
 * minimum take their room from the others, so the widths always add up.
 * Expects `available` to fit every lane at `min`.
 */
export function fitLaneWidths(
  laneIds: readonly string[],
  shares: LaneShares,
  available: number,
  min: number,
): number[] {
  const share = (id: string) => shares[id] ?? 1;
  const held = new Set<string>();
  for (;;) {
    const free = laneIds.filter((id) => !held.has(id));
    const room = available - held.size * min;
    const total = free.reduce((sum, id) => sum + share(id), 0);
    const width = (id: string) => (room * share(id)) / total;
    const tooNarrow = free.filter((id) => width(id) < min);
    if (tooNarrow.length === 0 || tooNarrow.length === free.length) {
      return laneIds.map((id) => (held.has(id) ? min : width(id)));
    }
    for (const id of tooNarrow) held.add(id);
  }
}

/** Moves the edge after lane `index`; only the two lanes beside it change. */
export function moveLaneEdge(
  widths: readonly number[],
  index: number,
  delta: number,
  min: number,
): number[] {
  const left = widths[index];
  const right = widths[index + 1];
  const moved = Math.max(min - left, Math.min(right - min, delta));
  return widths.map((width, at) =>
    at === index ? width + moved : at === index + 1 ? width - moved : width,
  );
}

/** Stores widths as shares, so they survive a resize or a closed lane. */
export function sharesFromWidths(
  laneIds: readonly string[],
  widths: readonly number[],
): LaneShares {
  const mean = widths.reduce((sum, width) => sum + width, 0) / widths.length;
  return Object.fromEntries(
    laneIds.map((id, index) => [id, widths[index] / mean]),
  );
}
