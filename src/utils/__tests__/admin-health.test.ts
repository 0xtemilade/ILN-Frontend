import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isAdminAddress,
  fetchProtocolHealth,
  setProtocolPaused,
  executeReadyProposals,
} from '../admin-health';
import { GOVERNANCE_ADMIN_ADDRESS } from '@/constants';
import { GovernanceTxError } from '@/lib/governance-tx';

const getAllInvoicesMock = vi.fn();
const getNativeXlmBalanceMock = vi.fn();
vi.mock('@/utils/soroban', () => ({
  getAllInvoices: (...args: unknown[]) => getAllInvoicesMock(...args),
  getNativeXlmBalance: (...args: unknown[]) => getNativeXlmBalanceMock(...args),
}));

const fetchProposalsMock = vi.fn();
const fetchProposalMock = vi.fn();
const executeProposalMock = vi.fn();
vi.mock('@/utils/governance', () => ({
  fetchProposals: (...args: unknown[]) => fetchProposalsMock(...args),
  fetchProposal: (...args: unknown[]) => fetchProposalMock(...args),
  executeProposal: (...args: unknown[]) => executeProposalMock(...args),
}));

describe('isAdminAddress', () => {
  it('returns true for the governance admin address', () => {
    expect(isAdminAddress(GOVERNANCE_ADMIN_ADDRESS)).toBe(true);
  });

  it('returns false for a different address', () => {
    expect(isAdminAddress('GSOMEONEELSE')).toBe(false);
  });

  it('returns false for null/undefined', () => {
    expect(isAdminAddress(null)).toBe(false);
    expect(isAdminAddress(undefined)).toBe(false);
  });
});

describe('fetchProtocolHealth', () => {
  beforeEach(() => {
    getAllInvoicesMock.mockReset();
    getNativeXlmBalanceMock.mockReset();
    fetchProposalsMock.mockReset();
  });

  it('aggregates disputed invoices and pending/ready proposals', async () => {
    const now = Math.floor(Date.now() / 1000);
    getAllInvoicesMock.mockResolvedValue([
      { id: 1n, status: 'Disputed' },
      { id: 2n, status: 'Pending' },
    ]);
    fetchProposalsMock.mockResolvedValue([
      { id: 1, status: 'Active' },
      { id: 2, status: 'Pending' },
      { id: 3, status: 'Passed', executableAfter: now - 10 },
      { id: 4, status: 'Passed', executableAfter: now + 1000 },
      { id: 5, status: 'Passed' },
      { id: 6, status: 'Rejected' },
    ]);
    getNativeXlmBalanceMock.mockResolvedValue(5_000_000_000n);

    const health = await fetchProtocolHealth();

    expect(health.disputedInvoices).toHaveLength(1);
    expect(health.pendingProposals).toHaveLength(2);
    expect(health.readyProposals.map((p) => p.id)).toEqual([3, 5]);
    expect(health.treasuryBalanceStroops).toBe(5_000_000_000n);
    expect(health.paused).toBe(false);
  });

  it('falls back to a zero treasury balance when the balance fetch fails', async () => {
    getAllInvoicesMock.mockResolvedValue([]);
    fetchProposalsMock.mockResolvedValue([]);
    getNativeXlmBalanceMock.mockRejectedValue(new Error('rpc down'));

    const health = await fetchProtocolHealth();
    expect(health.treasuryBalanceStroops).toBe(0n);
  });
});

describe('setProtocolPaused / fetchProtocolHealth interplay', () => {
  it('persists the paused flag across calls', async () => {
    getAllInvoicesMock.mockResolvedValue([]);
    fetchProposalsMock.mockResolvedValue([]);
    getNativeXlmBalanceMock.mockResolvedValue(0n);

    const result = await setProtocolPaused(true, GOVERNANCE_ADMIN_ADDRESS, vi.fn());
    expect(result.paused).toBe(true);
    expect(result.txHash).toEqual(expect.any(String));

    const health = await fetchProtocolHealth();
    expect(health.paused).toBe(true);

    await setProtocolPaused(false, GOVERNANCE_ADMIN_ADDRESS, vi.fn());
  });
});

describe('executeReadyProposals', () => {
  beforeEach(() => {
    executeProposalMock.mockReset();
    fetchProposalMock.mockReset();
  });

  it('executes proposals sequentially without overlapping calls', async () => {
    let active = 0;
    let maxActive = 0;
    executeProposalMock.mockImplementation(async (id: number) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return `tx-${id}`;
    });
    const proposals = [{ id: 1 }, { id: 2 }, { id: 3 }] as any;

    await executeReadyProposals(proposals, GOVERNANCE_ADMIN_ADDRESS, vi.fn());

    expect(maxActive).toBe(1);
    expect(executeProposalMock.mock.calls.map(([id]) => id)).toEqual([1, 2, 3]);
  });

  it('reports partial success and per-proposal failures', async () => {
    executeProposalMock
      .mockResolvedValueOnce('tx-1')
      .mockRejectedValueOnce(new Error('simulation failed'))
      .mockResolvedValueOnce('tx-3');
    const proposals = [
      { id: 1, status: 'Passed' },
      { id: 2, status: 'Passed' },
      { id: 3, status: 'Passed' },
    ] as any;

    const results = await executeReadyProposals(proposals, GOVERNANCE_ADMIN_ADDRESS, vi.fn());
    expect(results).toEqual([
      { status: 'executed', proposalId: 1, txHash: 'tx-1' },
      { status: 'failed', proposalId: 2, reason: 'simulation failed' },
      { status: 'executed', proposalId: 3, txHash: 'tx-3' },
    ]);
    expect(executeProposalMock).toHaveBeenCalledTimes(3);
  });

  it('stops after a wallet rejection and skips remaining proposals', async () => {
    executeProposalMock
      .mockResolvedValueOnce('tx-1')
      .mockRejectedValueOnce(
        new GovernanceTxError({
          code: 'USER_REJECTED',
          phase: 'signing',
          message: 'USER_REJECTED',
          remediation: 'Signature declined in wallet.',
        })
      );
    const proposals = [{ id: 1 }, { id: 2 }, { id: 3 }] as any;

    const results = await executeReadyProposals(proposals, GOVERNANCE_ADMIN_ADDRESS, vi.fn());

    expect(results).toEqual([
      { status: 'executed', proposalId: 1, txHash: 'tx-1' },
      {
        status: 'failed',
        proposalId: 2,
        reason: 'Signature declined in wallet.',
      },
      {
        status: 'skipped',
        proposalId: 3,
        reason: 'Stopped after the wallet rejected the transaction.',
      },
    ]);
    expect(executeProposalMock.mock.calls.map(([id]) => id)).toEqual([1, 2]);
  });

  it('skips stale proposals with a reason', async () => {
    executeProposalMock.mockRejectedValue(
      new GovernanceTxError({
        code: 'PROPOSAL_NOT_EXECUTABLE',
        phase: 'preflight',
        message: 'PROPOSAL_NOT_EXECUTABLE',
        remediation: 'Proposal is no longer executable.',
      })
    );

    const results = await executeReadyProposals(
      [{ id: 7 } as any],
      GOVERNANCE_ADMIN_ADDRESS,
      vi.fn()
    );

    expect(results).toEqual([
      {
        status: 'skipped',
        proposalId: 7,
        reason: 'Proposal is no longer executable.',
      },
    ]);
  });
});
