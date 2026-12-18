import type { Page } from '@playwright/test';

export const FIXTURE_WALLET = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
export const FIXTURE_PAYER = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBVN';
export const FIXTURE_LP = 'GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC6B';
export const FIXTURE_USDC_TOKEN = 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';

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
    [xdrScString('freelancer'), xdrScString(FIXTURE_WALLET)],
    [xdrScString('payer'), xdrScString(FIXTURE_PAYER)],
    [xdrScString('amount'), xdrScI128(10_000_000n)],
    [xdrScString('due_date'), xdrScU64(1_893_456_000n)],
    [xdrScString('discount_rate'), xdrScU32(300)],
    [xdrScString('status'), xdrScString(status)],
    [xdrScString('token'), xdrScString(FIXTURE_USDC_TOKEN)],
  ]).toString('base64');
}

interface RpcRequestBody {
  id?: number;
  method?: string;
  params?: { transaction?: string; address?: string };
}

export interface SorobanRpcFixtureOptions {
  invoiceStatus?: 'Pending' | 'Funded';
  walletAddress?: string;
  sendTransactionHash?: string;
  onSendTransaction?: (transactionXdr: string) => void;
}

/**
 * Deterministic Soroban JSON-RPC fixture for mobile wallet/transaction E2E
 * journeys. It answers health, account, simulation, send, and confirmation
 * calls locally so tests do not depend on a live testnet contract. The fixture
 * never simulates a confirmed transaction: `getTransaction` reports FAILED so
 * confirmation polling ends immediately without a blind resubmit.
 */
export async function installSorobanRpcFixture(
  page: Page,
  options: SorobanRpcFixtureOptions = {}
): Promise<void> {
  const invoiceRetval = buildInvoiceRetvalBase64(options.invoiceStatus ?? 'Pending');
  const walletAddress = options.walletAddress ?? FIXTURE_WALLET;
  const sendHash = options.sendTransactionHash ?? 'e2e-fixture-hash';

  await page.route('**/*soroban*', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') {
      await route.continue();
      return;
    }

    let body: RpcRequestBody;
    try {
      body = request.postDataJSON();
    } catch {
      await route.continue();
      return;
    }

    const method = body.method ?? '';
    let result: unknown;

    if (method === 'getHealth') {
      result = { status: 'healthy' };
    } else if (method === 'getAccount') {
      result = { accountId: body.params?.address ?? walletAddress, sequenceNumber: '1' };
    } else if (method === 'sendTransaction') {
      options.onSendTransaction?.(String(body.params?.transaction ?? ''));
      result = { status: 'PENDING', hash: sendHash };
    } else if (method === 'getTransaction') {
      result = { status: 'FAILED', hash: sendHash };
    } else if (method === 'simulateTransaction') {
      const tx =
        typeof body.params?.transaction === 'string'
          ? Buffer.from(body.params.transaction, 'base64').toString('latin1')
          : '';
      let retval: string;
      if (tx.includes('get_invoice_count')) {
        retval = xdrScU64(1n).toString('base64');
      } else if (tx.includes('get_invoice')) {
        retval = invoiceRetval;
      } else if (tx.includes('get_token_decimals')) {
        retval = xdrScU32(7).toString('base64');
      } else if (tx.includes('allowance')) {
        retval = xdrScI128(0n).toString('base64');
      } else if (tx.includes('balance')) {
        retval = xdrScI128(1_000_000_000n).toString('base64');
      } else if (tx.includes('decimals')) {
        retval = xdrScU32(7).toString('base64');
      } else if (tx.includes('symbol')) {
        retval = xdrScString('USDC').toString('base64');
      } else if (tx.includes('name')) {
        retval = xdrScString('USD Coin').toString('base64');
      } else if (tx.includes('max_invoice_amount') || tx.includes('token_volume_cap')) {
        retval = xdrScU64(0n).toString('base64');
      } else {
        // submit_invoice and other numeric reads (invoice ID, protocol params).
        retval = xdrScI128(1250n).toString('base64');
      }

      result = {
        transactionData: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        minResourceFee: '100',
        events: [],
        results: [{ auth: [], xdr: retval }],
        latestLedger: 12345,
      };
    } else {
      result = { ok: true };
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: body.id ?? 1,
        result,
      }),
    });
  });
}
