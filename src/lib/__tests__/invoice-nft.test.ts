import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchInvoiceNftState } from '../invoice-nft';

const { scValToNativeMock, simulateTransactionMock, simulatedTransactions } = vi.hoisted(() => ({
  scValToNativeMock: vi.fn((value: any) => value?.nativeValue ?? value),
  simulateTransactionMock: vi.fn(),
  simulatedTransactions: [] as any[],
}));

vi.mock('@stellar/stellar-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stellar/stellar-sdk')>();
  return {
    ...actual,
    scValToNative: (value: unknown) => scValToNativeMock(value),
    rpc: {
      ...actual.rpc,
      Api: { ...actual.rpc.Api, isSimulationSuccess: () => true },
      Server: class {
        simulateTransaction(transaction: unknown) {
          simulatedTransactions.push(transaction);
          return simulateTransactionMock(transaction);
        }
      },
    },
  };
});

const dedupedFetchMock = vi.fn((_key: string, fetcher: () => Promise<unknown>) => fetcher());
vi.mock('@/lib/horizonClient', () => ({
  dedupedFetch: (...args: [string, () => Promise<unknown>, number]) => dedupedFetchMock(...args),
  TTL: { EVENTS: 60_000 },
}));

vi.mock('@/lib/horizon', () => ({
  getHorizonBaseUrl: () => 'https://horizon-testnet.stellar.org',
}));

const fetchMock = vi.fn();
const HOLDER = 'G' + 'A'.repeat(55);
const OTHER_HOLDER = 'G' + 'B'.repeat(55);
const NFT_METADATA = {
  invoice_id: 5n,
  amount: 25_000_000n,
  due_date: 1_767_225_600,
  discount_rate: 300,
  token: 'C' + 'A'.repeat(55),
  owner: HOLDER,
  minted_at: 1_767_139_200,
};

function page(records: unknown[]) {
  return { ok: true, json: async () => ({ _embedded: { records } }) };
}

function setContractReads(owner: unknown, metadata: unknown) {
  simulateTransactionMock.mockReset();
  simulateTransactionMock
    .mockResolvedValueOnce({ result: { retval: { nativeValue: owner } } })
    .mockResolvedValueOnce({ result: { retval: { nativeValue: metadata } } });
}

describe('fetchInvoiceNftState', () => {
  beforeEach(() => {
    dedupedFetchMock.mockClear();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(page([]));
    (global as any).fetch = fetchMock;
    scValToNativeMock.mockClear();
    simulatedTransactions.length = 0;
    setContractReads([], []);
  });

  it('reads the holder and NFT metadata from their contract query methods', async () => {
    setContractReads([HOLDER], [NFT_METADATA]);

    const state = await fetchInvoiceNftState(5n);
    const methods = simulatedTransactions.map(
      (transaction) => transaction.operations[0].func._value._attributes.functionName
    );

    expect(methods).toEqual(['query_nft_owner', 'query_nft_metadata']);
    expect(state.status).toBe('minted');
    expect(state.currentHolder).toBe(HOLDER);
    expect(state.metadata).toMatchObject({
      invoiceId: 5n,
      amount: 25_000_000n,
      dueDate: NFT_METADATA.due_date,
      discountRate: 300,
      token: NFT_METADATA.token,
      owner: HOLDER,
      mintedAt: NFT_METADATA.minted_at,
    });
  });

  it('trusts the contract holder and warns when Horizon history disagrees', async () => {
    setContractReads([HOLDER], [NFT_METADATA]);
    fetchMock.mockResolvedValueOnce(
      page([
        {
          hash: 'tx-transfer',
          events: {
            contractEvents: [
              {
                topics: ['transfer'],
                value: { token_id: '5', from: HOLDER, to: OTHER_HOLDER },
              },
            ],
          },
        },
      ])
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const state = await fetchInvoiceNftState(5n);

    expect(state.currentHolder).toBe(HOLDER);
    expect(state.transfers).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      'Invoice NFT history and contract state disagree; trusting contract reads.',
      expect.objectContaining({ contractHolder: HOLDER })
    );
    warn.mockRestore();
  });

  it('keeps contract state when the supplementary history scan fails', async () => {
    setContractReads([HOLDER], [NFT_METADATA]);
    fetchMock.mockRejectedValueOnce(new Error('Horizon unavailable'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const state = await fetchInvoiceNftState(5n);

    expect(state.status).toBe('minted');
    expect(state.currentHolder).toBe(HOLDER);
    expect(state.metadata?.invoiceId).toBe(5n);
    expect(state.transfers).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      'Invoice NFT history is unavailable; using contract state.',
      expect.objectContaining({ invoiceId: '5' })
    );
    warn.mockRestore();
  });

  it('returns none when both contract Option queries are empty', async () => {
    const state = await fetchInvoiceNftState(5n);

    expect(state.status).toBe('none');
    expect(state.currentHolder).toBeUndefined();
    expect(state.metadata).toBeUndefined();
  });
});
