import { describe, expect, it } from 'vitest';
import { detectMockBacking, expectNotMockBacked } from '@/test-utils/mock-detection';
import {
  calculatePerTokenMetrics,
  calculateWeeklyYieldPerToken,
  convertToUSD,
  getTotalYieldInUSD,
  getTotalFundedInUSD,
  calculateTokenAllocations,
  type TokenYieldMetrics,
} from '../per-token-yield';
import type { Invoice } from '../soroban';
import type { ApprovedToken } from '@/hooks/useApprovedTokens';

const USDC: ApprovedToken = {
  contractId: 'USDC_ID',
  symbol: 'USDC',
  decimals: 6,
  name: 'USD Coin',
  iconLabel: 'U',
  isAllowed: true,
} as ApprovedToken;

const EURC: ApprovedToken = {
  contractId: 'EURC_ID',
  symbol: 'EURC',
  decimals: 6,
  name: 'Euro Coin',
  iconLabel: 'E',
  isAllowed: true,
} as ApprovedToken;

const PRICES = { USDC: 1, EURC: 1.08 };

const tokenMap = new Map([
  ['USDC_ID', USDC],
  ['EURC_ID', EURC],
]);

function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 1n,
    freelancer: 'GF',
    payer: 'GP',
    amount: 1_000_000n,
    discount_rate: 500,
    status: 'Funded',
    due_date: 0n,
    token: 'USDC_ID',
    ...overrides,
  } as Invoice;
}

describe('calculatePerTokenMetrics', () => {
  it('returns an empty array with no invoices', () => {
    expect(calculatePerTokenMetrics([], tokenMap, USDC)).toEqual([]);
  });

  it('skips invoices for unknown tokens', () => {
    const result = calculatePerTokenMetrics([invoice({ token: 'UNKNOWN_ID' })], tokenMap, USDC);
    expect(result).toEqual([]);
  });

  it('falls back to the default token when an invoice has no token', () => {
    const result = calculatePerTokenMetrics([invoice({ token: undefined })], tokenMap, USDC);
    expect(result[0].token.symbol).toBe('USDC');
  });

  it('separates paid yield from pending yield and computes yield percentage', () => {
    const result = calculatePerTokenMetrics(
      [
        invoice({ id: 1n, status: 'Paid', amount: 1_000_000n, discount_rate: 1000 }),
        invoice({ id: 2n, status: 'Funded', amount: 1_000_000n, discount_rate: 500 }),
        invoice({ id: 3n, status: 'Submitted' }), // ignored
      ],
      tokenMap,
      USDC
    );
    const usdcMetrics = result.find((m) => m.token.symbol === 'USDC')!;
    expect(usdcMetrics.invoiceCount).toBe(3);
    expect(usdcMetrics.paidCount).toBe(1);
    expect(usdcMetrics.totalFunded).toBe(2_000_000n);
    expect(usdcMetrics.totalYieldEarned).toBeGreaterThan(0n);
    expect(usdcMetrics.pendingYield).toBeGreaterThan(0n);
    expect(usdcMetrics.sparklineData).toBeNull(); // no indexed history
  });

  it('sorts tokens by total yield earned descending', () => {
    const result = calculatePerTokenMetrics(
      [
        invoice({ id: 1n, token: 'USDC_ID', status: 'Paid', amount: 100_000n, discount_rate: 100 }),
        invoice({
          id: 2n,
          token: 'EURC_ID',
          status: 'Paid',
          amount: 10_000_000n,
          discount_rate: 1000,
        }),
      ],
      tokenMap,
      USDC
    );
    expect(result[0].token.symbol).toBe('EURC');
  });
});

describe('sparkline data', () => {
  const now = Date.UTC(2027, 2, 15, 12);
  const day = 86_400_000;
  const paid = [
    invoice({ id: 1n, status: 'Paid', amount: 1_000_000n, discount_rate: 1000 }),
    invoice({ id: 2n, status: 'Paid', amount: 1_000_000n, discount_rate: 500 }),
  ];
  const sparkline = (settledAt: Map<string, number>) =>
    calculatePerTokenMetrics(paid, tokenMap, USDC, settledAt, now)[0].sparklineData;

  it('accumulates indexed yield by UTC day', () => {
    const times = new Map([
      ['1', now - 2 * day],
      ['2', now],
    ]);
    expect(sparkline(times)).toEqual([0, 0, 0, 0, 100_000, 100_000, 150_000]);
  });

  it('is null when a paid invoice has no indexed event', () => {
    expect(sparkline(new Map([['1', now]]))).toBeNull();
  });

  it('is null with fewer than two events in the window', () => {
    const times = new Map([
      ['1', now - 30 * day],
      ['2', now],
    ]);
    expect(sparkline(times)).toBeNull();
  });

  it('is not mock-backed', async () => {
    const times = new Map([
      ['1', now - day],
      ['2', now],
    ]);
    const report = await detectMockBacking({ run: () => sparkline(times) });
    expectNotMockBacked('calculatePerTokenMetrics', report);
    expect(report.mathRandomCalls).toBe(0);
  });
});

describe('calculateWeeklyYieldPerToken', () => {
  it('only includes Paid invoices with a funded_at timestamp', () => {
    const result = calculateWeeklyYieldPerToken(
      [invoice({ status: 'Funded', funded_at: 1700000000n })],
      tokenMap,
      USDC
    );
    expect(result).toEqual([]);
  });

  it('buckets paid invoices into weeks and sorts by token then week', () => {
    const result = calculateWeeklyYieldPerToken(
      [
        invoice({ id: 1n, token: 'USDC_ID', status: 'Paid', funded_at: 1700000000n }),
        invoice({ id: 2n, token: 'EURC_ID', status: 'Paid', funded_at: 1700000000n }),
      ],
      tokenMap,
      USDC
    );
    expect(result).toHaveLength(2);
    expect(result[0].token.symbol).toBe('EURC');
  });
});

describe('convertToUSD', () => {
  it('applies the supplied live rate', () => {
    expect(convertToUSD(1_000_000n, USDC, 2)).toBe(2_000_000n);
  });
});

describe('getTotalYieldInUSD / getTotalFundedInUSD', () => {
  const metrics: TokenYieldMetrics[] = [
    {
      token: USDC,
      totalFunded: 1_000_000n,
      totalYieldEarned: 100_000n,
      pendingYield: 0n,
      yieldPercentage: 10,
      invoiceCount: 1,
      paidCount: 1,
    },
    {
      token: EURC,
      totalFunded: 1_000_000n,
      totalYieldEarned: 100_000n,
      pendingYield: 0n,
      yieldPercentage: 10,
      invoiceCount: 1,
      paidCount: 1,
    },
  ];

  it('sums native amounts when useUSD is false', () => {
    expect(getTotalYieldInUSD(metrics, false)).toBe(200_000n);
    expect(getTotalFundedInUSD(metrics, false)).toBe(2_000_000n);
  });

  it('converts each token to USD before summing when useUSD is true', () => {
    const totalYieldUsd = getTotalYieldInUSD(metrics, true, PRICES);
    const expected = convertToUSD(100_000n, USDC, 1) + convertToUSD(100_000n, EURC, 1.08);
    expect(totalYieldUsd).toBe(expected);
  });
});

describe('calculateTokenAllocations', () => {
  it('returns null when a price is missing', () => {
    const metrics = calculatePerTokenMetrics([invoice()], tokenMap, USDC);
    expect(calculateTokenAllocations(metrics, { USDC: null })).toBeNull();
    expect(getTotalFundedInUSD(metrics, true)).toBeNull();
  });

  it('computes USD-weighted percentages summing to ~100', () => {
    const metrics: TokenYieldMetrics[] = [
      {
        token: USDC,
        totalFunded: 1_000_000n,
        totalYieldEarned: 0n,
        pendingYield: 0n,
        yieldPercentage: 0,
        invoiceCount: 1,
        paidCount: 0,
      },
      {
        token: EURC,
        totalFunded: 1_000_000n,
        totalYieldEarned: 0n,
        pendingYield: 0n,
        yieldPercentage: 0,
        invoiceCount: 1,
        paidCount: 0,
      },
    ];
    const allocations = calculateTokenAllocations(metrics, PRICES)!;
    const totalPct = allocations.reduce((sum, a) => sum + a.percentage, 0);
    expect(totalPct).toBeCloseTo(100, 5);
  });

  it('returns zero percentages when there is no funded volume', () => {
    const allocations = calculateTokenAllocations(
      [
        {
          token: USDC,
          totalFunded: 0n,
          totalYieldEarned: 0n,
          pendingYield: 0n,
          yieldPercentage: 0,
          invoiceCount: 0,
          paidCount: 0,
        },
      ],
      PRICES
    )!;
    expect(allocations[0].percentage).toBe(0);
  });
});
