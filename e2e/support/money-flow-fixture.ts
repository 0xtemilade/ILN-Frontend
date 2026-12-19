/**
 * Fake Freighter and Soroban RPC for asserting what the wallet is asked to sign
 * (#1505). Nothing leaves the browser: the wallet echoes the unsigned XDR back
 * as "signed" after recording it, and every RPC method is answered locally.
 */
import type { Page } from '@playwright/test';
import {
  Keypair,
  Networks,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
  type Transaction,
  type Operation,
} from '@stellar/stellar-sdk';
import { decodeTransactionXdr } from '../../src/utils/decodeTransaction';

const account = (seed: number) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, seed)).publicKey();

export const FREELANCER = account(1);
export const PAYER = account(2);
export const LP = account(3);
export const INVOICE_CONTRACT =
  process.env.NEXT_PUBLIC_CONTRACT_ID ?? 'CD3TE3IAHM737P236XZL2OYU275ZKD6MN7YH7PYYAXYIGEH55OPEWYJC';
export const USDC = 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';
export const USDC_DECIMALS = 6;
export const LATEST_LEDGER = 12_345;

export interface InvoiceFixture {
  id: bigint;
  status: 'Pending' | 'Funded';
  amount: bigint;
}

export interface MoneyFlowOptions {
  wallet: string;
  invoice?: InvoiceFixture;
  allowance?: bigint;
}

const symbol = (value: string) => xdr.ScVal.scvSymbol(value);
const address = (value: string) => nativeToScVal(value, { type: 'address' });
const i128 = (value: bigint) => nativeToScVal(value, { type: 'i128' });
const u64 = (value: bigint) => nativeToScVal(value, { type: 'u64' });
const u32 = (value: number) => nativeToScVal(value, { type: 'u32' });

/** Mirrors the contract's `Invoice` struct: a symbol-keyed map, sorted by key. */
function invoiceScVal({ id, status, amount }: InvoiceFixture): xdr.ScVal {
  const fields: [string, xdr.ScVal][] = [
    ['amount', i128(amount)],
    ['discount_rate', u32(300)],
    ['due_date', u64(1_893_456_000n)],
    ['freelancer', address(FREELANCER)],
    ['funded_at', xdr.ScVal.scvVoid()],
    ['funder', status === 'Funded' ? address(LP) : xdr.ScVal.scvVoid()],
    ['id', u64(id)],
    ['payer', address(PAYER)],
    ['status', xdr.ScVal.scvVec([symbol(status)])],
    ['token', address(USDC)],
  ];
  return xdr.ScVal.scvMap(
    fields.map(([key, val]) => new xdr.ScMapEntry({ key: symbol(key), val }))
  );
}

/** Return value for a simulated call; `void` for anything a flow does not read. */
function simulatedRetval(method: string, { invoice, allowance = 0n }: MoneyFlowOptions) {
  switch (method) {
    case 'get_invoice':
      return invoice ? invoiceScVal(invoice) : xdr.ScVal.scvVoid();
    case 'get_token_decimals':
    case 'decimals':
      return u32(USDC_DECIMALS);
    case 'symbol':
      return nativeToScVal('USDC');
    case 'name':
      return nativeToScVal('USD Coin');
    case 'allowance':
      return i128(allowance);
    case 'balance':
      return i128(1_000_000_000_000n);
    case 'max_invoice_amount':
    case 'token_volume_cap':
      return i128(0n);
    case 'submit_invoice':
      return u64(1n);
    default:
      return xdr.ScVal.scvVoid();
  }
}

function invokedFunction(transactionXdr: string): string {
  const tx = TransactionBuilder.fromXDR(transactionXdr, Networks.TESTNET) as Transaction;
  const { func } = tx.operations[0] as Operation.InvokeHostFunction;
  return func.invokeContract().functionName().toString();
}

/** Ledger entry behind `rpc.Server.getAccount`. */
function accountEntry(publicKey: string): string {
  return xdr.LedgerEntryData.account(
    new xdr.AccountEntry({
      accountId: xdr.PublicKey.publicKeyTypeEd25519(StrKey.decodeEd25519PublicKey(publicKey)),
      balance: xdr.Int64.fromString('1000000000'),
      seqNum: xdr.Int64.fromString('1'),
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: '',
      thresholds: Buffer.from([1, 0, 0, 0]),
      signers: [],
      ext: new xdr.AccountEntryExt(0),
    })
  ).toXDR('base64');
}

async function installRpc(page: Page, options: MoneyFlowOptions) {
  await page.route(/soroban[^/]*\.stellar\.org/, async (route) => {
    const { id, method, params } = route.request().postDataJSON();
    const results: Record<string, () => unknown> = {
      getHealth: () => ({ status: 'healthy' }),
      getLatestLedger: () => ({ id: 'ledger', sequence: LATEST_LEDGER, protocolVersion: '23' }),
      getLedgerEntries: () => ({
        latestLedger: LATEST_LEDGER,
        entries: [
          {
            key: params.keys[0],
            xdr: accountEntry(options.wallet),
            lastModifiedLedgerSeq: LATEST_LEDGER,
          },
        ],
      }),
      simulateTransaction: () => ({
        latestLedger: LATEST_LEDGER,
        minResourceFee: '100',
        transactionData: new SorobanDataBuilder().build().toXDR('base64'),
        results: [
          {
            auth: [],
            xdr: simulatedRetval(invokedFunction(params.transaction), options).toXDR('base64'),
          },
        ],
      }),
      sendTransaction: () => ({
        status: 'PENDING',
        hash: 'ab'.repeat(32),
        latestLedger: LATEST_LEDGER,
      }),
      getTransaction: () => ({ status: 'NOT_FOUND', latestLedger: LATEST_LEDGER }),
    };
    await route.fulfill({
      json: { jsonrpc: '2.0', id, result: results[method]?.() ?? {} },
    });
  });
}

/** Answers `@stellar/freighter-api`, which talks to the extension over `postMessage`. */
async function installFreighter(page: Page, wallet: string) {
  await page.addInitScript(
    ({ wallet, networkPassphrase }) => {
      const signed: string[] = [];
      Object.assign(window, { __signedXdr: signed });
      localStorage.setItem('iln_wallet_provider', 'freighter');
      localStorage.setItem(`iln_onboarding_completed_${wallet}`, 'true');

      window.addEventListener('message', ({ source, data }) => {
        if (source !== window || data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
        if (data.type === 'SUBMIT_TRANSACTION') signed.push(data.transactionXdr);
        window.postMessage(
          {
            source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE',
            messagedId: data.messageId,
            isConnected: true,
            isAllowed: true,
            publicKey: wallet,
            networkDetails: { network: 'TESTNET', networkPassphrase },
            signedTransaction: data.transactionXdr,
            signerAddress: wallet,
          },
          window.location.origin
        );
      });
    },
    { wallet, networkPassphrase: Networks.TESTNET }
  );
}

export async function installMoneyFlowStubs(page: Page, options: MoneyFlowOptions) {
  await installFreighter(page, options.wallet);
  await installRpc(page, options);
}

/** Waits for the wallet to receive a payload and decodes its single contract call. */
export async function signedCall(page: Page) {
  const handle = await page.waitForFunction(
    () => (window as unknown as { __signedXdr: string[] }).__signedXdr[0]
  );
  const operations = decodeTransactionXdr(await handle.jsonValue())?.operations ?? [];
  if (operations.length !== 1) throw new Error('Expected exactly one signed operation');
  const [{ contract, functionName, args, rawArgs }] = operations;
  return {
    contract,
    functionName,
    // `[type, value]` per argument, with exact values rather than preview labels.
    args: rawArgs.map((raw, i): [string, unknown] => [args[i].type, scValToNative(raw)]),
  };
}
