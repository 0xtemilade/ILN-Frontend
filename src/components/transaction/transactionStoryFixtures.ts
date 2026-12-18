import {
  Account,
  Address,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from '@/constants';
import { decodeTransactionXdr, type DecodedTransaction } from '@/utils/decodeTransaction';

const SOURCE_ACCOUNT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const CONTRACT_ID = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';

export interface TransactionStoryFixture {
  decoded: DecodedTransaction;
  rawXdr: string;
}

export function createTransactionStoryFixture(): TransactionStoryFixture {
  const args = [
    Address.fromString(SOURCE_ACCOUNT).toScVal(),
    nativeToScVal(42n, { type: 'u64' }),
    nativeToScVal(10_000_000n, { type: 'i128' }),
  ];

  const tx = new TransactionBuilder(new Account(SOURCE_ACCOUNT, '1'), {
    fee: '100',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(CONTRACT_ID).toScAddress(),
            functionName: 'fund_invoice',
            args,
          })
        ),
        auth: [],
      })
    )
    .setTimeout(300)
    .build();

  const rawXdr = tx.toXDR();
  const decoded = decodeTransactionXdr(rawXdr);
  if (!decoded) {
    throw new Error('Failed to decode transaction story fixture');
  }

  return { decoded, rawXdr };
}
