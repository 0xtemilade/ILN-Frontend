import { render, screen, fireEvent, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/context/ToastContext';
import { detectMockBacking } from '@/test-utils/mock-detection';
import ContractActions from '../ContractActions';

const renderDemo = () =>
  render(
    <ToastProvider>
      <ContractActions />
    </ToastProvider>
  );

async function runFirstDemo() {
  fireEvent.click(screen.getAllByRole('button', { name: 'Run demo' })[0]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(650 * 4);
  });
  return screen.getByRole('status', { name: 'Demo status' }).textContent;
}

describe('ContractActions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is labelled as a demo and links to the real flows', () => {
    renderDemo();

    expect(screen.getByRole('note')).toHaveTextContent('Demo — nothing is sent to the network');
    for (const button of screen.getAllByRole('button', { name: 'Run demo' })) {
      expect(button).toHaveAccessibleDescription('Demo — nothing is sent to the network');
    }
    expect(screen.getByRole('link', { name: 'submit an invoice' })).toHaveAttribute(
      'href',
      '/submit'
    );
    expect(screen.getByRole('link', { name: 'browse the marketplace' })).toHaveAttribute(
      'href',
      '/marketplace'
    );
  });

  it('walks through the stages and never claims an on-chain result', async () => {
    renderDemo();

    fireEvent.click(screen.getAllByRole('button', { name: 'Run demo' })[0]);
    expect(screen.getByRole('button', { name: 'Preparing example' })).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(650 * 4);
    });

    expect(screen.getByRole('status', { name: 'Demo status' })).toHaveTextContent(
      'Demo completePay InvoiceNothing was sent to the network.'
    );
    expect(document.body.textContent).not.toMatch(/on-chain|confirmed|\bTx\b/i);
    expect(screen.queryByRole('link', { name: /explorer/i })).not.toBeInTheDocument();
  });

  it('produces no random identifier (mock-detection guard)', async () => {
    const report = await detectMockBacking({
      run: async () => {
        const view = renderDemo();
        const outcome = await runFirstDemo();
        view.unmount();
        return outcome;
      },
    });

    expect(report.reasons).toEqual([]);
    expect(report.identifiers[0]).toContain('Nothing was sent');
  });
});
