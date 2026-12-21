// The single home of the recap year window. Nothing else hard-codes these dates.
export const RECAP_YEAR = 2026;
export const YEAR_START_MS = Date.UTC(2026, 0, 1);
export const YEAR_END_MS = Date.UTC(2027, 0, 1);
// The first recap run at or after this instant freezes the numbers.
export const FINALIZE_AT_MS = Date.UTC(2027, 0, 3);
// Launch instant of the recap (21 Dec, 18:00 Berlin): no recap_ready notification is written before it.
export const RECAP_NOTIFY_FROM_MS = Date.UTC(2026, 11, 21, 17);
// The home page card points to the recap overview until this instant.
export const RECAP_HOME_UNTIL_MS = Date.UTC(2027, 0, 18);

/** The home card shows from the launch instant (the notification start) until RECAP_HOME_UNTIL_MS. */
export function recapHomeCardVisible(now: number): boolean {
  return now >= RECAP_NOTIFY_FROM_MS && now < RECAP_HOME_UNTIL_MS;
}
