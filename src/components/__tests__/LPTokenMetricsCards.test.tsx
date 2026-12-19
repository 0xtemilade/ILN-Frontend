import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import LPTokenMetricsCards from '@/components/LPTokenMetricsCards';
import type { ApprovedToken } from '@/hooks/useApprovedTokens';

const metric = {
  token: { contractId: 'XLM_ID', symbol: 'XLM', decimals: 7, iconLabel: 'X' } as ApprovedToken,
  totalFunded: 10_000_000n,
  totalYieldEarned: 0n,
  pendingYield: 0n,
  yieldPercentage: 0,
  invoiceCount: 1,
  paidCount: 0,
  sparklineData: null,
};

const renderCards = (price: number | null) =>
  render(
    <LPTokenMetricsCards
      metrics={[metric]}
      prices={{ XLM: price }}
      pricesUpdatedAt={null}
      showUSDEquivalent={false}
      onToggleUSD={vi.fn()}
    />
  );

describe('LPTokenMetricsCards', () => {
  it('disables the USD toggle with a reason when a price is missing', () => {
    renderCards(null);
    expect(screen.getByRole('button')).toBeDisabled();
    expect(screen.getByText(/no live price/)).toBeInTheDocument();
  });

  it('enables the toggle and names the price source', () => {
    renderCards(0.4);
    expect(screen.getByRole('button')).toBeEnabled();
    expect(screen.getByText(/CoinGecko/)).toBeInTheDocument();
  });

  it('shows an empty state instead of a sparkline without history', () => {
    renderCards(null);
    expect(screen.getByText('Not enough history')).toBeInTheDocument();
  });
});
