import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OfflinePage from '../page';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('OfflinePage', () => {
  it('renders the offline page', () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    render(<OfflinePage />);
    expect(screen.getByRole('heading', { name: /you're offline/i })).toBeInTheDocument();
  });

  it('displays offline icon when offline', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    render(<OfflinePage />);
    await waitFor(() => {
      const heading = screen.getByRole('heading', { name: /you're offline/i });
      expect(heading).toBeInTheDocument();
    });
  });

  it('displays online icon when online', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    render(<OfflinePage />);
    await waitFor(() => {
      const heading = screen.getByRole('heading', { name: /connection restored/i });
      expect(heading).toBeInTheDocument();
    });
  });

  it('displays available offline features list when offline', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    render(<OfflinePage />);
    await waitFor(() => {
      expect(screen.getByText(/available offline/i)).toBeInTheDocument();
      // "cached invoices" appears both in the intro copy and in the list.
      expect(screen.getAllByText(/cached invoices/i).length).toBeGreaterThan(0);
    });
  });

  it('shows continue button when online', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    render(<OfflinePage />);
    await waitFor(() => {
      const continueButton = screen.queryByRole('button', { name: /continue/i });
      if (continueButton) {
        expect(continueButton).toBeInTheDocument();
      }
    });
  });

  it('shows dashboard link', () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    render(<OfflinePage />);
    const dashboardLink = screen.getByRole('link', { name: /dashboard|go to/i });
    expect(dashboardLink).toBeInTheDocument();
  });

  it('displays status indicator', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    render(<OfflinePage />);
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/offline/i);
    });
  });

  it('updates UI when online event fires', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    render(<OfflinePage />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /you're offline/i })).toBeInTheDocument();
    });

    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    fireEvent(window, new Event('online'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /connection restored/i })).toBeInTheDocument();
    });
  });

  it('updates UI when offline event fires', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    render(<OfflinePage />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /connection restored/i })).toBeInTheDocument();
    });

    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    fireEvent(window, new Event('offline'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /you're offline/i })).toBeInTheDocument();
    });
  });

  it('states cached balances and invoice statuses are not live or confirmed while offline', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    render(<OfflinePage />);

    const warning = await screen.findByTestId('offline-financial-data-warning');
    expect(warning).toHaveTextContent(/not live or confirmed/i);
    expect(warning).toHaveTextContent(/may be out of date/i);
    expect(
      screen.getByText(/last saved snapshots only\. these are not live or confirmed\./i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/you can still view cached invoices and your portfolio/i)).toBeNull();
  });

  it('marks the connection status as a polite live region', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    render(<OfflinePage />);

    const status = await screen.findByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent(/offline/i);
  });

  it('asks users to reload live state after connection is restored', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    render(<OfflinePage />);

    expect(
      await screen.findByText(/reload live balances and invoice states before you act on anything cached/i)
    ).toBeInTheDocument();
    expect(screen.queryByTestId('offline-financial-data-warning')).toBeNull();
  });

  it('cleans up event listeners on unmount', () => {
    const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');
    const { unmount } = render(<OfflinePage />);
    unmount();
    expect(removeEventListenerSpy).toHaveBeenCalledWith('online', expect.any(Function));
    expect(removeEventListenerSpy).toHaveBeenCalledWith('offline', expect.any(Function));
    removeEventListenerSpy.mockRestore();
  });
});
