export function normalizeEmailCodeTimeoutSeconds(raw?: number): number {
  const val = typeof raw === 'number' && Number.isFinite(raw) ? Math.trunc(raw) : 0;
  return val > 0 ? val : 120;
}
