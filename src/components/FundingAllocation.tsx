'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getFundingAllocation } from '@/utils/soroban';
import {
  buildAllocationRows,
  type FundingAllocation as Allocation,
} from '@/utils/funding-allocation';
import { resolveVerifiedFederationName } from '@/utils/federation';
import { formatAddress, formatTokenAmount, type TokenDisplayMeta } from '@/utils/format';

interface FundingAllocationProps {
  invoiceId: bigint;
  walletAddress?: string | null;
  token: TokenDisplayMeta;
  /** Changing this re-reads the allocation, e.g. after the position changes hands. */
  refreshKey?: string;
}

/** Per-LP funding breakdown read from `get_funding_allocation` (#1497). */
export default function FundingAllocation({
  invoiceId,
  walletAddress,
  token,
  refreshKey,
}: FundingAllocationProps) {
  const key = `${invoiceId}:${refreshKey ?? ''}`;
  // The result is tagged with its key so a previous invoice is never shown.
  const [result, setResult] = useState<{ key: string; allocation: Allocation | null }>();

  useEffect(() => {
    let cancelled = false;
    const settle = (allocation: Allocation | null) => {
      if (!cancelled) setResult({ key, allocation });
    };
    (async () => getFundingAllocation(invoiceId))().then(settle, () => settle(null));
    return () => {
      cancelled = true;
    };
  }, [invoiceId, key]);

  const current = result?.key === key ? result : undefined;
  const headingId = `funding-allocation-${invoiceId}`;

  return (
    <section
      aria-labelledby={headingId}
      className="mt-6 rounded-2xl border border-outline-variant/15 bg-surface-container-lowest p-6"
    >
      <h2 id={headingId} className="text-lg font-bold text-on-surface">
        Funding allocation
      </h2>
      {!current ? (
        <p role="status" className="mt-3 text-sm text-on-surface-variant">
          Loading funding allocation…
        </p>
      ) : !current.allocation ? (
        <p role="status" className="mt-3 text-sm text-on-surface-variant">
          Funding allocation is unavailable right now.
        </p>
      ) : (
        <AllocationTable
          allocation={current.allocation}
          walletAddress={walletAddress}
          token={token}
        />
      )}
    </section>
  );
}

function AllocationTable({
  allocation,
  walletAddress,
  token,
}: {
  allocation: Allocation;
  walletAddress?: string | null;
  token: TokenDisplayMeta;
}) {
  return (
    <>
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-on-surface-variant">
            <th scope="col" className="py-2 font-medium">
              Funder
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Amount
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Share
            </th>
          </tr>
        </thead>
        <tbody>
          {buildAllocationRows(allocation).map((row) => {
            const isOwn = Boolean(row.funder) && row.funder === walletAddress;
            return (
              <tr
                key={row.funder ?? row.kind}
                data-own={isOwn || undefined}
                className={`border-t border-outline-variant/10 ${isOwn ? 'bg-primary/10 font-bold' : ''}`}
              >
                <td className="py-2">
                  {row.funder ? (
                    <>
                      <FunderLink address={row.funder} />
                      {isOwn ? <span className="ml-2 text-primary">(You)</span> : null}
                    </>
                  ) : row.kind === 'other' ? (
                    'Other funders'
                  ) : (
                    'Not yet funded'
                  )}
                </td>
                <td className="py-2 text-right">{formatTokenAmount(row.amount, token)}</td>
                <td className="py-2 text-right">{(row.shareBps / 100).toFixed(2)}%</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-outline-variant/30 font-bold">
            <th scope="row" className="py-2 text-left">
              Invoice amount
            </th>
            <td className="py-2 text-right">
              {formatTokenAmount(allocation.invoiceAmount, token)}
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
      {allocation.truncated ? (
        <p className="mt-2 text-xs text-on-surface-variant">
          Only the first funders are listed; the rest are grouped under “Other funders”.
        </p>
      ) : null}
    </>
  );
}

function FunderLink({ address }: { address: string }) {
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void resolveVerifiedFederationName(address).then((resolved) => {
      if (!cancelled) setName(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [address]);

  return (
    <Link href={`/profile/${address}`} title={address} className="text-primary hover:underline">
      {name ?? formatAddress(address)}
    </Link>
  );
}
