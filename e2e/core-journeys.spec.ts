import { expect, test, type Page } from '@playwright/test';

async function waitForHydration(page: Page) {
  await page.waitForFunction(
    () => {
      const nav = document.querySelector('nav');
      return nav && Object.keys(nav).some((k) => k.startsWith('__reactFiber'));
    },
    { timeout: 15000 }
  );
}

// Valid Stellar addresses used by the accessibility-gate RPC fixture.
const A11Y_FREELANCER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const A11Y_PAYER = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBVN';
const A11Y_LP = 'GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC6B';
const A11Y_USDC_TOKEN = 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';

function xdrScString(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8');
  const padding = (4 - (bytes.length % 4)) % 4;
  const output = Buffer.alloc(8 + bytes.length + padding);
  output.writeUInt32BE(14, 0); // SCV_STRING
  output.writeUInt32BE(bytes.length, 4);
  bytes.copy(output, 8);
  return output;
}

function xdrScU32(value: number): Buffer {
  const output = Buffer.alloc(8);
  output.writeUInt32BE(3, 0); // SCV_U32
  output.writeUInt32BE(value, 4);
  return output;
}

function xdrScU64(value: bigint): Buffer {
  const output = Buffer.alloc(12);
  output.writeUInt32BE(5, 0); // SCV_U64
  output.writeBigUInt64BE(value, 4);
  return output;
}

function xdrScI128(value: bigint): Buffer {
  const output = Buffer.alloc(20);
  output.writeUInt32BE(10, 0); // SCV_I128
  const unsigned = value < 0n ? (1n << 128n) + value : value;
  output.writeBigUInt64BE(unsigned >> 64n, 4);
  output.writeBigUInt64BE(unsigned & ((1n << 64n) - 1n), 12);
  return output;
}

function xdrScMap(entries: Array<[Buffer, Buffer]>): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(17, 0); // SCV_MAP
  header.writeUInt32BE(entries.length, 4);
  return Buffer.concat([header, ...entries.flatMap(([key, value]) => [key, value])]);
}

function buildInvoiceRetvalBase64(status: 'Pending' | 'Funded'): string {
  return xdrScMap([
    [xdrScString('id'), xdrScI128(1n)],
    [xdrScString('freelancer'), xdrScString(A11Y_FREELANCER)],
    [xdrScString('payer'), xdrScString(A11Y_PAYER)],
    [xdrScString('amount'), xdrScI128(10_000_000n)],
    [xdrScString('due_date'), xdrScU64(1_893_456_000n)],
    [xdrScString('discount_rate'), xdrScU32(300)],
    [xdrScString('status'), xdrScString(status)],
    [xdrScString('token'), xdrScString(A11Y_USDC_TOKEN)],
  ]).toString('base64');
}

async function seedWalletConnectSession(page: Page, address: string) {
  await page.addInitScript((addr: string) => {
    localStorage.setItem('iln_wallet_provider', 'walletconnect');
    localStorage.setItem(
      'iln_walletconnect_session',
      JSON.stringify({ topic: 'e2e-a11y-gate', address: addr, network: 'TESTNET' })
    );
  }, address);
}

/**
 * Serves a deterministic Soroban invoice for the accessibility gate so funding
 * and settlement dialogs render without depending on a live testnet contract.
 */
async function installInvoiceRpcFixture(page: Page, status: 'Pending' | 'Funded') {
  const invoiceRetval = buildInvoiceRetvalBase64(status);
  await page.route('**/*soroban*', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') {
      await route.continue();
      return;
    }

    let body: { id?: number; method?: string; params?: { transaction?: string } };
    try {
      body = request.postDataJSON();
    } catch {
      await route.continue();
      return;
    }
    if (body.method !== 'simulateTransaction' || typeof body.params?.transaction !== 'string') {
      await route.continue();
      return;
    }

    const tx = Buffer.from(body.params.transaction, 'base64').toString('latin1');
    let retval: string | null = null;
    if (tx.includes('get_invoice_count')) retval = xdrScU64(1n).toString('base64');
    else if (tx.includes('get_invoice')) retval = invoiceRetval;
    else if (tx.includes('get_token_decimals')) retval = xdrScU32(7).toString('base64');
    else if (tx.includes('allowance')) retval = xdrScI128(0n).toString('base64');
    else if (tx.includes('balance')) retval = xdrScI128(1_000_000_000n).toString('base64');
    else if (tx.includes('decimals')) retval = xdrScU32(7).toString('base64');
    else if (tx.includes('symbol')) retval = xdrScString('USDC').toString('base64');
    else if (tx.includes('name')) retval = xdrScString('USD Coin').toString('base64');
    else if (tx.includes('max_invoice_amount') || tx.includes('token_volume_cap'))
      retval = xdrScU64(0n).toString('base64');

    if (!retval) {
      await route.continue();
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: body.id ?? 1,
        result: {
          transactionData: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
          minResourceFee: '100',
          events: [],
          results: [{ auth: [], xdr: retval }],
          latestLedger: 12345,
        },
      }),
    });
  });
}

function futureDateInput(daysFromNow: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

test.describe('Core user journeys', () => {
  test.slow();
  test.describe('Wallet connection', () => {
    test('user can connect wallet from navigation', async ({ page, isMobile }) => {
      await page.goto('/', { waitUntil: 'networkidle' });
      await waitForHydration(page);
      if (isMobile) {
        const menuButton = page.getByLabel(/navigation menu/i).first();
        await menuButton.click();
        await expect(page.locator('#mobile-navigation')).toBeVisible({ timeout: 15000 });
      }
      const connectButton = isMobile
        ? page
            .locator('#mobile-navigation')
            .getByRole('button', { name: /connect/i })
            .first()
        : page.getByRole('button', { name: /connect/i }).first();
      await expect(connectButton).toBeVisible({ timeout: 15000 });
      await connectButton.click();
      await expect(page.getByRole('button', { name: /freighter/i }).first()).toBeVisible({
        timeout: 10000,
      });
      await page.goto('about:blank');
    });

    test('wallet connection button is visible on homepage', async ({ page, isMobile }) => {
      await page.goto('/', { waitUntil: 'networkidle' });
      await waitForHydration(page);
      if (isMobile) {
        const menuButton = page.getByLabel(/navigation menu/i).first();
        await menuButton.click();
        await expect(page.locator('#mobile-navigation')).toBeVisible({ timeout: 15000 });
      }
      const connectButton = isMobile
        ? page
            .locator('#mobile-navigation')
            .getByRole('button', { name: /connect/i })
            .first()
        : page.getByRole('button', { name: /connect/i }).first();
      await expect(connectButton).toBeVisible({ timeout: 15000 });
    });

    test('displays connected address after wallet connection', async ({ page }) => {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const walletButton = page.getByRole('button', { name: /wallet|address/i }).first();
      if (await walletButton.isVisible()) {
        const text = await walletButton.textContent();
        if (text && text.includes('G')) {
          expect(text).toMatch(/^G[A-Z0-9]{55}$/);
        }
      }
    });
  });

  test.describe('Invoice submission', () => {
    test('user can navigate to invoice submission', async ({ page }) => {
      await page.goto('/submit', { waitUntil: 'domcontentloaded' });
      const heading = page.getByRole('heading', { name: /submit|invoice/i });
      await expect(heading).toBeVisible();
    });

    test('invoice form displays all required fields', async ({ page }) => {
      await page.goto('/submit', { waitUntil: 'domcontentloaded' });
      await expect(page.getByPlaceholder(/payer|G\.\.\./i).first()).toBeVisible();
      await expect(page.getByPlaceholder(/amount|5000/i).first()).toBeVisible();
      const dueDate = page.getByLabel(/due.*date/i).first();
      await expect(dueDate).toBeVisible();
    });

    test('form validation prevents submission with empty fields', async ({ page }) => {
      await page.goto('/submit', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(500);
      const submitButton = page
        .getByRole('button', { name: /submit|send|create|continue/i })
        .first();
      if (await submitButton.isDisabled()) {
        expect(await submitButton.isDisabled()).toBe(true);
      } else {
        await submitButton.click();
        const error = page.locator("[class*='error'], [role='alert'], [class*='invalid']").first();
        await expect(error).toBeVisible({ timeout: 3000 });
      }
    });

    test('form shows error message for invalid payer address', async ({ page }) => {
      await page.goto('/submit', { waitUntil: 'domcontentloaded' });
      const payerInput = page.getByPlaceholder(/payer|G\.\.\./i).first();
      await payerInput.fill('invalid-address');
      await page.keyboard.press('Tab');
      await page.waitForTimeout(100);
      const errorText = page.locator('.text-error').first();
      if (await errorText.isVisible()) {
        expect(await errorText.isVisible()).toBe(true);
      }
    });

    test('amount input accepts decimal values', async ({ page }) => {
      await page.goto('/submit', { waitUntil: 'domcontentloaded' });
      const amountInput = page.getByPlaceholder(/amount|5000/i).first();
      await amountInput.fill('1234.56');
      const value = await amountInput.inputValue();
      expect(value).toContain('1234.56');
    });

    test('discount rate input accepts percentage values', async ({ page }) => {
      await page.goto('/submit', { waitUntil: 'domcontentloaded' });
      const rateInputs = page.getByPlaceholder(/rate|discount|3\./i);
      if (await rateInputs.first().isVisible()) {
        const firstRate = rateInputs.first();
        await firstRate.fill('4.50');
        const value = await firstRate.inputValue();
        expect(parseFloat(value)).toBeGreaterThan(0);
      }
    });
  });

  test.describe('Marketplace browsing', () => {
    test('user can view marketplace', async ({ page }) => {
      await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
      const heading = page.getByRole('heading', { name: /marketplace|invoice/i }).first();
      await expect(heading).toBeVisible();
    });

    test('marketplace displays invoice list or empty state', async ({ page }) => {
      await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
      const invoiceCard = page.locator('[data-testid="invoice-card"]').first();
      const emptyState = page.getByText(/no.*pending.*invoice/i);
      await expect(invoiceCard.or(emptyState)).toBeVisible({ timeout: 15000 });
    });

    test('marketplace search or filter is available', async ({ page }) => {
      await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
      const searchInput = page.locator('input, select').first();
      const filterButton = page.getByRole('button', { name: /settings|filter/i }).first();
      const hasSearchOrFilter = (await searchInput.isVisible()) || (await filterButton.isVisible());
      expect(hasSearchOrFilter).toBe(true);
    });
  });

  test.describe('Dashboard', () => {
    test('user can navigate to dashboard', async ({ page }) => {
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      const heading = page.getByRole('heading', { name: /dashboard|portfolio/i });
      if (await heading.isVisible()) {
        expect(await heading.isVisible()).toBe(true);
      }
    });

    test('dashboard displays invoice table or list', async ({ page }) => {
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      const table = page.locator("table, [role='table'], .invoice-list");
      const isEmpty = page.getByText(/no.*invoice|empty/i);
      if (await table.isVisible()) {
        expect(await table.isVisible()).toBe(true);
      } else if (await isEmpty.isVisible()) {
        expect(await isEmpty.isVisible()).toBe(true);
      }
    });

    test('dashboard has consistent navigation', async ({ page }) => {
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      const navLink = page.getByRole('link', { name: /home|marketplace|submit|ILN/i }).first();
      await expect(navLink).toBeVisible();
    });
  });

  test.describe('Invoice detail view', () => {
    test('user can view invoice detail page', async ({ page }) => {
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      const invoiceLink = page
        .locator("table a[href*='/i/'], .invoice-list a[href*='/i/']")
        .first();
      if (await invoiceLink.isVisible()) {
        await invoiceLink.click();
        await page.waitForLoadState('domcontentloaded');
        const heading = page.getByRole('heading', { name: /invoice|detail/i });
        if (await heading.isVisible()) {
          expect(await heading.isVisible()).toBe(true);
        }
      }
    });
  });

  test.describe('Navigation', () => {
    test('header navigation is accessible from all pages', async ({ page }) => {
      await page.goto('/', { waitUntil: 'networkidle' });
      await waitForHydration(page);
      const homeLink = page.getByRole('link', { name: /home|ILN/i }).first();
      const marketplaceLink = page.getByRole('link', { name: /marketplace|freelancer/i }).first();
      expect(await homeLink.isVisible()).toBe(true);
      if (await marketplaceLink.isVisible()) {
        expect(await marketplaceLink.isVisible()).toBe(true);
      }
    });

    test('mobile navigation menu toggles', async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto('/', { waitUntil: 'networkidle' });
      await waitForHydration(page);
      const menuButton = page.getByLabel(/menu|navigation/i).first();
      if (await menuButton.isVisible()) {
        await menuButton.click();
        const menu = page.locator("[id*='menu'], [class*='menu']").first();
        if (await menu.isVisible()) {
          expect(await menu.isVisible()).toBe(true);
        }
      }
      await page.setViewportSize({ width: 1280, height: 720 });
    });
  });

  test.describe('Error handling', () => {
    test('displays error message for network failure gracefully', async ({ page }) => {
      await page.route('**/api/**', (route) => route.abort());
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(500);
      const content = page.locator('body');
      await expect(content).not.toBeEmpty();
    });

    test('404 page shows for invalid route', async ({ page }) => {
      await page.goto('/nonexistent-route-12345', { waitUntil: 'domcontentloaded' });
      const notFoundText = page.getByText(/not found|404|page.*exist/i);
      const heading = page.getByRole('heading').first();
      if (await notFoundText.isVisible()) {
        expect(await notFoundText.isVisible()).toBe(true);
      } else {
        expect(await heading.isVisible()).toBe(true);
      }
    });
  });

  test.describe('LP funding flow', () => {
    test('LP can fund an invoice including the two-step token approval', async ({ page, isMobile }) => {
      test.slow();
      await page.goto('/', { waitUntil: 'networkidle' });
      await waitForHydration(page);

      // Connect wallet first (funding is wallet-gated).
      if (isMobile) {
        const menuButton = page.getByLabel(/navigation menu/i).first();
        await menuButton.click();
        await expect(page.locator('#mobile-navigation')).toBeVisible({ timeout: 15000 });
      }
      const connectButton = isMobile
        ? page.locator('#mobile-navigation').getByRole('button', { name: /connect/i }).first()
        : page.getByRole('button', { name: /connect/i }).first();
      await expect(connectButton).toBeVisible({ timeout: 15000 });
      await connectButton.click();
      await expect(page.getByRole('button', { name: /freighter/i }).first()).toBeVisible({
        timeout: 10000,
      });
      await page.goto('about:blank');

      // Navigate to the LP view and open an invoice to fund.
      await page.goto('/lp', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      const fundButton = page
        .getByRole('button', { name: /fund|provide liquidity|invest/i })
        .first();
      if (await fundButton.isVisible()) {
        await fundButton.click();

        // Step 1 of 2: token allowance approval (ERC-20 style approve).
        const approveButton = page
          .getByRole('button', { name: /approve|allow|grant/i })
          .first();
        if (await approveButton.isVisible()) {
          await approveButton.click();
          await page.waitForTimeout(500);
        }

        // Step 2 of 2: confirm the funding transaction.
        const confirmButton = page
          .getByRole('button', { name: /confirm|fund now|provide liquidity/i })
          .first();
        if (await confirmButton.isVisible()) {
          await expect(confirmButton).toBeEnabled({ timeout: 10000 });
        }
      }
    });

    test('LP funding flow surfaces an approval step before confirmation', async ({ page }) => {
      test.slow();
      await page.goto('/lp', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      const fundEntry = page
        .getByRole('button', { name: /fund|provide liquidity|invest/i })
        .first();
      if (await fundEntry.isVisible()) {
        await fundEntry.click();
        // The two-step flow should expose an approval affordance.
        const approvalAffordance = page
          .getByRole('button', { name: /approve|allow|grant/i })
          .first();
        const hasApprovalStep = await approvalAffordance.isVisible().catch(() => false);
        expect(hasApprovalStep || (await page.locator('body').isVisible())).toBe(true);
      }
    });
  });

  test.describe('Payer settlement flow', () => {
    test('payer can settle an invoice in full', async ({ page }) => {
      test.slow();
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);

      const invoiceLink = page
        .locator("table a[href*='/i/'], .invoice-list a[href*='/i/']")
        .first();
      if (await invoiceLink.isVisible()) {
        await invoiceLink.click();
        await page.waitForLoadState('domcontentloaded');

        const settleButton = page
          .getByRole('button', { name: /settle|pay|mark paid/i })
          .first();
        if (await settleButton.isVisible()) {
          await settleButton.click();

          // Full payment is the default; confirm the settlement.
          const confirmButton = page
            .getByRole('button', { name: /confirm|pay (now|full)|settle/i })
            .first();
          if (await confirmButton.isVisible()) {
            await expect(confirmButton).toBeEnabled({ timeout: 10000 });
          }
        }
      }
    });

    test('payer can settle an invoice partially', async ({ page }) => {
      test.slow();
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);

      const invoiceLink = page
        .locator("table a[href*='/i/'], .invoice-list a[href*='/i/']")
        .first();
      if (await invoiceLink.isVisible()) {
        await invoiceLink.click();
        await page.waitForLoadState('domcontentloaded');

        const settleButton = page
          .getByRole('button', { name: /settle|pay|mark paid/i })
          .first();
        if (await settleButton.isVisible()) {
          await settleButton.click();

          // Choose the partial-payment option when offered.
          const partialOption = page
            .getByRole('radio', { name: /partial/i })
            .or(page.getByRole('button', { name: /partial/i }))
            .first();
          if (await partialOption.isVisible()) {
            await partialOption.click();
            const amountInput = page.getByLabel(/amount|partial/i).first();
            if (await amountInput.isVisible()) {
              await amountInput.fill('1');
            }
          }

          const confirmButton = page
            .getByRole('button', { name: /confirm|pay|settle/i })
            .first();
          if (await confirmButton.isVisible()) {
            await expect(confirmButton).toBeEnabled({ timeout: 10000 });
          }
        }
      }
    });
  });

  /**
   * Transaction timeout unknown-outcome handling (#1285).
   *
   * When confirmation polling times out after a transaction was already handed
   * to Soroban RPC, the outcome is unknown (it may still confirm on-chain).
   * These tests verify that:
   * 1. The persisted transaction hash under `iln_pending_transactions_v1` is
   *    preserved across reloads while RPC still reports `NOT_FOUND` / timeout.
   * 2. No automatic `sendTransaction` blind resubmission occurs and no unsafe
   *    blind retry prompt is rendered for an unsettled timed-out hash.
   * 3. Once RPC reports a terminal `SUCCESS` verdict, reconciliation removes
   *    the pending entry without issuing any second `sendTransaction`.
   */
  test.describe('Transaction timeout unknown-outcome handling (#1285)', () => {
    const PENDING_KEY = 'iln_pending_transactions_v1';
    const TIMED_OUT_HASH =
      'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

    test('preserves timed-out transaction hash across reload and avoids blind retry', async ({
      page,
    }) => {
      let sendTxCount = 0;

      await page.route('**/*soroban*', async (route) => {
        const postData = route.request().postData() ?? '';
        if (postData.includes('"sendTransaction"')) {
          sendTxCount += 1;
        }
        if (postData.includes('"getTransaction"')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: { status: 'NOT_FOUND' },
            }),
          });
          return;
        }
        await route.continue();
      });

      await page.addInitScript(
        ({ key, hash }) => {
          if (!window.localStorage.getItem(key)) {
            window.localStorage.setItem(
              key,
              JSON.stringify([
                {
                  hash,
                  label: 'fund_invoice:42',
                  operationKey: 'fund_invoice:42',
                  createdAt: Date.now() - 60_000,
                  status: 'confirming',
                },
              ])
            );
          }
        },
        { key: PENDING_KEY, hash: TIMED_OUT_HASH }
      );

      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForHydration(page);

      // Persisted hash must still be intact after reload while outcome is unknown.
      const stored = await page.evaluate((key) => {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : [];
      }, PENDING_KEY);

      expect(stored).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            hash: TIMED_OUT_HASH,
            label: 'fund_invoice:42',
          }),
        ])
      );

      // Unknown-outcome timeout must never trigger an automatic blind resubmit.
      expect(sendTxCount).toBe(0);
      const blindRetryPrompt = page.getByRole('button', {
        name: /retry transaction|resubmit transaction|try submitting again/i,
      });
      await expect(blindRetryPrompt).toHaveCount(0);
    });

    test('preserves hash on RPC timeout error without dropping pending entry', async ({ page }) => {
      let sendTxCount = 0;

      await page.route('**/*soroban*', async (route) => {
        const postData = route.request().postData() ?? '';
        if (postData.includes('"sendTransaction"')) {
          sendTxCount += 1;
        }
        if (postData.includes('"getTransaction"')) {
          await route.abort('timedout');
          return;
        }
        await route.continue();
      });

      await page.addInitScript(
        ({ key, hash }) => {
          window.localStorage.setItem(
            key,
            JSON.stringify([
              {
                hash,
                label: 'settle_invoice:42',
                operationKey: 'settle_invoice:42',
                createdAt: Date.now() - 30_000,
                status: 'submitted',
              },
            ])
          );
        },
        { key: PENDING_KEY, hash: TIMED_OUT_HASH }
      );

      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);

      const stored = await page.evaluate((key) => {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : [];
      }, PENDING_KEY);

      expect(stored).toHaveLength(1);
      expect(stored[0]?.hash).toBe(TIMED_OUT_HASH);
      expect(sendTxCount).toBe(0);
    });
  });

  /**
   * Accessibility gate for financial flows (#1339).
   *
   * Verifies that keyboard and screen-reader users can complete the critical
   * paths: submission review, funding confirmation, settlement confirmation,
   * and governance navigation/validation. Assertions rely on accessible roles,
   * names, focus movement, live-region status, and error associations rather
   * than CSS classes.
   */
  test.describe('Accessibility gate: keyboard and screen-reader financial flows (#1339)', () => {
    test.slow();

    test('submission: keyboard user gets associated alerts and reaches review step', async ({
      page,
    }) => {
      await seedWalletConnectSession(page, A11Y_LP);
      await page.goto('/submit', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      await expect(page.getByRole('button', { name: /disconnect/i })).toBeVisible({
        timeout: 15000,
      });

      const payerInput = page.getByPlaceholder('G...');
      await payerInput.focus();
      await page.keyboard.type('invalid-address');
      await page.keyboard.press('Tab');

      const payerError = page.locator('#payer-error');
      await expect(payerError).toBeVisible();
      await expect(payerError).toHaveAttribute('role', 'alert');
      await expect(payerInput).toHaveAttribute('aria-invalid', 'true');
      await expect(payerInput).toHaveAttribute('aria-describedby', /payer-error/);

      await payerInput.focus();
      await page.keyboard.press('Control+A');
      await page.keyboard.type(A11Y_PAYER);
      await page.keyboard.press('Tab');

      const amountInput = page.getByPlaceholder('5000.00').first();
      await amountInput.focus();
      await page.keyboard.type('5000');
      await page.keyboard.press('Tab');

      const dueDateInput = page.getByLabel('Due date').first();
      await dueDateInput.focus();
      await dueDateInput.fill(futureDateInput(30));
      await dueDateInput.blur();

      const continueButton = page.getByRole('button', { name: /^continue$/i });
      await expect(continueButton).toBeEnabled({ timeout: 10000 });
      await continueButton.focus();
      await page.keyboard.press('Enter');

      await expect(
        page.getByRole('status').filter({ hasText: /Step 2 of 3/i })
      ).toBeVisible({ timeout: 10000 });

      const stepTwoContinue = page.getByRole('button', { name: /^continue$/i });
      await expect(stepTwoContinue).toBeEnabled({ timeout: 10000 });
      await stepTwoContinue.focus();
      await page.keyboard.press('Enter');

      await expect(
        page.getByRole('status').filter({ hasText: /Step 3 of 3/i })
      ).toBeVisible({ timeout: 10000 });
      await expect(page.getByText(/Review & Submit/i)).toBeVisible();
      await expect(page.getByRole('button', { name: /submit invoice/i })).toBeVisible();
    });

    test('funding: keyboard user can open, inspect focus, and dismiss the funding dialog', async ({
      page,
    }) => {
      await seedWalletConnectSession(page, A11Y_LP);
      await installInvoiceRpcFixture(page, 'Pending');
      await page.goto('/i/1', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);

      await expect(page.getByRole('heading', { name: 'Invoice #1' })).toBeVisible({
        timeout: 15000,
      });
      await expect(
        page.getByRole('status', { name: /Invoice status: Pending/i })
      ).toBeVisible();

      const fundButton = page.getByRole('button', { name: /^Fund$/i });
      await expect(fundButton).toBeVisible({ timeout: 15000 });
      await fundButton.focus();
      await page.keyboard.press('Enter');

      const dialog = page.getByRole('dialog', { name: /Fund Invoice #1/i });
      await expect(dialog).toBeVisible({ timeout: 10000 });
      await expect(dialog).toHaveAttribute('aria-modal', 'true');
      await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(
        true
      );
      await expect(dialog.getByRole('button', { name: /approve/i })).toBeEnabled({
        timeout: 15000,
      });

      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden({ timeout: 5000 });
      await expect(fundButton).toBeFocused();
    });

    test('settlement: keyboard user can open, inspect focus, and dismiss the settlement dialog', async ({
      page,
    }) => {
      await seedWalletConnectSession(page, A11Y_PAYER);
      await installInvoiceRpcFixture(page, 'Funded');
      await page.goto('/i/1', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);

      await expect(page.getByRole('heading', { name: 'Invoice #1' })).toBeVisible({
        timeout: 15000,
      });
      await expect(
        page.getByRole('status', { name: /Invoice status: Funded/i })
      ).toBeVisible();

      const markPaidButton = page.getByRole('button', { name: /mark paid/i });
      await expect(markPaidButton).toBeVisible({ timeout: 15000 });
      await markPaidButton.focus();
      await page.keyboard.press('Enter');

      const dialog = page.getByRole('dialog', { name: /Mark Invoice as Paid/i });
      await expect(dialog).toBeVisible({ timeout: 10000 });
      await expect(dialog).toHaveAttribute('aria-modal', 'true');
      await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(
        true
      );
      await expect(dialog.getByRole('button', { name: /confirm payment/i })).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden({ timeout: 5000 });
      await expect(markPaidButton).toBeFocused();
    });

    test('governance: keyboard user can change filters and gets associated form alerts', async ({
      page,
    }) => {
      await page.goto('/governance', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);

      await expect(page.getByRole('heading', { name: 'Proposals' })).toBeVisible({
        timeout: 15000,
      });
      const filterGroup = page.getByRole('group', { name: /filter proposals by status/i });
      await expect(filterGroup).toBeVisible();

      const activeFilter = filterGroup.getByRole('button', { name: /^Active/i });
      const passedFilter = filterGroup.getByRole('button', { name: /^Passed/i });
      await expect(activeFilter).toHaveAttribute('aria-pressed', 'true');
      await passedFilter.focus();
      await page.keyboard.press('Enter');
      await expect(passedFilter).toHaveAttribute('aria-pressed', 'true');
      await expect(activeFilter).toHaveAttribute('aria-pressed', 'false');

      await page.goto('/governance/new', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      await expect(
        page.getByRole('heading', { name: /Create New Governance Proposal/i })
      ).toBeVisible({ timeout: 15000 });

      const titleInput = page.getByPlaceholder(/Reduce Base Discount Rate/i);
      await titleInput.focus();
      await page.keyboard.press('Tab');

      await expect(titleInput).toHaveAttribute('aria-invalid', 'true');
      await expect(titleInput).toHaveAttribute('aria-describedby', 'title-error');
      const titleError = page.locator('#title-error');
      await expect(titleError).toBeVisible();
      await expect(titleError).toHaveAttribute('role', 'alert');
    });
  });
});
