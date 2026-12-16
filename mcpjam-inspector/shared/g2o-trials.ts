/** G2O runs one session per goal for each complete trial. */
export function normalizeG2OTrials(value: number = 1): number {
  return Number.isFinite(value) ? Math.min(5, Math.max(1, Math.floor(value))) : 1;
}
