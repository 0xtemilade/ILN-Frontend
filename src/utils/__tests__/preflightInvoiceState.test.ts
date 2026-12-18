import { describe, expect, it, vi, beforeEach } from 'vitest';
import * as soroban from '../soroban';
import { InvoiceStateChangedError, preflightInvoiceState, type Invoice } from '../soroban';

const baseInvoice: Invoice = {
  id: 42n,
  freelancer: 'GFREELANCER',
  payer: 'GPAYER',
  amount: 1_000_000n,
  amount_paid: 0n,
  discount_rate: 300,
  due_date: 1_900_000_000n,
  status: 'Pending',
  token: '',
};

describe('preflightInvoiceState', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the latest invoice when status and remaining amount are unchanged', async () => {
    vi.spyOn(soroban, 'getInvoice').mockResolvedValue({ ...baseInvoice });
    const result = await preflightInvoiceState(baseInvoice);
    expect(result).toEqual(baseInvoice);
  });

  it('throws InvoiceStateChangedError when status changed on-chain', async () => {
    const funded = { ...baseInvoice, status: 'Funded' };
    vi.spyOn(soroban, 'getInvoice').mockResolvedValue(funded);

    await expect(preflightInvoiceState(baseInvoice)).rejects.toMatchObject({
      name: 'InvoiceStateChangedError',
      message: 'This invoice changed: now Funded',
      latestInvoice: funded,
    });
  });

  it('throws InvoiceStateChangedError when remaining amount changed on-chain', async () => {
    const partiallyPaid = { ...baseInvoice, amount_paid: 250_000n };
    vi.spyOn(soroban, 'getInvoice').mockResolvedValue(partiallyPaid);

    await expect(preflightInvoiceState(baseInvoice)).rejects.toBeInstanceOf(
      InvoiceStateChangedError
    );
  });
});
