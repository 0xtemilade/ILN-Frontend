import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  FREELANCER,
  INVOICE_CONTRACT,
  LATEST_LEDGER,
  LP,
  PAYER,
  USDC,
  installMoneyFlowStubs,
  signedCall,
} from './support/money-flow-fixture';

// A service worker (PWA or MSW) would answer requests before `page.route` sees them.
test.use({ serviceWorkers: 'block' });
test.slow();

const INVOICE_ID = 7n;
const AMOUNT = 1_234_560_000n; // 1,234.56 USDC
const invoice = (status: 'Pending' | 'Funded') => ({ id: INVOICE_ID, status, amount: AMOUNT });

async function openInvoice(page: Page) {
  await page.goto(`/i/${INVOICE_ID}`);
  await expect(page.getByRole('heading', { name: `Invoice #${INVOICE_ID}` })).toBeVisible();
}

/** Every flow passes through the in-app payload preview before the wallet. */
async function signInPreview(page: Page) {
  const preview = page.getByRole('dialog', { name: 'Transaction Preview' });
  await expect(preview).toBeVisible();
  await expect(preview.getByText('Suspicious transaction pattern detected')).toHaveCount(0);
  await preview.getByRole('button', { name: 'Sign Transaction' }).click();
}

function localDateInput(daysFromNow: number) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  date.setHours(0, 0, 0, 0);
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    value: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    seconds: BigInt(date.getTime() / 1000),
  };
}

test.describe('Money flows hand the wallet the exact payload', () => {
  test('submit', async ({ page }) => {
    const dueDate = localDateInput(30);
    await installMoneyFlowStubs(page, { wallet: FREELANCER });
    await page.goto('/submit');

    await page.getByPlaceholder('G...').fill(PAYER);
    await page.getByPlaceholder('5000.00').first().fill('1234.56');
    await page.getByLabel('Due date').first().fill(dueDate.value);
    await page.getByRole('button', { name: /^continue$/i }).click();
    await page.getByRole('button', { name: /^continue$/i }).click();
    await page.getByRole('button', { name: /^submit invoice$/i }).click();
    await signInPreview(page);

    expect(await signedCall(page)).toEqual({
      contract: INVOICE_CONTRACT,
      functionName: 'submit_invoice',
      args: [
        ['address', FREELANCER],
        ['address', PAYER],
        ['i128', AMOUNT],
        ['u64', dueDate.seconds],
        ['u32', 300],
        ['address', USDC],
        ['vec', ['None']],
      ],
    });
  });

  test('approve', async ({ page }) => {
    await installMoneyFlowStubs(page, { wallet: LP, invoice: invoice('Pending'), allowance: 0n });
    await openInvoice(page);

    await page.getByRole('button', { name: 'Fund', exact: true }).click();
    await page.getByRole('button', { name: 'Approve USDC' }).click();
    await signInPreview(page);

    expect(await signedCall(page)).toEqual({
      contract: USDC,
      functionName: 'approve',
      args: [
        ['address', LP],
        ['address', INVOICE_CONTRACT],
        ['i128', AMOUNT],
        ['u32', LATEST_LEDGER + 20_000],
      ],
    });
  });

  test('fund', async ({ page }) => {
    await installMoneyFlowStubs(page, {
      wallet: LP,
      invoice: invoice('Pending'),
      allowance: AMOUNT,
    });
    await openInvoice(page);

    await page.getByRole('button', { name: 'Fund', exact: true }).click();
    await page.getByRole('button', { name: 'Fund Invoice', exact: true }).click();
    await signInPreview(page);

    expect(await signedCall(page)).toEqual({
      contract: INVOICE_CONTRACT,
      functionName: 'fund_invoice',
      args: [
        ['address', LP],
        ['u64', INVOICE_ID],
        ['i128', AMOUNT],
        ['bool', false],
      ],
    });
  });

  test('mark paid', async ({ page }) => {
    await installMoneyFlowStubs(page, { wallet: PAYER, invoice: invoice('Funded') });
    await openInvoice(page);

    await page.getByRole('button', { name: 'Mark Paid' }).click();
    await page.getByRole('button', { name: 'Confirm Payment' }).click();
    await signInPreview(page);

    expect(await signedCall(page)).toEqual({
      contract: INVOICE_CONTRACT,
      functionName: 'mark_paid',
      args: [
        ['u64', INVOICE_ID],
        ['i128', AMOUNT],
      ],
    });
  });

  test('dispute', async ({ page }) => {
    const evidence = 'Goods were never delivered.';
    await installMoneyFlowStubs(page, { wallet: PAYER, invoice: invoice('Funded') });
    await openInvoice(page);

    await page.getByRole('button', { name: 'Raise Dispute' }).click();
    await page.getByLabel('Evidence description').fill(evidence);
    await page.getByRole('button', { name: 'Submit Dispute' }).click();
    await signInPreview(page);

    expect(await signedCall(page)).toEqual({
      contract: INVOICE_CONTRACT,
      functionName: 'dispute_invoice',
      args: [
        ['u64', INVOICE_ID],
        ['bytes', createHash('sha256').update(evidence).digest()],
      ],
    });
  });

  test('cancel', async ({ page }) => {
    await installMoneyFlowStubs(page, { wallet: FREELANCER, invoice: invoice('Pending') });
    await openInvoice(page);

    await page.getByRole('button', { name: 'Cancel Invoice' }).click();
    await page.getByRole('button', { name: 'Confirm Cancel' }).click();
    await signInPreview(page);

    expect(await signedCall(page)).toEqual({
      contract: INVOICE_CONTRACT,
      functionName: 'cancel_invoice',
      args: [['u64', INVOICE_ID]],
    });
  });
});
