import { useEffect, useState } from 'react';
import { getLedgerCloseTime } from '@/utils/soroban';

const OFFSET_TTL_MS = 5 * 60_000;

/** One request is shared by every countdown on the page. */
let cached: { offset: Promise<number>; expiresAt: number } | null = null;

async function readOffsetMs(): Promise<number> {
  try {
    return (await getLedgerCloseTime()) * 1000 - Date.now();
  } catch {
    cached = null;
    return 0; // Fall back to the device clock and retry on the next mount.
  }
}

/** Milliseconds to add to `Date.now()` to get Stellar ledger time. */
export function useLedgerClockOffset(): number {
  const [offsetMs, setOffsetMs] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!cached || Date.now() >= cached.expiresAt) {
      cached = { offset: readOffsetMs(), expiresAt: Date.now() + OFFSET_TTL_MS };
    }
    void cached.offset.then((value) => {
      if (!cancelled) setOffsetMs(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return offsetMs;
}
