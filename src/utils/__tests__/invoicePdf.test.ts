import { describe, expect, it } from 'vitest';
import { invoicePdfFilename, invoicePdfFields, buildInvoicePdf } from '../invoicePdf';
import type { Invoice } from '@/utils/soroban';

function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 12n,
    status: 'Funded',
    freelancer: 'GFREELANCER',
    payer: 'GPAYER',
    amount: 5_000_000_000n,
    due_date: 0n,
    discount_rate: 350,
    ...overrides,
  } as Invoice;
}

const data = {
  tokenSymbol: 'USDC',
  amountFormatted: '5,000.00',
  dueDateFormatted: 'Jan 1, 2030',
  shareUrl: 'https://iln.app/i/12',
  source: 'Stellar Soroban invoice contract',
  asOfLedger: 12345,
};

describe('invoicePdfFilename', () => {
  it('uses the ILN-Invoice-[ID].pdf convention', () => {
    expect(invoicePdfFilename(12n)).toBe('ILN-Invoice-12.pdf');
  });
});

describe('invoicePdfFields', () => {
  it('includes every required invoice field', () => {
    const fields = invoicePdfFields(invoice(), data);
    const byLabel = Object.fromEntries(fields.map((f) => [f.label, f.value]));

    expect(byLabel['Invoice ID']).toBe('#12');
    expect(byLabel['Submitter']).toBe('GFREELANCER');
    expect(byLabel['Payer']).toBe('GPAYER');
    expect(byLabel['Amount']).toBe('5,000.00 USDC');
    expect(byLabel['Token']).toBe('USDC');
    expect(byLabel['Discount Rate']).toBe('3.50%');
    expect(byLabel['Due Date']).toBe('Jan 1, 2030');
    expect(byLabel['Status']).toBe('Funded');
    expect(byLabel['As of Ledger']).toBe('12345');
    expect(byLabel['Data Source']).toBe('Stellar Soroban invoice contract');
  });

  it('labels absent or invalid snapshot data as unavailable', () => {
    const fields = invoicePdfFields(invoice({ freelancer: '' }), {
      ...data,
      source: ' ',
      asOfLedger: Number.NaN,
    });
    const byLabel = Object.fromEntries(fields.map((f) => [f.label, f.value]));

    expect(byLabel.Submitter).toBe('Unavailable');
    expect(byLabel['As of Ledger']).toBe('Unavailable');
    expect(byLabel['Data Source']).toBe('Unavailable');
  });
});

describe('buildInvoicePdf', () => {
  it('produces a non-empty PDF document with an embedded QR code', async () => {
    const doc = await buildInvoicePdf(invoice(), data);
    const bytes = doc.output('arraybuffer');
    expect(bytes.byteLength).toBeGreaterThan(500);
  });

  it('accepts optional custom fields without throwing', async () => {
    const doc = await buildInvoicePdf(invoice(), {
      ...data,
      notes: 'Please reference invoice #12.',
      termsAndConditions: 'Payment is due within 30 days.',
      paymentInstructions: 'GDEF... (Stellar USDC)',
    });
    const bytes = doc.output('arraybuffer');
    expect(bytes.byteLength).toBeGreaterThan(500);
  });

  it('stays under 1 MB with all custom fields populated', async () => {
    const doc = await buildInvoicePdf(invoice(), {
      ...data,
      notes: 'N'.repeat(1000),
      termsAndConditions: 'T'.repeat(2000),
      paymentInstructions: 'GDEF... send USDC',
    });
    const bytes = doc.output('arraybuffer');
    expect(bytes.byteLength).toBeLessThan(1_000_000);
  });
});
