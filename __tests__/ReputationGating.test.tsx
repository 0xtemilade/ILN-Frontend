import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import InvoiceMarketplaceCard from '../src/components/InvoiceMarketplaceCard';
import MarketplacePage from '../src/app/marketplace/page';
import { Invoice } from '../src/utils/soroban';

const pageState = vi.hoisted(() => ({
  invoices: [] as unknown[],
  scores: new Map<string, unknown>(),
  scoresLoading: false,
}));

vi.mock('@/context/WalletContext', () => ({
  useWallet: () => ({ address: null, isConnected: true }),
}));
vi.mock('@/hooks/queries/useInvoices', () => ({
  useInvoices: () => ({ data: pageState.invoices, isLoading: false, refetch: vi.fn() }),
}));
vi.mock('@/hooks/usePayerScores', () => ({
  usePayerScores: () => ({
    scores: pageState.scores,
    risks: new Map(),
    loading: pageState.scoresLoading,
  }),
}));
vi.mock('@/hooks/useApprovedTokens', () => ({
  useApprovedTokens: () => ({ tokenMap: new Map(), defaultToken: null }),
}));
vi.mock('@/hooks/useDocumentTitle', () => ({ useDocumentTitle: () => {} }));
vi.mock('@/hooks/useProtocolCaps', () => ({ useProtocolCaps: () => ({ data: undefined }) }));
vi.mock('@/components/Navbar', () => ({ default: () => null }));
vi.mock('@/components/FundConfirmModal', () => ({ default: () => null }));
vi.mock('@/components/ReputationSparkline', () => ({
  default: ({ currentScore }: { currentScore: number }) => <span>Score {currentScore}</span>,
}));

const mockInvoice: Invoice = {
  id: 123n,
  status: 'Pending',
  freelancer: 'GDTEST...',
  payer: 'PAYER_ADDR',
  amount: 1000n * 10n ** 7n, // 1000 USDC
  due_date: 9999999999n,
  discount_rate: 500,
  token: 'USDC_ID',
};

const mockPayerScore = {
  score: 45,
  settled_on_time: 3,
  defaults: 1,
};

const mockTokenMap = new Map();
mockTokenMap.set('USDC_ID', { contractId: 'USDC_ID', symbol: 'USDC', decimals: 7 });

describe('InvoiceMarketplaceCard - Reputation Gating', () => {
  it('dims the card and disables the fund button when reputation is below threshold', () => {
    const { container } = render(
      <InvoiceMarketplaceCard
        invoice={mockInvoice}
        tokenMap={mockTokenMap}
        defaultToken={null}
        payerScore={mockPayerScore}
        payerRisk="Medium"
        onFund={vi.fn()}
        isWalletConnected={true}
        minReputation={50} // Score is 45, so below threshold
      />
    );

    // The card should have opacity-50 class
    expect(container.firstChild).toHaveClass('opacity-50');

    // "Fund Invoice" should be replaced by "Threshold Not Met"
    expect(screen.queryByText('Fund Invoice')).not.toBeInTheDocument();
    const disabledBtn = screen.getByText('Threshold Not Met');
    expect(disabledBtn).toBeDisabled();

    // Should show "Fund Anyway" button
    expect(screen.getByText('Fund Anyway')).toBeInTheDocument();
  });

  it("removes dimming and enables funding when 'Fund Anyway' is clicked", () => {
    const onFund = vi.fn();
    const { container } = render(
      <InvoiceMarketplaceCard
        invoice={mockInvoice}
        tokenMap={mockTokenMap}
        defaultToken={null}
        payerScore={mockPayerScore}
        payerRisk="Medium"
        onFund={onFund}
        isWalletConnected={true}
        minReputation={50}
      />
    );

    const anywayBtn = screen.getByText('Fund Anyway');
    fireEvent.click(anywayBtn);

    // Card should no longer be dimmed
    expect(container.firstChild).not.toHaveClass('opacity-50');

    // Main button should now be "Fund Invoice"
    const fundBtn = screen.getByText('Fund Invoice');
    fireEvent.click(fundBtn);
    expect(onFund).toHaveBeenCalledWith(mockInvoice);
  });

  it('shows card normally when reputation is above threshold', () => {
    const { container } = render(
      <InvoiceMarketplaceCard
        invoice={mockInvoice}
        tokenMap={mockTokenMap}
        defaultToken={null}
        payerScore={mockPayerScore}
        payerRisk="Medium"
        onFund={vi.fn()}
        isWalletConnected={true}
        minReputation={30} // Score is 45, so above threshold
      />
    );

    expect(container.firstChild).not.toHaveClass('opacity-50');
    expect(screen.getByText('Fund Invoice')).toBeInTheDocument();
    expect(screen.queryByText('Fund Anyway')).not.toBeInTheDocument();
  });
});

describe('Marketplace unknown-payer policy', () => {
  const LOW = 1n;
  const QUALIFYING = 2n;
  const UNKNOWN = 3n;

  beforeEach(() => {
    localStorage.clear();
    pageState.scoresLoading = false;
    pageState.invoices = [
      { ...mockInvoice, id: LOW, payer: 'LOW_PAYER' },
      { ...mockInvoice, id: QUALIFYING, payer: 'QUALIFYING_PAYER' },
      { ...mockInvoice, id: UNKNOWN, payer: 'UNKNOWN_PAYER' },
    ];
    pageState.scores = new Map<string, unknown>([
      ['LOW_PAYER', { ...mockPayerScore, score: 20 }],
      ['QUALIFYING_PAYER', { ...mockPayerScore, score: 80 }],
      ['UNKNOWN_PAYER', null],
    ]);
  });

  const listedIds = () =>
    screen
      .queryAllByTestId('invoice-card')
      .map((card) => within(card).getByText(/^#\d+$/).textContent);
  const card = (id: bigint) =>
    screen.getByText(`#${id}`).closest<HTMLElement>('[data-testid="invoice-card"]')!;
  const policyCheckbox = () => screen.getByLabelText('Include payers without a score');

  /** Drives the real settings modal, so it also covers the page reacting to it. */
  function applySettings({
    threshold,
    includeUnknown = true,
  }: {
    threshold: number;
    includeUnknown?: boolean;
  }) {
    fireEvent.click(screen.getByText('Risk Settings'));
    fireEvent.change(screen.getByLabelText('Minimum Reputation Threshold'), {
      target: { value: String(threshold) },
    });
    if (!includeUnknown) fireEvent.click(policyCheckbox());
    fireEvent.click(screen.getByText('Done'));
  }

  it('lists every payer and offers no policy choice without a threshold', () => {
    render(<MarketplacePage />);
    expect(listedIds()).toHaveLength(3);
    expect(screen.getByText('3 invoices available')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Risk Settings'));
    expect(policyCheckbox()).toBeChecked();
    expect(policyCheckbox()).toBeDisabled();
  });

  it('keeps unknown payers fundable and labeled by default when a threshold is set', () => {
    render(<MarketplacePage />);
    applySettings({ threshold: 50 });

    expect(screen.getByText('3 invoices available')).toBeInTheDocument();
    expect(within(card(UNKNOWN)).getByText('Reputation: Unknown')).toBeInTheDocument();
    expect(within(card(UNKNOWN)).getByText('Fund Invoice')).toBeInTheDocument();
    expect(within(card(LOW)).getByText('Threshold Not Met')).toBeInTheDocument();
    expect(within(card(QUALIFYING)).getByText('Fund Invoice')).toBeInTheDocument();
    expect(screen.getByText(/history is unavailable, not zero/)).toBeInTheDocument();
  });

  it('removes unknown payers from the list and count when excluded', () => {
    render(<MarketplacePage />);
    applySettings({ threshold: 50, includeUnknown: false });

    expect(screen.queryByText(`#${UNKNOWN}`)).not.toBeInTheDocument();
    expect(screen.getByText('2 invoices available')).toBeInTheDocument();
    expect(screen.getByText(/1 invoice hidden because the payer has no score/)).toBeInTheDocument();
    // Known scores behave exactly as they do under the default policy.
    expect(within(card(LOW)).getByText('Threshold Not Met')).toBeInTheDocument();
    expect(within(card(QUALIFYING)).getByText('Fund Invoice')).toBeInTheDocument();
  });

  it('explains an empty result caused by the policy', () => {
    pageState.scores = new Map();
    render(<MarketplacePage />);
    applySettings({ threshold: 50, includeUnknown: false });

    expect(screen.getByText('0 invoices available')).toBeInTheDocument();
    expect(
      screen.getByText(/Every matching invoice is from a payer without a score/)
    ).toBeInTheDocument();
  });

  it('does not report results while the scores it filters on are loading', () => {
    pageState.scores = new Map();
    pageState.scoresLoading = true;
    render(<MarketplacePage />);
    applySettings({ threshold: 50, includeUnknown: false });

    expect(screen.getByText('Loading invoices…')).toBeInTheDocument();
    expect(screen.queryByText('No Pending Invoices')).not.toBeInTheDocument();
  });

  it('restores the default policy when filters are cleared', () => {
    render(<MarketplacePage />);
    applySettings({ threshold: 50, includeUnknown: false });
    fireEvent.click(screen.getByText('Clear All Filters'));

    expect(screen.getByText('3 invoices available')).toBeInTheDocument();
    expect(screen.queryByText('Clear All Filters')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Risk Settings'));
    expect(policyCheckbox()).toBeChecked();
  });
});
