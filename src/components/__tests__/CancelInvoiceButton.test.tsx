import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CancelInvoiceButton from '../CancelInvoiceButton';

const WALLET = 'GWALLETWALLETWALLETWALLETWALLETWALLETWALLETWALLETWXYZ';

function invoice(overrides: Partial<any> = {}) {
  return {
    id: 7n,
    freelancer: WALLET,
    payer: 'GPAYERPAYERPAYERPAYERPAYERPAYERPAYERPAYERPAYERPAYERZDS',
    amount: 1_000_000_000n,
    due_date: 1_900_000_000n,
    discount_rate: 300,
    status: 'Pending',
    token: '',
    ...overrides,
  };
}

const addToastMock = vi.fn(() => 'toast-id');
const updateToastMock = vi.fn();
const executeMock = vi.fn(async () => 'tx-hash-123');
const cancelInvoiceMock = vi.fn(async () => ({ tx: 'unsigned-xdr' }));
const getInvoiceMock = vi.fn(async () => invoice());

vi.mock('@/context/ToastContext', () => ({
  useToast: () => ({ addToast: addToastMock, updateToast: updateToastMock }),
}));

vi.mock('@/hooks/useTransaction', () => ({
  useTransaction: () => ({ execute: executeMock }),
}));

vi.mock('@/utils/soroban', () => ({
  cancelInvoice: (...args: unknown[]) => cancelInvoiceMock(...args),
  getInvoice: (...args: unknown[]) => getInvoiceMock(...args),
  InvoiceStateChangedError: class InvoiceStateChangedError extends Error {},
  preflightInvoiceState: vi.fn(async (inv: { id: bigint }) => getInvoiceMock(inv.id)),
}));

describe('CancelInvoiceButton', () => {
  beforeEach(() => {
    addToastMock.mockClear();
    updateToastMock.mockClear();
    executeMock.mockReset();
    executeMock.mockResolvedValue('tx-hash-123');
    cancelInvoiceMock.mockReset();
    cancelInvoiceMock.mockResolvedValue({ tx: 'unsigned-xdr' });
    getInvoiceMock.mockReset();
    getInvoiceMock.mockResolvedValue(invoice());
  });

  it('renders nothing when there is no connected wallet', () => {
    const { container } = render(<CancelInvoiceButton invoice={invoice()} walletAddress={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when the invoice is not Pending or already has funding metadata', () => {
    const nonCancellableVariants = [
      { status: 'Funded' },
      { status: 'PartiallyFunded' },
      { status: 'Paid' },
      { status: 'Defaulted' },
      { status: 'Cancelled' },
      { status: 'Pending', funder: 'GFUNDER123' },
      { status: 'Pending', funded_at: 1_800_000_000n },
      { status: 'Pending', amount_paid: 100n },
    ];

    for (const overrides of nonCancellableVariants) {
      const { container } = render(
        <CancelInvoiceButton invoice={invoice(overrides)} walletAddress={WALLET} />
      );
      expect(container).toBeEmptyDOMElement();
    }
  });

  it('renders nothing when the connected wallet is not the freelancer', () => {
    const { container } = render(
      <CancelInvoiceButton invoice={invoice()} walletAddress="GSOMEONEELSE" />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('matches the freelancer address case-insensitively', () => {
    render(<CancelInvoiceButton invoice={invoice()} walletAddress={WALLET.toLowerCase()} />);
    expect(screen.getByText('Cancel Invoice')).toBeInTheDocument();
  });

  it('opens and dismisses the confirmation dialog', () => {
    render(<CancelInvoiceButton invoice={invoice()} walletAddress={WALLET} />);

    fireEvent.click(screen.getByText('Cancel Invoice'));
    expect(screen.getByText('Are you sure? This cannot be undone.')).toBeInTheDocument();
    expect(screen.getByText('Invoice #7')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Go back'));
    expect(screen.queryByText('Are you sure? This cannot be undone.')).not.toBeInTheDocument();
  });

  it('cancels the invoice, notifies success, and calls onCancelled', async () => {
    const onCancelled = vi.fn();
    render(
      <CancelInvoiceButton invoice={invoice()} walletAddress={WALLET} onCancelled={onCancelled} />
    );

    fireEvent.click(screen.getByText('Cancel Invoice'));
    fireEvent.click(screen.getByText('Confirm Cancel'));

    await waitFor(() => {
      expect(onCancelled).toHaveBeenCalledWith(expect.objectContaining({ status: 'Cancelled' }));
    });
    expect(getInvoiceMock).toHaveBeenCalledWith(7n);
    expect(cancelInvoiceMock).toHaveBeenCalledWith(WALLET, 7n);
    expect(executeMock).toHaveBeenCalledWith('unsigned-xdr', {
      expectedAction: 'cancel_invoice',
      title: 'Cancel invoice',
    });
    expect(updateToastMock).toHaveBeenCalledWith(
      'toast-id',
      expect.objectContaining({
        type: 'success',
        title: 'Invoice cancelled',
        txHash: 'tx-hash-123',
      })
    );
    expect(screen.queryByText('Are you sure? This cannot be undone.')).not.toBeInTheDocument();
  });

  it('shows an error toast and keeps the dialog open when the transaction is not submitted', async () => {
    executeMock.mockResolvedValue(null);
    render(<CancelInvoiceButton invoice={invoice()} walletAddress={WALLET} />);

    fireEvent.click(screen.getByText('Cancel Invoice'));
    fireEvent.click(screen.getByText('Confirm Cancel'));

    await waitFor(() => {
      expect(updateToastMock).toHaveBeenCalledWith(
        'toast-id',
        expect.objectContaining({
          type: 'error',
          title: 'Cancellation failed',
          message: 'Transaction was not submitted.',
        })
      );
    });
    expect(screen.getByText('Are you sure? This cannot be undone.')).toBeInTheDocument();
  });

  it('surfaces the error message when cancelInvoice throws', async () => {
    cancelInvoiceMock.mockRejectedValue(new Error('network unreachable'));
    render(<CancelInvoiceButton invoice={invoice()} walletAddress={WALLET} />);

    fireEvent.click(screen.getByText('Cancel Invoice'));
    fireEvent.click(screen.getByText('Confirm Cancel'));

    await waitFor(() => {
      expect(updateToastMock).toHaveBeenCalledWith(
        'toast-id',
        expect.objectContaining({ type: 'error', message: 'network unreachable' })
      );
    });
  });

  it('disables the dialog buttons while cancelling', async () => {
    let resolveExecute: (value: string) => void;
    executeMock.mockReturnValue(
      new Promise((resolve) => {
        resolveExecute = resolve;
      })
    );
    render(<CancelInvoiceButton invoice={invoice()} walletAddress={WALLET} />);

    fireEvent.click(screen.getByText('Cancel Invoice'));
    fireEvent.click(screen.getByText('Confirm Cancel'));

    await waitFor(() => {
      expect(screen.getByText('Cancelling...')).toBeInTheDocument();
    });
    expect(screen.getByText('Go back')).toBeDisabled();
    expect(screen.getByText('Cancelling...').closest('button')).toBeDisabled();

    resolveExecute!('tx-hash-999');
    await waitFor(() => {
      expect(screen.queryByText('Are you sure? This cannot be undone.')).not.toBeInTheDocument();
    });
  });

  it('uses the compact button styling when compact is set', () => {
    render(<CancelInvoiceButton invoice={invoice()} walletAddress={WALLET} compact />);
    expect(screen.getByText('Cancel Invoice').closest('button')).toHaveClass('w-full');
  });

  it('rechecks on-chain state before signing and aborts if the invoice was funded while stale', async () => {
    getInvoiceMock.mockResolvedValue(
      invoice({ status: 'Funded', funder: 'GFUNDER999', funded_at: 1_850_000_000n })
    );
    const onCancelled = vi.fn();
    render(
      <CancelInvoiceButton invoice={invoice()} walletAddress={WALLET} onCancelled={onCancelled} />
    );

    fireEvent.click(screen.getByText('Cancel Invoice'));
    fireEvent.click(screen.getByText('Confirm Cancel'));

    await waitFor(() => {
      expect(updateToastMock).toHaveBeenCalledWith(
        'toast-id',
        expect.objectContaining({
          type: 'error',
          title: 'Cancellation failed',
          message: 'Invoice #7 can no longer be cancelled (current status: Funded).',
        })
      );
    });
    expect(getInvoiceMock).toHaveBeenCalledWith(7n);
    expect(cancelInvoiceMock).not.toHaveBeenCalled();
    expect(executeMock).not.toHaveBeenCalled();
    expect(onCancelled).not.toHaveBeenCalled();
    expect(screen.queryByText('Are you sure? This cannot be undone.')).not.toBeInTheDocument();
  });

  it('aborts before signing if the pre-sign state recheck fails', async () => {
    getInvoiceMock.mockRejectedValue(new Error('RPC timeout'));
    render(<CancelInvoiceButton invoice={invoice()} walletAddress={WALLET} />);

    fireEvent.click(screen.getByText('Cancel Invoice'));
    fireEvent.click(screen.getByText('Confirm Cancel'));

    await waitFor(() => {
      expect(updateToastMock).toHaveBeenCalledWith(
        'toast-id',
        expect.objectContaining({
          type: 'error',
          title: 'Cancellation failed',
          message: 'RPC timeout',
        })
      );
    });
    expect(cancelInvoiceMock).not.toHaveBeenCalled();
    expect(executeMock).not.toHaveBeenCalled();
  });
});
