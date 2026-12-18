import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import {
  FIXTURE_PAYER,
  FIXTURE_WALLET,
  installSorobanRpcFixture,
} from './support/soroban-rpc-fixture';

async function waitForHydration(page: Page) {
  await page.waitForFunction(
    () => {
      const nav = document.querySelector('nav');
      return nav && Object.keys(nav).some((k) => k.startsWith('__reactFiber'));
    },
    { timeout: 15000 }
  );
}

const pagesToScreenshot = [
  { name: 'home', path: '/' },
  { name: 'marketplace', path: '/marketplace' },
  { name: 'submit', path: '/submit' },
  { name: 'dashboard', path: '/dashboard' },
  { name: 'governance', path: '/governance' },
  { name: 'governance-new', path: '/governance/new' },
  { name: 'invoices', path: '/invoices' },
  { name: 'invoices-batch', path: '/invoices/batch' },
  { name: 'stats', path: '/stats' },
  { name: 'tokens', path: '/tokens' },
  { name: 'wallet', path: '/' },
];

async function screenshotPage(page: Page, testInfo: TestInfo, name: string) {
  await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath(`${testInfo.project.name}-${name}.png`),
  });
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(2);
}

async function expectTouchTargets(page: Page) {
  const tooSmall = await page
    .locator(
      'button:visible, a:visible, input:visible, select:visible, textarea:visible, [role="button"]:visible'
    )
    .evaluateAll((elements) =>
      elements
        .map((element) => {
          const rect = element.getBoundingClientRect();
          const label =
            element.getAttribute('aria-label') ||
            element.textContent?.trim().substring(0, 30) ||
            element.getAttribute('placeholder') ||
            element.getAttribute('role') ||
            element.tagName;
          const computedStyle = window.getComputedStyle(element);
          const isHidden =
            computedStyle.display === 'none' ||
            computedStyle.visibility === 'hidden' ||
            computedStyle.opacity === '0';
          // Visually-hidden-until-focused elements (e.g. Tailwind's `sr-only`
          // skip links) are intentionally ~1px until keyboard focus reveals
          // them at full size, so they're not real touch targets in this state.
          const isScreenReaderOnly = element.classList.contains('sr-only');
          // Next.js dev-mode overlay controls (dev tools, issues badge) never
          // ship to production and shouldn't be audited as app UI.
          const isDevOverlay = Boolean(
            element.closest(
              '[data-nextjs-dev-tools-button], [data-issues-open], [data-issues-collapse]'
            )
          );
          return {
            label,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            tagName: element.tagName,
            isHidden: isHidden || isScreenReaderOnly || isDevOverlay,
            display: computedStyle.display,
            visibility: computedStyle.visibility,
          };
        })
        .filter((target) => !target.isHidden && (target.width < 44 || target.height < 44))
    );

  if (tooSmall.length > 0) {
    console.error('Touch target violations found:', JSON.stringify(tooSmall, null, 2));
  }

  expect(tooSmall).toEqual([]);
}

/**
 * Opens the mobile navigation and then the wallet-connection modal, returning
 * a locator scoped to the modal dialog. The sticky "mainnet is live" banner is
 * dismissed first (its real dismiss button), otherwise it intercepts pointer
 * events over the nav toggle exactly like it would for a real user.
 */
async function dismissMainnetBanner(page: Page) {
  const dismiss = page.getByLabel('Dismiss announcement');
  if (await dismiss.isVisible()) {
    await dismiss.click();
    await expect(dismiss).toBeHidden({ timeout: 5000 });
  }
}

async function openWalletModal(page: Page): Promise<Locator> {
  await page.goto('/', { waitUntil: 'networkidle' });
  await waitForHydration(page);
  await dismissMainnetBanner(page);
  await page
    .getByLabel(/navigation menu/i)
    .first()
    .click({ force: true });
  await expect(page.locator('#mobile-navigation')).toBeVisible({ timeout: 15000 });
  await page
    .locator('#mobile-navigation')
    .getByRole('button', { name: /connect wallet/i })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: /select a wallet/i });
  await expect(dialog).toBeVisible({ timeout: 10000 });
  return dialog;
}

/** Asserts every visible interactive element inside the wallet modal is ≥ 44×44 px (WCAG AA). */
async function expectWalletModalTouchTargets(dialog: Locator) {
  const violations = await dialog
    .locator('button:visible, a:visible, input:visible, [role="button"]:visible')
    .evaluateAll((elements) =>
      elements
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            label:
              element.getAttribute('aria-label') ||
              element.textContent?.trim().substring(0, 30) ||
              element.tagName,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        })
        .filter((target) => target.width < 44 || target.height < 44)
    );

  if (violations.length > 0) {
    console.error('Wallet modal touch target violations:', JSON.stringify(violations, null, 2));
  }

  expect(violations).toEqual([]);
}

function futureDateInput(daysFromNow: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function seedWalletConnectSession(page: Page, address: string) {
  await page.addInitScript((addr: string) => {
    localStorage.setItem('iln_wallet_provider', 'walletconnect');
    localStorage.setItem(
      'iln_walletconnect_session',
      JSON.stringify({ topic: 'e2e-mobile-wallet', address: addr, network: 'TESTNET' })
    );
  }, address);
}

async function installFreighterNetworkBridge(page: Page, address: string) {
  await page.addInitScript((addr: string) => {
    const bridgeWindow = window as unknown as { __freighterSignRequests?: number };
    bridgeWindow.__freighterSignRequests = 0;

    const handleRequest = (event: MessageEvent) => {
      const payload = event.data;
      if (!payload || payload.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;

      const response: Record<string, unknown> = {
        source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE',
        messagedId: payload.messageId,
      };

      switch (payload.type) {
        case 'REQUEST_CONNECTION_STATUS':
          Object.assign(response, { isConnected: true });
          break;
        case 'REQUEST_ALLOWED_STATUS':
          Object.assign(response, { isAllowed: true });
          break;
        case 'REQUEST_PUBLIC_KEY':
          Object.assign(response, { publicKey: addr });
          break;
        case 'REQUEST_NETWORK':
          Object.assign(response, {
            network: 'TESTNET',
            networkPassphrase: 'Test SDF Network ; September 2015',
          });
          break;
        case 'REQUEST_NETWORK_DETAILS':
          Object.assign(response, {
            networkDetails: {
              network: 'TESTNET',
              networkName: 'Testnet',
              networkUrl: 'https://soroban-testnet.stellar.org',
              networkPassphrase: 'Test SDF Network ; September 2015',
            },
          });
          break;
        case 'SUBMIT_TRANSACTION':
          bridgeWindow.__freighterSignRequests = (bridgeWindow.__freighterSignRequests ?? 0) + 1;
          Object.assign(response, {
            signedTransaction: payload.transactionXdr ?? 'AAAA',
            signerAddress: addr,
          });
          break;
        default:
          return;
      }

      window.postMessage(response, window.location.origin);
    };

    window.freighter = true;
    window.addEventListener('message', handleRequest);
  }, address);
}

test.describe('mobile responsive layout', () => {
  test.slow(); // Increases timeout for all tests in this describe
  test('navigation menu collapses and expands', async ({ page }, testInfo) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await waitForHydration(page);
    await dismissMainnetBanner(page);
    await page
      .getByLabel(/navigation menu/i)
      .first()
      .click();
    await expect(page.locator('#mobile-navigation')).toBeVisible({ timeout: 15000 });
    await expect(
      page.locator('#mobile-navigation').getByRole('link', { name: /dashboard/i })
    ).toBeVisible();
    await page.getByLabel('Close navigation menu').click();
    await expect(page.locator('#mobile-navigation')).toBeHidden({ timeout: 10000 });
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'navigation');
  });

  test('marketplace layout fits mobile cards or empty state', async ({ page }, testInfo) => {
    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /invoice marketplace/i })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'marketplace');
  });

  test('invoice form remains usable on mobile', async ({ page }, testInfo) => {
    await page.goto('/submit', { waitUntil: 'domcontentloaded' });
    await expect(page.getByPlaceholder('G...')).toBeVisible();
    await expect(page.getByPlaceholder('5000.00').first()).toBeVisible();
    await expect(page.getByLabel('Due date').first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'invoice-form');
  });

  test('dashboard table stays horizontally scrollable', async ({ page }, testInfo) => {
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    const tableScroller = page.locator('.overflow-x-auto').first();
    await expect(tableScroller).toBeVisible();
    await expect(tableScroller).toHaveCSS('overflow-x', 'auto');
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'dashboard-table');
  });

  test.describe('wallet connection modal mobile interaction', () => {
    test.slow();

    test('wallet connection modal opens from mobile menu', async ({ page }, testInfo) => {
      const dialog = await openWalletModal(page);
      // Real touch targets (not just presence): Freighter + WalletConnect entry
      // points, plus the close affordance.
      await expect(dialog.getByRole('button', { name: /freighter/i })).toBeVisible();
      await expect(dialog.getByRole('button', { name: /walletconnect/i })).toBeVisible();
      await expectWalletModalTouchTargets(dialog);
      await expectNoHorizontalOverflow(page);
      await screenshotPage(page, testInfo, 'wallet-modal');
      // The modal must be dismissible on touch.
      await dialog.getByRole('button', { name: /close/i }).click();
      await expect(dialog).toBeHidden({ timeout: 10000 });
    });

    test('wallet modal touch targets meet 44x44 WCAG AA minimum on both viewports', async ({
      page,
    }) => {
      const dialog = await openWalletModal(page);
      await expectWalletModalTouchTargets(dialog);
      await expectNoHorizontalOverflow(page);
    });

    test('wallet connect shows QR pairing code when a persisted walletconnect choice awaits pairing', async ({
      page,
    }, testInfo) => {
      // Simulate a user who previously chose WalletConnect but has no live
      // session yet (storage key from src/utils/walletStorage.ts). The app's
      // silent-reconnect logic leaves them unconnected with the provider
      // recorded, so opening the modal lands directly on the QR-pairing view.
      await page.addInitScript(() => {
        localStorage.setItem('iln_wallet_provider', 'walletconnect');
        localStorage.removeItem('iln_walletconnect_session');
      });
      await page.goto('/', { waitUntil: 'networkidle' });
      await waitForHydration(page);
      await dismissMainnetBanner(page);
      await page
        .getByLabel(/navigation menu/i)
        .first()
        .click({ force: true });
      await expect(page.locator('#mobile-navigation')).toBeVisible({ timeout: 15000 });
      await page
        .locator('#mobile-navigation')
        .getByRole('button', { name: /connect wallet/i })
        .first()
        .click();
      const dialog = page.getByRole('dialog', { name: /select a wallet/i });
      await expect(dialog).toBeVisible({ timeout: 10000 });
      await expect(dialog.getByText(/scan with a walletconnect wallet/i)).toBeVisible();
      // QRCodeSVG renders a real <svg>; verify it is actually laid out at a
      // scannable size rather than an empty placeholder.
      const qr = dialog.locator('svg');
      await expect(qr).toBeVisible();
      const qrBox = await qr.boundingBox();
      expect(qrBox).not.toBeNull();
      expect(qrBox!.width).toBeGreaterThanOrEqual(120);
      expect(qrBox!.height).toBeGreaterThanOrEqual(120);
      await expectWalletModalTouchTargets(dialog);
      await expectNoHorizontalOverflow(page);
      await screenshotPage(page, testInfo, 'wallet-modal-qr');
    });
  });

  test.describe('mobile wallet and transaction journeys (#1340)', () => {
    test.slow();

    test('reconnect: persisted session restores, disconnect clears, and reconnect needs explicit pairing', async ({
      page,
    }) => {
      const openMobileMenu = async () => {
        await page
          .getByLabel(/navigation menu/i)
          .first()
          .click({ force: true });
        await expect(page.locator('#mobile-navigation')).toBeVisible({ timeout: 15000 });
      };
      const connectedWalletButton = page.locator(
        `#mobile-navigation button[title="${FIXTURE_WALLET}"]`
      );

      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      await dismissMainnetBanner(page);

      // Persist a WalletConnect session, then reload to exercise reconnect.
      await page.evaluate((address) => {
        localStorage.setItem('iln_wallet_provider', 'walletconnect');
        localStorage.setItem(
          'iln_walletconnect_session',
          JSON.stringify({ topic: 'e2e-mobile-reconnect', address, network: 'TESTNET' })
        );
      }, FIXTURE_WALLET);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      await dismissMainnetBanner(page);

      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('iln_wallet_address')))
        .toBe(FIXTURE_WALLET);
      await openMobileMenu();
      await expect(connectedWalletButton).toBeVisible({ timeout: 10000 });

      // Repeated reconnect after another reload must remain stable.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      await dismissMainnetBanner(page);
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('iln_wallet_address')))
        .toBe(FIXTURE_WALLET);
      await openMobileMenu();
      await expect(connectedWalletButton).toBeVisible({ timeout: 10000 });

      // Disconnect clears the persisted session and provider choice.
      await connectedWalletButton.click();
      await page.getByRole('button', { name: /^disconnect$/i }).click();
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('iln_wallet_address')))
        .toBeNull();
      expect(await page.evaluate(() => localStorage.getItem('iln_walletconnect_session'))).toBeNull();
      expect(await page.evaluate(() => localStorage.getItem('iln_wallet_provider'))).toBeNull();

      // Reload must not restore the previous session.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      await dismissMainnetBanner(page);
      await openMobileMenu();
      const connectButton = page
        .locator('#mobile-navigation')
        .getByRole('button', { name: /connect wallet/i });
      await expect(connectButton).toBeVisible({ timeout: 10000 });
      expect(await page.evaluate(() => localStorage.getItem('iln_wallet_address'))).toBeNull();

      // Explicit reconnect requires choosing a provider; WalletConnect shows pairing QR.
      await connectButton.click();
      const dialog = page.getByRole('dialog', { name: /select a wallet/i });
      await expect(dialog).toBeVisible({ timeout: 10000 });
      await dialog.getByRole('button', { name: /walletconnect/i }).click();
      await expect(dialog.getByText(/scan with a walletconnect wallet/i)).toBeVisible();
      const qr = dialog.locator('svg');
      await expect(qr).toBeVisible();
      const qrBox = await qr.boundingBox();
      expect(qrBox?.width ?? 0).toBeGreaterThanOrEqual(120);
    });

    test('signing: preview gates signing and mobile confirm uses the WalletConnect signer', async ({
      page,
    }) => {
      let sendCount = 0;
      let sentXdr = '';

      await installSorobanRpcFixture(page, {
        walletAddress: FIXTURE_WALLET,
        onSendTransaction: (transactionXdr) => {
          sendCount += 1;
          sentXdr = transactionXdr;
        },
      });
      await seedWalletConnectSession(page, FIXTURE_WALLET);
      await installFreighterNetworkBridge(page, FIXTURE_WALLET);

      await page.goto('/freelancer', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      await dismissMainnetBanner(page);

      const payerInput = page.locator('#field-payer');
      await expect(payerInput).toBeVisible({ timeout: 15000 });
      await payerInput.fill(FIXTURE_PAYER);
      await page.locator('#field-amount').fill('25');
      await page.locator('#field-due-date').fill(futureDateInput(30));
      await page.locator('#field-discount').fill('3');

      const submitButton = page.locator('#submit-invoice-btn');
      await expect(submitButton).toBeEnabled();
      await submitButton.click();

      const preview = page.getByRole('dialog', { name: 'Transaction Preview' });
      await expect(preview).toBeVisible({ timeout: 15000 });
      await expect(preview.getByRole('button', { name: /sign transaction/i })).toBeVisible();

      // Interrupted first attempt: Escape closes the preview, keeps form input,
      // and must not sign or broadcast anything.
      await page.keyboard.press('Escape');
      await expect(preview).toBeHidden({ timeout: 10000 });
      await expect(payerInput).toHaveValue(FIXTURE_PAYER);
      await expect(submitButton).toBeEnabled({ timeout: 10000 });
      expect(sendCount).toBe(0);

      // Confirmed second attempt: signs through WalletConnect and broadcasts.
      await submitButton.click();
      await expect(preview).toBeVisible({ timeout: 15000 });
      const signButton = preview.getByRole('button', { name: /sign transaction/i });
      await signButton.focus();
      await page.keyboard.press('Enter');
      await expect(preview).toBeHidden({ timeout: 10000 });
      await expect.poll(() => sendCount, { timeout: 20000 }).toBeGreaterThan(0);
      expect(sentXdr.length).toBeGreaterThan(20);

      // The WalletConnect path must not fall through to Freighter signing.
      const freighterSignRequests = await page.evaluate(
        () =>
          (window as unknown as { __freighterSignRequests?: number }).__freighterSignRequests ?? 0
      );
      expect(freighterSignRequests).toBe(0);
      await expectNoHorizontalOverflow(page);
    });

    test('timeout: mobile reload preserves the pending hash and avoids blind resubmit', async ({
      page,
    }) => {
      const pendingKey = 'iln_pending_transactions_v1';
      const timedOutHash =
        'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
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
          localStorage.setItem(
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
        },
        { key: pendingKey, hash: timedOutHash }
      );

      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForHydration(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForHydration(page);

      const stored = await page.evaluate((key) => {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : [];
      }, pendingKey);

      expect(stored).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ hash: timedOutHash, label: 'fund_invoice:42' }),
        ])
      );
      expect(sendTxCount).toBe(0);
      await expect(
        page.getByRole('button', {
          name: /retry transaction|resubmit transaction|try submitting again/i,
        })
      ).toHaveCount(0);
      await expect(page.locator('main')).toBeVisible();
    });
  });

  test('governance page layout remains responsive', async ({ page }, testInfo) => {
    await page.goto('/governance', { waitUntil: 'domcontentloaded' });
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'governance');
  });

  test('governance new proposal form is mobile-friendly', async ({ page }, testInfo) => {
    await page.goto('/governance/new', { waitUntil: 'domcontentloaded' });
    // Verify form elements are visible and properly sized
    const formInputs = page.locator(
      'main input:visible, main textarea:visible, main select:visible'
    );
    await expect(formInputs.first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'governance-new');
  });

  test('invoices list page stays responsive', async ({ page }, testInfo) => {
    await page.goto('/invoices', { waitUntil: 'domcontentloaded' });
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'invoices');
  });

  test('invoices batch form remains usable on mobile', async ({ page }, testInfo) => {
    await page.goto('/invoices/batch', { waitUntil: 'domcontentloaded' });
    // Batch submission requires a connected wallet; with no wallet connected
    // (the default in this mocked E2E environment) the page shows a connect
    // prompt instead of the form, matching the app's real behavior.
    await expect(page.getByRole('button', { name: /connect wallet/i })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'invoices-batch');
  });

  test('stats dashboard displays correctly on mobile', async ({ page }, testInfo) => {
    await page.goto('/stats', { waitUntil: 'domcontentloaded' });
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'stats');
  });

  test('tokens page layout is mobile responsive', async ({ page }, testInfo) => {
    await page.goto('/tokens', { waitUntil: 'domcontentloaded' });
    // Verify token list or table is visible
    const mainContent = page.locator('main');
    await expect(mainContent).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectTouchTargets(page);
    await screenshotPage(page, testInfo, 'tokens');
  });

  for (const target of pagesToScreenshot) {
    test(`captures ${target.name} screenshot artifact`, async ({ page }, testInfo) => {
      await page.goto(target.path, { waitUntil: 'domcontentloaded' });
      if (target.name === 'wallet') {
        await waitForHydration(page);
        await dismissMainnetBanner(page);
        await page
          .getByLabel(/navigation menu/i)
          .first()
          .click({ force: true });
        await expect(page.locator('#mobile-navigation')).toBeVisible({ timeout: 15000 });
      }
      await screenshotPage(page, testInfo, target.name);
    });
  }
});
