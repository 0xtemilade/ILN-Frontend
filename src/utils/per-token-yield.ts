import { Invoice } from './soroban';
import { calculateYield } from './format';
import type { ApprovedToken } from '@/hooks/useApprovedTokens';

/** USD price per whole token, keyed by symbol; null when no live price is known. */
export type TokenPrices = Readonly<Record<string, number | null>>;

const SPARKLINE_DAYS = 7;
const DAY_MS = 86_400_000;

export interface TokenYieldMetrics {
  token: ApprovedToken;
  totalFunded: bigint;
  totalYieldEarned: bigint;
  pendingYield: bigint; // Funded but not yet paid
  yieldPercentage: number; // Percentage of funded amount
  invoiceCount: number;
  paidCount: number;
  /** Cumulative yield per UTC day for the last 7 days; null when history is insufficient. */
  sparklineData?: number[] | null;
}

export interface TokenWeeklyYield {
  token: ApprovedToken;
  week: string; // e.g. "Apr 21-27"
  yield: bigint; // Total yield for the week
}

/**
 * Group invoices by token and calculate yield metrics for each
 */
export function calculatePerTokenMetrics(
  invoices: Invoice[],
  tokenMap: Map<string, ApprovedToken>,
  defaultToken: ApprovedToken | null,
  /** Settlement time (epoch ms) by invoice id, from indexed `paid` events. */
  settledAt: ReadonlyMap<string, number> = new Map(),
  nowMs: number = Date.now()
): TokenYieldMetrics[] {
  const groupedByToken = new Map<string, Invoice[]>();

  // Group invoices by token
  invoices.forEach((inv) => {
    const tokenId = inv.token ?? defaultToken?.contractId ?? '';
    if (!groupedByToken.has(tokenId)) {
      groupedByToken.set(tokenId, []);
    }
    groupedByToken.get(tokenId)!.push(inv);
  });

  // Calculate metrics for each token
  const metrics: TokenYieldMetrics[] = [];

  groupedByToken.forEach((tokenInvoices, tokenId) => {
    const token = tokenMap.get(tokenId);
    if (!token) return; // Skip unknown tokens

    let totalFunded = 0n;
    let totalYieldEarned = 0n;
    let pendingYield = 0n;
    let paidCount = 0;

    tokenInvoices.forEach((inv) => {
      if (inv.status === 'Funded' || inv.status === 'Paid') {
        totalFunded += inv.amount;
        const yield_ = calculateYield(inv.amount, inv.discount_rate);

        if (inv.status === 'Paid') {
          totalYieldEarned += yield_;
          paidCount++;
        } else if (inv.status === 'Funded') {
          pendingYield += yield_;
        }
      }
    });

    const yieldPercentage =
      totalFunded > 0n ? (Number(totalYieldEarned) / Number(totalFunded)) * 100 : 0;

    const sparklineData = buildSparkline(tokenInvoices, settledAt, nowMs);

    metrics.push({
      token,
      totalFunded,
      totalYieldEarned,
      pendingYield,
      yieldPercentage,
      invoiceCount: tokenInvoices.length,
      paidCount,
      sparklineData,
    });
  });

  // Sort by total yield earned (descending)
  return metrics.sort((a, b) => Number(b.totalYieldEarned) - Number(a.totalYieldEarned));
}

/**
 * Calculate weekly yield breakdown per token (last 12 weeks)
 */
export function calculateWeeklyYieldPerToken(
  invoices: Invoice[],
  tokenMap: Map<string, ApprovedToken>,
  defaultToken: ApprovedToken | null
): TokenWeeklyYield[] {
  const weeklyData = new Map<string, Map<number, bigint>>(); // token -> (weekStart -> yield)

  // Initialize token entries
  tokenMap.forEach((token) => {
    weeklyData.set(token.contractId, new Map());
  });
  if (defaultToken && !weeklyData.has(defaultToken.contractId)) {
    weeklyData.set(defaultToken.contractId, new Map());
  }

  // Group paid invoices by week
  invoices
    .filter((inv) => inv.status === 'Paid' && inv.funded_at)
    .forEach((inv) => {
      const tokenId = inv.token ?? defaultToken?.contractId ?? '';
      const weekMap = weeklyData.get(tokenId);
      if (!weekMap) return;

      const fundedDate = new Date(Number(inv.funded_at) * 1000);
      const weekStart = new Date(fundedDate);
      weekStart.setDate(fundedDate.getDate() - fundedDate.getDay());
      const weekKey = weekStart.getTime();

      const yield_ = calculateYield(inv.amount, inv.discount_rate);
      weekMap.set(weekKey, (weekMap.get(weekKey) ?? 0n) + yield_);
    });

  // Flatten and format
  const result: TokenWeeklyYield[] = [];
  weeklyData.forEach((weekMap, tokenId) => {
    const token = tokenMap.get(tokenId);
    if (!token) return;

    weekMap.forEach((yield_, weekKey) => {
      const weekStart = new Date(weekKey);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);
      const week = `${weekStart.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      })}-${weekEnd.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;

      result.push({
        token,
        week,
        yield: yield_,
      });
    });
  });

  return result.sort((a, b) => {
    // Sort by token first, then by week
    if (a.token.symbol !== b.token.symbol) {
      return a.token.symbol.localeCompare(b.token.symbol);
    }
    return b.week.localeCompare(a.week);
  });
}

/**
 * Convert an amount in smallest units to USD (same number of decimals).
 * @param rate - Live USD price per whole token
 */
export function convertToUSD(amount: bigint, token: ApprovedToken, rate: number): bigint {
  // Convert amount from smallest unit to token amount
  const divisor = 10n ** BigInt(token.decimals);
  const tokenAmount = Number(amount) / Number(divisor);

  // Apply exchange rate and convert back to smallest unit
  const usdAmount = tokenAmount * rate;
  return BigInt(Math.round(usdAmount * Number(divisor)));
}

/**
 * Cumulative yield per UTC day from indexed settlement events. O(invoices) time,
 * O(1) extra space. Returns null unless every paid invoice has a known
 * settlement time and at least two fall inside the window.
 */
function buildSparkline(
  invoices: Invoice[],
  settledAt: ReadonlyMap<string, number>,
  nowMs: number
): number[] | null {
  const firstDay = Math.floor(nowMs / DAY_MS) - (SPARKLINE_DAYS - 1);
  const daily = new Array<number>(SPARKLINE_DAYS).fill(0);
  let events = 0;

  for (const inv of invoices) {
    if (inv.status !== 'Paid') continue;
    const timestamp = settledAt.get(inv.id.toString());
    if (timestamp === undefined) return null; // A partial series would mislead.

    const day = Math.floor(timestamp / DAY_MS) - firstDay;
    if (day < 0 || day >= SPARKLINE_DAYS) continue;
    daily[day] += Number(calculateYield(inv.amount, inv.discount_rate));
    events++;
  }

  if (events < 2) return null;
  for (let i = 1; i < SPARKLINE_DAYS; i++) daily[i] += daily[i - 1];
  return daily;
}

/** True when every token in the metrics has a live price. */
export function hasAllPrices(metrics: TokenYieldMetrics[], prices: TokenPrices): boolean {
  return metrics.every((m) => prices[m.token.symbol] != null);
}

function sumInUSD(
  metrics: TokenYieldMetrics[],
  prices: TokenPrices,
  field: 'totalYieldEarned' | 'totalFunded'
): bigint | null {
  if (!hasAllPrices(metrics, prices)) return null;
  return metrics.reduce(
    (sum, m) => sum + convertToUSD(m[field], m.token, prices[m.token.symbol]!),
    0n
  );
}

/**
 * Get total yield across all tokens in USD, or null if a price is missing
 */
export function getTotalYieldInUSD(
  metrics: TokenYieldMetrics[],
  useUSD: boolean,
  prices: TokenPrices = {}
): bigint | null {
  if (!useUSD) {
    // Return total in native units (approximate as USDC)
    return metrics.reduce((sum, m) => sum + m.totalYieldEarned, 0n);
  }
  return sumInUSD(metrics, prices, 'totalYieldEarned');
}

/**
 * Get total funded across all tokens in USD, or null if a price is missing
 */
export function getTotalFundedInUSD(
  metrics: TokenYieldMetrics[],
  useUSD: boolean,
  prices: TokenPrices = {}
): bigint | null {
  if (!useUSD) {
    // Return total in native units (approximate as USDC)
    return metrics.reduce((sum, m) => sum + m.totalFunded, 0n);
  }
  return sumInUSD(metrics, prices, 'totalFunded');
}

export interface TokenAllocationSlice {
  token: ApprovedToken;
  name: string;
  totalFunded: bigint;
  usdEquivalent: bigint;
  usdAmount: number;
  percentage: number;
}

/** USD-weighted allocation, or null if any token has no live price. */
export function calculateTokenAllocations(
  metrics: TokenYieldMetrics[],
  prices: TokenPrices
): TokenAllocationSlice[] | null {
  if (!hasAllPrices(metrics, prices)) return null;

  const slices = metrics.map((metric) => {
    const usdEquivalent = convertToUSD(
      metric.totalFunded,
      metric.token,
      prices[metric.token.symbol]!
    );
    return {
      token: metric.token,
      name: metric.token.symbol,
      totalFunded: metric.totalFunded,
      usdEquivalent,
      usdAmount: Number(usdEquivalent) / 10 ** metric.token.decimals,
    };
  });
  const totalUsd = slices.reduce((sum, slice) => sum + slice.usdAmount, 0);

  return slices
    .map((slice) => ({
      ...slice,
      percentage: totalUsd > 0 ? (slice.usdAmount / totalUsd) * 100 : 0,
    }))
    .sort((a, b) => b.usdAmount - a.usdAmount);
}
