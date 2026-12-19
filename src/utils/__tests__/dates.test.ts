import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatDueDate, getMinimumDueDate, toUnixTimestamp } from '../dates';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(['UTC', 'Pacific/Auckland', 'America/Los_Angeles'])('due dates in %s', (zone) => {
  const inZone = <T>(run: () => T) => {
    vi.stubEnv('TZ', zone);
    return run();
  };
  const endOfDay = Date.UTC(2027, 2, 15, 23, 59, 59) / 1000;

  it('converts to 23:59:59 UTC', () => {
    expect(inZone(() => toUnixTimestamp('2027-03-15'))).toBe(endOfDay);
  });

  it('displays the UTC calendar date with a label', () => {
    expect(inZone(() => formatDueDate(BigInt(endOfDay)))).toBe('3/15/2027 UTC');
  });

  it('takes the minimum date from the UTC calendar', () => {
    const now = new Date('2027-03-14T23:30:00Z');
    expect(inZone(() => getMinimumDueDate(now))).toBe('2027-03-15');
  });
});

describe('toUnixTimestamp', () => {
  it.each(['', '2027-02-30', '2027-13-01', '15/03/2027'])('rejects %j', (value) => {
    expect(toUnixTimestamp(value)).toBeNull();
  });
});
