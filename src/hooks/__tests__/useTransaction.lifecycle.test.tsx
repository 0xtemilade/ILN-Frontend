/**
 * Lifecycle tests for #1142 / #1143 / #1144 (`useTransaction`).
 *
 * - Cancellation resolves to `cancelled` with local UI state unchanged: no
 *   error escalation, no query invalidation, no success signal, no retry.
 * - Wrong-network blocks safely with no retry that could duplicate.
 * - A genuine failure keeps its error and offers exactly one retry.
 * - A second execute while one is in flight is ignored (no duplicates).
 */

import { renderHook, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTransaction } from '../useTransaction';
import { invoiceKeys, walletKeys } from '../queries/keys';
import { GovernanceTxError } from '@/lib/governance-tx';
import {
  canRetryLifecycleStatus,
  isInFlightLifecycleStatus,
  isTerminalLifecycleStatus,
  type TransactionLifecycleStatus,
} from '@/lib/transaction-lifecycle';

const invalidateQueriesMock = vi.fn();
const addToastMock = vi.fn(() => 'toast-id');
const updateToastMock = vi.fn();
const notifyTxSuccessMock = vi.fn();
const recordSigningAttemptMock = vi.fn();

vi.mock('@/context/WalletContext', () => ({ useWallet: vi.fn() }));
vi.mock('@/utils/soroban', () => ({ submitSignedTransaction: vi.fn() }));
vi.mock('@/context/ToastContext', () => ({
  useToast: () => ({ addToast: addToastMock, updateToast: updateToastMock }),
}));
vi.mock('@/hooks/useTransactionPreview', () => ({
  useTransactionPreview: () => ({
    previewModal: null,
    requestPreview: vi.fn().mockResolvedValue(true),
  }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: invalidateQueriesMock }),
}));
vi.mock('@/utils/txEvents', () => ({
  notifyTxSuccess: (...args: unknown[]) => notifyTxSuccessMock(...args),
}));
vi.mock('@/lib/signing-alert', () => ({
  recordSigningAttempt: (...args: unknown[]) => recordSigningAttemptMock(...args),
}));

import { useWallet } from '@/context/WalletContext';
import { submitSignedTransaction } from '@/utils/soroban';

const mockTx = {} as never;

function connectedWallet() {
  vi.mocked(useWallet).mockReturnValue({
    isConnected: true,
    address: 'GTEST',
    signTx: vi.fn(),
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  connectedWallet();
});

describe('useTransaction lifecycle', () => {
  it('cancellation leaves local UI state unchanged', async () => {
    vi.mocked(submitSignedTransaction).mockRejectedValue(
      new Error('User rejected the transaction')
    );
    const { result } = renderHook(() => useTransaction());

    let outcome: any;
    await act(async () => {
      outcome = await result.current.execute(mockTx);
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.kind).toBe('cancelled');
    expect(result.current.lifecycleStatus).toBe('cancelled');
    expect(result.current.error).toBeNull();
    expect(result.current.success).toBe(false);
    expect(result.current.txHash).toBeNull();
    expect(invalidateQueriesMock).not.toHaveBeenCalled();
    expect(notifyTxSuccessMock).not.toHaveBeenCalled();
    expect(updateToastMock).toHaveBeenCalledWith(
      'toast-id',
      expect.objectContaining({ title: 'Transaction cancelled' })
    );
    const toastArg = updateToastMock.mock.calls[0][1] as { action?: unknown };
    expect(toastArg.action).toBeUndefined();
  });

  it('wrong-network blocks safely without offering retry', async () => {
    vi.mocked(submitSignedTransaction).mockRejectedValue(
      new Error('Network mismatch. Please switch to TESTNET')
    );
    const { result } = renderHook(() => useTransaction());

    await act(async () => {
      await result.current.execute(mockTx);
    });

    expect(result.current.lifecycleStatus).toBe('failed');
    expect(result.current.error).toContain('Network mismatch');
    expect(result.current.success).toBe(false);
    expect(invalidateQueriesMock).not.toHaveBeenCalled();
    const toastArg = updateToastMock.mock.calls[0][1] as { action?: unknown };
    expect(toastArg.action).toBeUndefined();
  });

  it('genuine failure keeps its error and offers a retry', async () => {
    vi.mocked(submitSignedTransaction).mockRejectedValue(new Error('Simulation failed'));
    const { result } = renderHook(() => useTransaction());

    await act(async () => {
      await result.current.execute(mockTx);
    });

    expect(result.current.lifecycleStatus).toBe('failed');
    expect(result.current.error).toMatch(/simulation failed/i);
    const toastArg = updateToastMock.mock.calls[0][1] as {
      action?: { label?: string };
    };
    expect(toastArg.action).toEqual(expect.objectContaining({ label: 'Retry' }));
  });

  it('ignores a second execute while one is in flight', async () => {
    let release!: (value: { txHash: string }) => void;
    vi.mocked(submitSignedTransaction).mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    const { result } = renderHook(() => useTransaction());

    let first: Promise<unknown>;
    act(() => {
      first = result.current.execute(mockTx);
    });
    let secondOutcome: any;
    await act(async () => {
      secondOutcome = await result.current.execute(mockTx);
    });

    expect(secondOutcome.ok).toBe(false);
    expect(vi.mocked(submitSignedTransaction)).toHaveBeenCalledTimes(1);

    await act(async () => {
      release({ txHash: 'settle-hash' });
      await first;
    });
    expect(result.current.lifecycleStatus).toBe('confirmed');
    expect(result.current.txHash).toBe('settle-hash');
    expect(invalidateQueriesMock.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: invoiceKeys.all },
      { queryKey: walletKeys.all },
    ]);
  });

  describe('terminal state audit (#1288)', () => {
    it('advances monotonically through signed -> submitted -> confirming -> confirmed and ignores regressive callbacks', async () => {
      const observedStates: TransactionLifecycleStatus[] = [];
      let capturedOnStatus: ((stage: 'signed' | 'submitted' | 'confirming') => void) | undefined;
      let release!: (value: { txHash: string }) => void;

      vi.mocked(submitSignedTransaction).mockImplementation(
        ({ onStatus }: { onStatus?: (stage: 'signed' | 'submitted' | 'confirming') => void }) => {
          capturedOnStatus = onStatus;
          return new Promise((resolve) => {
            release = resolve;
          });
        }
      );

      const { result } = renderHook(() => useTransaction());
      expect(result.current.lifecycleStatus).toBe('unsigned');

      let txPromise!: Promise<unknown>;
      act(() => {
        txPromise = result.current.execute(mockTx);
      });

      act(() => {
        capturedOnStatus?.('signed');
      });
      observedStates.push(result.current.lifecycleStatus);
      expect(result.current.lifecycleStatus).toBe('signed');

      act(() => {
        capturedOnStatus?.('submitted');
      });
      observedStates.push(result.current.lifecycleStatus);
      expect(result.current.lifecycleStatus).toBe('submitted');

      // Regressive callback (submitted -> signed) must be ignored.
      act(() => {
        capturedOnStatus?.('signed');
      });
      expect(result.current.lifecycleStatus).toBe('submitted');

      act(() => {
        capturedOnStatus?.('confirming');
      });
      observedStates.push(result.current.lifecycleStatus);
      expect(result.current.lifecycleStatus).toBe('confirming');

      // Regressive callback (confirming -> submitted) must be ignored.
      act(() => {
        capturedOnStatus?.('submitted');
      });
      expect(result.current.lifecycleStatus).toBe('confirming');

      await act(async () => {
        release({ txHash: 'confirmed-hash' });
        await txPromise;
      });
      observedStates.push(result.current.lifecycleStatus);

      expect(observedStates).toEqual(['signed', 'submitted', 'confirming', 'confirmed']);
      expect(isTerminalLifecycleStatus(result.current.lifecycleStatus)).toBe(true);
      expect(canRetryLifecycleStatus(result.current.lifecycleStatus)).toBe(false);

      // Late out-of-order onStatus after terminal confirmed must not regress state.
      act(() => {
        capturedOnStatus?.('submitted');
        capturedOnStatus?.('confirming');
      });
      expect(result.current.lifecycleStatus).toBe('confirmed');
    });

    it('terminal failed state cannot regress on late status callbacks', async () => {
      let capturedOnStatus: ((stage: 'signed' | 'submitted' | 'confirming') => void) | undefined;
      vi.mocked(submitSignedTransaction).mockImplementation(
        ({ onStatus }: { onStatus?: (stage: 'signed' | 'submitted' | 'confirming') => void }) => {
          capturedOnStatus = onStatus;
          onStatus?.('signed');
          return Promise.reject(new Error('Ledger execution failed'));
        }
      );

      const { result } = renderHook(() => useTransaction());
      await act(async () => {
        await result.current.execute(mockTx);
      });

      expect(result.current.lifecycleStatus).toBe('failed');
      expect(isTerminalLifecycleStatus(result.current.lifecycleStatus)).toBe(true);
      expect(canRetryLifecycleStatus(result.current.lifecycleStatus)).toBe(true);

      act(() => {
        capturedOnStatus?.('submitted');
        capturedOnStatus?.('confirming');
      });
      expect(result.current.lifecycleStatus).toBe('failed');
    });

    it('terminal cancelled state cannot regress on late status callbacks and never offers retry', async () => {
      let capturedOnStatus: ((stage: 'signed' | 'submitted' | 'confirming') => void) | undefined;
      vi.mocked(submitSignedTransaction).mockImplementation(
        ({ onStatus }: { onStatus?: (stage: 'signed' | 'submitted' | 'confirming') => void }) => {
          capturedOnStatus = onStatus;
          return Promise.reject(new Error('User rejected the transaction'));
        }
      );

      const { result } = renderHook(() => useTransaction());
      await act(async () => {
        await result.current.execute(mockTx);
      });

      expect(result.current.lifecycleStatus).toBe('cancelled');
      expect(isTerminalLifecycleStatus(result.current.lifecycleStatus)).toBe(true);
      expect(canRetryLifecycleStatus(result.current.lifecycleStatus)).toBe(false);

      act(() => {
        capturedOnStatus?.('signed');
        capturedOnStatus?.('submitted');
        capturedOnStatus?.('confirming');
      });
      expect(result.current.lifecycleStatus).toBe('cancelled');
    });

    it('unknown outcome (TX_TIMEOUT) stays in confirming, omits retry, and blocks duplicate execute', async () => {
      const timeoutErr = new GovernanceTxError({
        code: 'TX_TIMEOUT',
        phase: 'confirm',
        message: 'Confirmation polling timed out',
        remediation: 'Check explorer before retrying',
        txHash: 'pending-timeout-hash',
        resubmitSafe: false,
      });

      const { result } = renderHook(() => useTransaction());
      await act(async () => {
        await result.current.execute(async () => {
          throw timeoutErr;
        });
      });

      expect(result.current.lifecycleStatus).toBe('confirming');
      expect(isInFlightLifecycleStatus(result.current.lifecycleStatus)).toBe(true);
      expect(isTerminalLifecycleStatus(result.current.lifecycleStatus)).toBe(false);
      expect(result.current.txHash).toBe('pending-timeout-hash');
      expect(result.current.success).toBe(false);
      expect(invalidateQueriesMock).not.toHaveBeenCalled();

      const toastArg = updateToastMock.mock.calls[0][1] as {
        type?: string;
        action?: unknown;
        txHash?: string;
      };
      expect(toastArg.type).toBe('warning');
      expect(toastArg.txHash).toBe('pending-timeout-hash');
      expect(toastArg.action).toBeUndefined();

      // Subsequent execute while outcome is unknown (confirming) is blocked to prevent duplicate submission.
      const followUpOp = vi.fn();
      let followUpResult: any;
      await act(async () => {
        followUpResult = await result.current.execute(followUpOp);
      });
      expect(followUpResult.ok).toBe(false);
      expect(followUpOp).not.toHaveBeenCalled();
    });
  });

  describe('RPC confirmation reconciliation (#1289)', () => {
    it('submission response: rejected sendTransaction status fails without query invalidation or success signal', async () => {
      vi.mocked(submitSignedTransaction).mockImplementation(
        ({ onStatus }: { onStatus?: (stage: 'signed' | 'submitted' | 'confirming') => void }) => {
          onStatus?.('signed');
          return Promise.reject(new Error('Transaction submission failed with status ERROR.'));
        }
      );

      const { result } = renderHook(() => useTransaction());
      let outcome: any;
      await act(async () => {
        outcome = await result.current.execute(mockTx, { expectedAction: 'fund_invoice' });
      });

      expect(outcome.ok).toBe(false);
      expect(outcome.kind).toBe('contract');
      expect(result.current.lifecycleStatus).toBe('failed');
      expect(result.current.success).toBe(false);
      expect(result.current.txHash).toBeNull();
      expect(result.current.error).toContain('Transaction submission failed with status ERROR');
      expect(invalidateQueriesMock).not.toHaveBeenCalled();
      expect(notifyTxSuccessMock).not.toHaveBeenCalled();
      expect(recordSigningAttemptMock).toHaveBeenCalledWith(
        expect.objectContaining({ flow: 'fund_invoice', success: false })
      );
    });

    it('RPC timeout: generic polling timeout resolves to failed without confirming or invalidating caches', async () => {
      vi.mocked(submitSignedTransaction).mockImplementation(
        ({ onStatus }: { onStatus?: (stage: 'signed' | 'submitted' | 'confirming') => void }) => {
          onStatus?.('signed');
          onStatus?.('submitted');
          onStatus?.('confirming');
          return Promise.reject(new Error('RPC request timed out while polling confirmation'));
        }
      );

      const { result } = renderHook(() => useTransaction());
      let outcome: any;
      await act(async () => {
        outcome = await result.current.execute(mockTx, { expectedAction: 'mark_paid' });
      });

      expect(outcome.ok).toBe(false);
      expect(result.current.lifecycleStatus).toBe('failed');
      expect(result.current.success).toBe(false);
      expect(result.current.error).toMatch(/timed out/i);
      expect(invalidateQueriesMock).not.toHaveBeenCalled();
      expect(notifyTxSuccessMock).not.toHaveBeenCalled();
    });

    it('ledger success: reconciles submitted -> confirming -> confirmed and invalidates queries once', async () => {
      const stages: string[] = [];
      vi.mocked(submitSignedTransaction).mockImplementation(
        ({ onStatus }: { onStatus?: (stage: 'signed' | 'submitted' | 'confirming') => void }) => {
          onStatus?.('signed');
          stages.push('signed');
          onStatus?.('submitted');
          stages.push('submitted');
          onStatus?.('confirming');
          stages.push('confirming');
          return Promise.resolve({ txHash: 'rpc-confirmed-hash' });
        }
      );

      const { result } = renderHook(() => useTransaction());
      let outcome: any = null;
      await act(async () => {
        outcome = await result.current.execute(mockTx, { expectedAction: 'fund_invoice' });
      });

      expect(stages).toEqual(['signed', 'submitted', 'confirming']);
      expect(outcome.ok).toBe(true);
      expect(outcome.result).toBe('rpc-confirmed-hash');
      expect(result.current.lifecycleStatus).toBe('confirmed');
      expect(result.current.success).toBe(true);
      expect(result.current.error).toBeNull();
      expect(result.current.txHash).toBe('rpc-confirmed-hash');
      expect(invalidateQueriesMock.mock.calls.map(([filters]) => filters)).toEqual([
        { queryKey: invoiceKeys.all },
        { queryKey: walletKeys.all },
      ]);
      expect(notifyTxSuccessMock).toHaveBeenCalledTimes(1);
      expect(recordSigningAttemptMock).toHaveBeenCalledWith({
        flow: 'fund_invoice',
        success: true,
      });
      expect(updateToastMock).toHaveBeenCalledWith(
        'toast-id',
        expect.objectContaining({
          type: 'success',
          txHash: 'rpc-confirmed-hash',
        })
      );
    });

    it('ledger failure: FAILED status after confirming resolves to failed with retry and no cache invalidation', async () => {
      vi.mocked(submitSignedTransaction).mockImplementation(
        ({ onStatus }: { onStatus?: (stage: 'signed' | 'submitted' | 'confirming') => void }) => {
          onStatus?.('signed');
          onStatus?.('submitted');
          onStatus?.('confirming');
          return Promise.reject(new Error('Transaction failed with status FAILED.'));
        }
      );

      const { result } = renderHook(() => useTransaction());
      await act(async () => {
        await result.current.execute(mockTx, { expectedAction: 'cancel_invoice' });
      });

      expect(result.current.lifecycleStatus).toBe('failed');
      expect(result.current.success).toBe(false);
      expect(result.current.txHash).toBeNull();
      expect(result.current.error).toContain('Transaction failed with status FAILED');
      expect(invalidateQueriesMock).not.toHaveBeenCalled();
      expect(notifyTxSuccessMock).not.toHaveBeenCalled();
      expect(recordSigningAttemptMock).toHaveBeenCalledWith(
        expect.objectContaining({ flow: 'cancel_invoice', success: false })
      );
      const toastArg = updateToastMock.mock.calls[0][1] as {
        type?: string;
        action?: { label?: string };
      };
      expect(toastArg.type).toBe('error');
      expect(toastArg.action).toEqual(expect.objectContaining({ label: 'Retry' }));
    });

    it('unknown result: NOT_FOUND / unexpected RPC result never marks transaction confirmed', async () => {
      vi.mocked(submitSignedTransaction).mockImplementation(
        ({ onStatus }: { onStatus?: (stage: 'signed' | 'submitted' | 'confirming') => void }) => {
          onStatus?.('signed');
          onStatus?.('submitted');
          onStatus?.('confirming');
          return Promise.reject(new Error('Transaction failed with status NOT_FOUND.'));
        }
      );

      const { result } = renderHook(() => useTransaction());
      await act(async () => {
        await result.current.execute(mockTx, { expectedAction: 'fund_invoice' });
      });

      expect(result.current.lifecycleStatus).toBe('failed');
      expect(result.current.success).toBe(false);
      expect(invalidateQueriesMock).not.toHaveBeenCalled();
      expect(notifyTxSuccessMock).not.toHaveBeenCalled();
    });
  });
});
