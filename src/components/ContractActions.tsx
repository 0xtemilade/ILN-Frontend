'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/context/ToastContext';

const DEMO_STEPS = [
  'Preparing example',
  'Simulating wallet approval',
  'Simulating submission',
  'Finishing demo',
] as const;

const ACTIONS = {
  pay: {
    title: 'Pay Invoice',
    icon: 'payments',
    description: 'Simulate a payer settling an outstanding invoice with USDC.',
  },
  cancel: {
    title: 'Cancel Listing',
    icon: 'cancel',
    description: 'Simulate a freelancer cancelling an unfunded invoice listing.',
  },
  claim: {
    title: 'Claim Default',
    icon: 'gavel',
    description: 'Simulate an LP claiming a defaulted invoice.',
  },
} as const;

type DemoAction = keyof typeof ACTIONS;

const DEMO_NOTICE_ID = 'contract-actions-demo-notice';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Homepage walkthrough of transaction feedback. It never touches a wallet or the network. */
export default function ContractActions() {
  const { addToast, updateToast } = useToast();
  const [activeAction, setActiveAction] = useState<DemoAction | null>(null);
  const [step, setStep] = useState(0);
  const isBusy = activeAction !== null && step < DEMO_STEPS.length;

  const runDemo = async (action: DemoAction) => {
    if (isBusy) return;
    const { title } = ACTIONS[action];
    setActiveAction(action);
    const toastId = addToast({ type: 'pending', title: `Demo: ${title}…` });

    for (let next = 0; next < DEMO_STEPS.length; next += 1) {
      setStep(next);
      await delay(650);
    }

    setStep(DEMO_STEPS.length);
    updateToast(toastId, {
      type: 'success',
      title: `Demo complete: ${title}`,
      message: 'Nothing was sent to the network.',
    });
  };

  return (
    <section className="bg-surface-container-lowest py-24 px-8 border-t border-outline-variant/10">
      <div className="max-w-7xl mx-auto">
        <div className="text-center mb-16">
          <h2 className="text-4xl font-headline mb-4">Protocol Interactions</h2>
          <p className="text-on-surface-variant max-w-2xl mx-auto">
            Preview how transaction feedback looks on the ILN protocol.
          </p>
          <p
            id={DEMO_NOTICE_ID}
            role="note"
            className="mt-4 inline-block rounded-full border border-primary/40 bg-primary-container px-4 py-2 text-sm font-bold text-on-primary-container"
          >
            Demo — nothing is sent to the network
          </p>
          <p className="mt-4 text-sm text-on-surface-variant">
            For real transactions,{' '}
            <Link href="/submit" className="text-primary underline">
              submit an invoice
            </Link>{' '}
            or{' '}
            <Link href="/marketplace" className="text-primary underline">
              browse the marketplace
            </Link>
            .
          </p>
        </div>

        {activeAction && (
          <div
            role="status"
            aria-label="Demo status"
            aria-live="polite"
            className="mb-10 space-y-2 rounded-3xl border border-outline-variant/15 bg-surface-container-low p-6 shadow-sm"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
              {isBusy ? 'Demo in progress' : 'Demo complete'}
            </p>
            <h3 className="text-xl font-semibold text-on-surface">{ACTIONS[activeAction].title}</h3>
            <p className="text-sm text-on-surface-variant">
              {isBusy ? DEMO_STEPS[step] : 'Nothing was sent to the network.'}
            </p>
            {isBusy && (
              <div className="h-2 overflow-hidden rounded-full bg-surface-variant">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${((step + 1) / DEMO_STEPS.length) * 100}%` }}
                />
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {(Object.keys(ACTIONS) as DemoAction[]).map((action) => (
            <ActionCard
              key={action}
              {...ACTIONS[action]}
              statusText={isBusy && activeAction === action ? DEMO_STEPS[step] : undefined}
              isBusy={isBusy}
              onClick={() => void runDemo(action)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function ActionCard({
  title,
  description,
  icon,
  statusText,
  isBusy,
  onClick,
}: {
  title: string;
  description: string;
  icon: string;
  statusText?: string;
  isBusy: boolean;
  onClick: () => void;
}) {
  return (
    <div className="bg-surface-container-low p-8 rounded-2xl border border-outline-variant/10 hover:border-primary/30 transition-all group">
      <div className="w-12 h-12 bg-primary-container rounded-xl flex items-center justify-center text-on-primary-container mb-6 group-hover:scale-110 transition-transform">
        <span className="material-symbols-outlined">{icon}</span>
      </div>
      <h3 className="text-xl font-bold mb-3">{title}</h3>
      <p className="text-on-surface-variant text-sm mb-8 leading-relaxed">{description}</p>
      <button
        type="button"
        onClick={onClick}
        disabled={isBusy}
        aria-busy={isBusy}
        aria-describedby={DEMO_NOTICE_ID}
        className="w-full py-3 px-6 rounded-lg bg-surface-container-highest font-bold text-sm hover:bg-primary hover:text-surface-container-lowest transition-colors active:scale-95 duration-150"
      >
        {statusText ?? 'Run demo'}
      </button>
    </div>
  );
}
