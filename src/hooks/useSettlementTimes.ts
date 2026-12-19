import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { fetchInvoiceEvents, type RawInvoiceEvent } from '@/lib/indexer-client';
import { invoiceKeys } from '@/hooks/queries/keys';
import type { Invoice } from '@/utils/soroban';

const PAID_EVENT_PATTERN = /^(invoice_?)?paid$/i;

/** Epoch ms of the indexed `paid` event, or null if the indexer has none. */
export function findSettlementTime(events: RawInvoiceEvent[]): number | null {
  const paid = events.find((event) => PAID_EVENT_PATTERN.test(event.type ?? ''));
  const timestamp = Number(paid?.timestamp);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
}

/**
 * Settlement time by invoice id for every paid invoice, read from the indexer.
 * A settlement never changes, so a found time is cached for the session.
 */
export function useSettlementTimes(invoices: Invoice[]): ReadonlyMap<string, number> {
  const ids = useMemo(
    () => invoices.filter((inv) => inv.status === 'Paid').map((inv) => inv.id.toString()),
    [invoices]
  );
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: invoiceKeys.settlement(id),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        findSettlementTime(await fetchInvoiceEvents(id, { signal })),
      staleTime: (query: { state: { data?: number | null } }) =>
        query.state.data ? Infinity : 60_000,
      retry: false,
    })),
  });

  const times = new Map<string, number>();
  results.forEach((result, index) => {
    if (result.data) times.set(ids[index], result.data);
  });
  return times;
}
