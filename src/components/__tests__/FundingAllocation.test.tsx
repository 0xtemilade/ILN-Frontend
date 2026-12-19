import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FundingAllocation from '../FundingAllocation';
import { getFundingAllocation } from '@/utils/soroban';
import { resolveVerifiedFederationName } from '@/utils/federation';
import { parseFundingAllocation } from '@/utils/funding-allocation';

vi.mock('@/utils/soroban', () => ({ getFundingAllocation: vi.fn() }));
vi.mock('@/utils/federation', () => ({ resolveVerifiedFederationName: vi.fn() }));

const LP_A = `GA${'A'.repeat(54)}`;
const LP_B = `GB${'B'.repeat(54)}`;

const renderSection = () =>
  render(
    <FundingAllocation
      invoiceId={1n}
      walletAddress={LP_B}
      token={{ symbol: 'USDC', decimals: 6 }}
    />
  );

describe('FundingAllocation', () => {
  beforeEach(() => {
    vi.mocked(resolveVerifiedFederationName).mockImplementation(async (address) =>
      address === LP_A ? 'alice*example.com' : null
    );
  });

  it('lists each funder and highlights the connected LP', async () => {
    vi.mocked(getFundingAllocation).mockResolvedValue(
      parseFundingAllocation({
        total_funded: 100_000_000n,
        remaining_to_fund: 0n,
        contributions: [
          [LP_A, 75_000_000n],
          [LP_B, 25_000_000n],
        ],
        truncated: false,
      })
    );
    renderSection();

    expect(await screen.findByText('alice*example.com')).toBeInTheDocument();
    const own = screen.getByText('(You)').closest('tr')!;
    expect(own).toHaveAttribute('data-own');
    expect(within(own).getByText('25.00%')).toBeInTheDocument();
    expect(screen.getByText('75.00%')).toBeInTheDocument();
  });

  it('shows an unavailable state when the read fails', async () => {
    vi.mocked(getFundingAllocation).mockRejectedValue(new Error('rpc down'));
    renderSection();

    expect(
      await screen.findByText('Funding allocation is unavailable right now.')
    ).toBeInTheDocument();
  });
});
