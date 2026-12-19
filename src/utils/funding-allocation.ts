/**
 * Parsing and share maths for the contract's `FundingAllocationSummary` (#1497).
 * Everything is O(n) in the number of funders (the contract caps it at 50).
 */

export interface FundingAllocation {
  /** `invoice.amount` = funded + still to fund. */
  invoiceAmount: bigint;
  totalFunded: bigint;
  remainingToFund: bigint;
  /** One entry per address, in the order each first funded. */
  contributions: { funder: string; amount: bigint }[];
  /** True when the contract returned only the first funders. */
  truncated: boolean;
}

export interface AllocationRow {
  kind: 'funder' | 'other' | 'unfunded';
  funder?: string;
  amount: bigint;
  /** Share of the invoice amount in basis points (10 000 = 100%). */
  shareBps: number;
}

/**
 * Validates the `scValToNative` form of the summary. Throws rather than letting
 * the UI show figures that do not reconcile with the invoice totals.
 */
export function parseFundingAllocation(native: unknown): FundingAllocation {
  const raw = (native ?? {}) as Record<string, unknown>;
  const { total_funded: totalFunded, remaining_to_fund: remainingToFund } = raw;
  if (
    typeof totalFunded !== 'bigint' ||
    typeof remainingToFund !== 'bigint' ||
    !Array.isArray(raw.contributions)
  ) {
    throw new Error('Malformed funding allocation');
  }

  // A position transfer can leave one address listed twice, so merge by address.
  const amounts = new Map<string, bigint>();
  let listed = 0n;
  for (const [funder, amount] of raw.contributions as [unknown, unknown][]) {
    if (typeof funder !== 'string' || typeof amount !== 'bigint') {
      throw new Error('Malformed funding contribution');
    }
    amounts.set(funder, (amounts.get(funder) ?? 0n) + amount);
    listed += amount;
  }

  const truncated = raw.truncated === true;
  if (truncated ? listed > totalFunded : listed !== totalFunded) {
    throw new Error('Funding contributions do not reconcile with the funded total');
  }

  return {
    invoiceAmount: totalFunded + remainingToFund,
    totalFunded,
    remainingToFund,
    contributions: Array.from(amounts, ([funder, amount]) => ({ funder, amount })),
    truncated,
  };
}

/** Rows that add up to the invoice amount, including any unlisted or unfunded part. */
export function buildAllocationRows(allocation: FundingAllocation): AllocationRow[] {
  const { invoiceAmount, totalFunded, remainingToFund, contributions } = allocation;
  const row = (kind: AllocationRow['kind'], amount: bigint, funder?: string): AllocationRow => ({
    kind,
    funder,
    amount,
    // Integer round-half-up of amount / invoiceAmount in basis points.
    shareBps:
      invoiceAmount > 0n ? Number((amount * 20_000n + invoiceAmount) / (invoiceAmount * 2n)) : 0,
  });

  const rows = contributions.map(({ funder, amount }) => row('funder', amount, funder));
  const unlisted = contributions.reduce((rest, { amount }) => rest - amount, totalFunded);
  if (unlisted > 0n) rows.push(row('other', unlisted));
  if (remainingToFund > 0n) rows.push(row('unfunded', remainingToFund));
  return rows;
}
