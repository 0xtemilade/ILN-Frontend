import { describe, expect, it } from 'vitest';
import { buildAllocationRows, parseFundingAllocation } from '../funding-allocation';

const summary = (contributions: [string, bigint][], overrides: Record<string, unknown> = {}) => {
  const funded = contributions.reduce((sum, [, amount]) => sum + amount, 0n);
  return {
    invoice_id: 1n,
    total_funded: funded,
    remaining_to_fund: 0n,
    contributions,
    lead_lp: contributions[0]?.[0] ?? null,
    truncated: false,
    ...overrides,
  };
};

const rows = (native: unknown) => buildAllocationRows(parseFundingAllocation(native));

describe('funding allocation', () => {
  it('gives a single LP the whole invoice', () => {
    expect(rows(summary([['GA', 100n]]))).toMatchObject([{ funder: 'GA', shareBps: 10_000 }]);
  });

  it('splits multi-LP shares to 100% within rounding', () => {
    const result = rows(
      summary([
        ['GA', 1n],
        ['GB', 1n],
        ['GC', 1n],
      ])
    );
    expect(result.map((r) => r.shareBps)).toEqual([3333, 3333, 3333]);
  });

  it('shows the unfunded remainder so rows reconcile with the invoice amount', () => {
    expect(rows(summary([['GA', 25n]], { remaining_to_fund: 75n }))).toMatchObject([
      { kind: 'funder', amount: 25n, shareBps: 2500 },
      { kind: 'unfunded', amount: 75n, shareBps: 7500 },
    ]);
  });

  it('merges an address listed twice after a position transfer', () => {
    expect(
      rows(
        summary([
          ['GA', 40n],
          ['GA', 60n],
        ])
      )
    ).toMatchObject([{ funder: 'GA', amount: 100n }]);
  });

  it('groups funders beyond the contract cap', () => {
    const native = summary([['GA', 60n]], { total_funded: 100n, truncated: true });
    expect(rows(native)).toMatchObject([{ funder: 'GA' }, { kind: 'other', amount: 40n }]);
  });

  it('rejects malformed or unreconciled data', () => {
    expect(() => parseFundingAllocation(null)).toThrow('Malformed');
    expect(() => parseFundingAllocation(summary([['GA', 1n]], { total_funded: 2n }))).toThrow(
      'reconcile'
    );
  });
});
