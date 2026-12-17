import { CONTRACT_ID, STELLAR_NETWORK } from '@/constants';

export function getHorizonBaseUrl(): string {
  return STELLAR_NETWORK === 'mainnet'
    ? 'https://horizon.stellar.org'
    : 'https://horizon-testnet.stellar.org';
}

export function getContractTransactionsStreamUrl(cursor: string = 'now'): string {
  const base = getHorizonBaseUrl();
  const params = new URLSearchParams({
    accounts: CONTRACT_ID,
    cursor,
    order: 'asc',
  });
  return `${base}/transactions?${params.toString()}`;
}
