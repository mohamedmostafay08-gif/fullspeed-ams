/** Notification mute (migration 0070). Works before the migration too: a missing column reads as "not muted". */
export function isMutedNow(until: string | null | undefined, now = Date.now()): boolean {
  if (!until) return false;
  if (until === "infinity") return true;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > now;
}
