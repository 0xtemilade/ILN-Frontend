/**
 * Due date convention (#1496): a due date picked as `YYYY-MM-DD` means
 * 23:59:59 UTC on that date, in every timezone. See docs/due-date-convention.md.
 */

const DATE_INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Unix seconds for 23:59:59 UTC on the given date, or null if it is not a real date. */
export function toUnixTimestamp(date: string): number | null {
  const match = DATE_INPUT_PATTERN.exec(date);
  if (!match) return null;

  const [year, month, day] = match.slice(1).map(Number);
  const millis = Date.UTC(year, month - 1, day, 23, 59, 59);
  // Date.UTC rolls impossible dates over (31 Feb -> 3 Mar), so compare back.
  return new Date(millis).toISOString().startsWith(date) ? millis / 1000 : null;
}

/** Earliest selectable due date: tomorrow by the UTC calendar. */
export function getMinimumDueDate(now: Date = new Date()): string {
  const tomorrow = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return new Date(tomorrow).toISOString().slice(0, 10);
}

/** The UTC calendar date of a due timestamp, labelled "UTC". */
export function formatDueDate(
  timestamp: bigint | number,
  locale = 'en-US',
  options: Intl.DateTimeFormatOptions = {}
): string {
  const date = new Date(Number(timestamp) * 1000);
  return `${date.toLocaleDateString(locale, { ...options, timeZone: 'UTC' })} UTC`;
}
