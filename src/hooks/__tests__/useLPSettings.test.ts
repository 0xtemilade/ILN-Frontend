import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLPSettings } from '../useLPSettings';
import { notificationPreferencesStorageKey } from '@/utils/notificationHelpers';

const SETTINGS_KEY = 'iln-lp-settings';

const DEFAULT_PREFERENCES = {
  categories: { invoice: true, lp: true, governance: true, reputation: true, admin: true },
  inAppEnabled: true,
  emailEnabled: false,
  email: '',
};

const walletState = { address: null as string | null };
vi.mock('@/context/WalletContext', () => ({
  useWallet: () => walletState,
}));

const upsertMock = vi.fn();
const updateEqMock = vi.fn();
const updateMock = vi.fn(() => ({ eq: updateEqMock }));
const fromMock = vi.fn(() => ({ upsert: upsertMock, update: updateMock }));

vi.mock('@/lib/supabase', () => ({
  supabase: { from: (...args: unknown[]) => fromMock(...args) },
}));

describe('useLPSettings', () => {
  beforeEach(() => {
    localStorage.clear();
    walletState.address = null;
    upsertMock.mockReset();
    upsertMock.mockResolvedValue({ error: null });
    updateEqMock.mockReset();
    updateEqMock.mockResolvedValue({ error: null });
    updateMock.mockClear();
    fromMock.mockClear();
  });

  it('loads default settings when nothing is stored', () => {
    const { result } = renderHook(() => useLPSettings());
    expect(result.current.isLoaded).toBe(true);
    expect(result.current.settings.minReputation).toBe(0);
    expect(result.current.settings.notificationPreferences).toEqual(DEFAULT_PREFERENCES);
  });

  it('loads minReputation but discards legacy unscoped notification preferences', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        minReputation: 40,
        notificationPreferences: {
          emailEnabled: true,
          email: 'previous-wallet@example.com',
          categories: { lp: false },
        },
      })
    );

    const { result } = renderHook(() => useLPSettings());
    expect(result.current.settings.minReputation).toBe(40);
    expect(result.current.settings.notificationPreferences).toEqual(DEFAULT_PREFERENCES);
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toEqual({ minReputation: 40 });
  });

  it('falls back to defaults when the stored value is corrupt JSON', () => {
    localStorage.setItem(SETTINGS_KEY, '{not-json');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useLPSettings());
    expect(result.current.isLoaded).toBe(true);
    expect(result.current.settings.minReputation).toBe(0);
    expect(result.current.settings.notificationPreferences).toEqual(DEFAULT_PREFERENCES);
    consoleError.mockRestore();
  });

  it('updateSettings merges and persists the new settings without notification preferences', () => {
    const { result } = renderHook(() => useLPSettings());

    act(() => result.current.updateSettings({ minReputation: 75 }));
    expect(result.current.settings.minReputation).toBe(75);
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toEqual({ minReputation: 75 });
  });

  it('does not persist or expose notification preferences without a connected wallet', () => {
    localStorage.setItem(
      notificationPreferencesStorageKey('GOTHERWALLET'),
      JSON.stringify({ inAppEnabled: false, email: 'other@example.com' })
    );
    const { result } = renderHook(() => useLPSettings());

    act(() =>
      result.current.updateNotificationPreferences({
        inAppEnabled: false,
        emailEnabled: true,
        email: 'anonymous@example.com',
      })
    );

    expect(result.current.settings.notificationPreferences).toEqual(DEFAULT_PREFERENCES);
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull();
    expect(localStorage.getItem(notificationPreferencesStorageKey('GOTHERWALLET'))).toContain(
      'other@example.com'
    );
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('persists notification preferences under the connected wallet key', () => {
    walletState.address = 'GWALLET_A';
    const { result } = renderHook(() => useLPSettings());

    act(() =>
      result.current.updateNotificationPreferences({
        inAppEnabled: false,
        categories: { governance: false },
      })
    );

    expect(result.current.settings.notificationPreferences.inAppEnabled).toBe(false);
    expect(result.current.settings.notificationPreferences.categories).toEqual({
      invoice: true,
      lp: true,
      governance: false,
      reputation: true,
      admin: true,
    });
    const stored = JSON.parse(
      localStorage.getItem(notificationPreferencesStorageKey('GWALLET_A'))!
    );
    expect(stored.categories.governance).toBe(false);
    expect(stored.inAppEnabled).toBe(false);
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')).not.toHaveProperty(
      'notificationPreferences'
    );
  });

  it('keeps preferences isolated when the connected wallet changes', () => {
    walletState.address = 'GWALLET_A';
    const { result, rerender } = renderHook(() => useLPSettings());

    act(() =>
      result.current.updateNotificationPreferences({
        inAppEnabled: false,
        categories: { governance: false },
        emailEnabled: true,
        email: 'a@example.com',
      })
    );

    walletState.address = 'GWALLET_B';
    rerender();
    expect(result.current.settings.notificationPreferences).toEqual(DEFAULT_PREFERENCES);

    act(() =>
      result.current.updateNotificationPreferences({
        emailEnabled: true,
        email: 'b@example.com',
        categories: { lp: false },
      })
    );
    expect(
      JSON.parse(localStorage.getItem(notificationPreferencesStorageKey('GWALLET_B'))!)
    ).toMatchObject({ email: 'b@example.com', categories: { lp: false } });

    walletState.address = 'GWALLET_A';
    rerender();
    expect(result.current.settings.notificationPreferences).toEqual({
      categories: { invoice: true, lp: true, governance: false, reputation: true, admin: true },
      inAppEnabled: false,
      emailEnabled: true,
      email: 'a@example.com',
    });
  });

  it('clears active preferences on disconnect without modifying stored wallet data', () => {
    walletState.address = 'GWALLET_A';
    const { result, rerender } = renderHook(() => useLPSettings());
    act(() => result.current.updateNotificationPreferences({ inAppEnabled: false }));

    walletState.address = null;
    rerender();
    expect(result.current.settings.notificationPreferences).toEqual(DEFAULT_PREFERENCES);

    act(() => result.current.updateNotificationPreferences({ email: 'leak@example.com' }));
    expect(localStorage.getItem(notificationPreferencesStorageKey('GWALLET_A'))).not.toContain(
      'leak@example.com'
    );
  });

  it('falls back to wallet defaults when that wallet has corrupt stored preferences', () => {
    walletState.address = 'GCORRUPT';
    localStorage.setItem(notificationPreferencesStorageKey('GCORRUPT'), '{not-json');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { result } = renderHook(() => useLPSettings());
    expect(result.current.settings.notificationPreferences).toEqual(DEFAULT_PREFERENCES);
    consoleError.mockRestore();
  });

  it('syncs an enabled email preference to Supabase when a wallet is connected', async () => {
    walletState.address = 'GLPADDRESS';
    const { result } = renderHook(() => useLPSettings());

    act(() =>
      result.current.updateNotificationPreferences({ emailEnabled: true, email: 'lp@example.com' })
    );

    await waitFor(() => expect(fromMock).toHaveBeenCalledWith('reminder_preferences'));
    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'GLPADDRESS', email: 'lp@example.com', enabled: true })
    );
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('syncs a disabled email preference to Supabase when a wallet is connected', async () => {
    walletState.address = 'GLPADDRESS';
    const { result } = renderHook(() => useLPSettings());

    act(() => result.current.updateNotificationPreferences({ emailEnabled: false }));

    await waitFor(() => expect(fromMock).toHaveBeenCalledWith('reminder_preferences'));
    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
    expect(updateEqMock).toHaveBeenCalledWith('address', 'GLPADDRESS');
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('does not call Supabase when there is no connected wallet', () => {
    walletState.address = null;
    const { result } = renderHook(() => useLPSettings());

    act(() =>
      result.current.updateNotificationPreferences({ emailEnabled: true, email: 'lp@example.com' })
    );

    expect(fromMock).not.toHaveBeenCalled();
  });

  it('logs an error when the Supabase upsert fails', async () => {
    walletState.address = 'GLPADDRESS';
    upsertMock.mockResolvedValue({ error: { message: 'network down' } });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { result } = renderHook(() => useLPSettings());
    act(() =>
      result.current.updateNotificationPreferences({ emailEnabled: true, email: 'lp@example.com' })
    );

    await waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith('Failed to sync email preference to Supabase', {
        message: 'network down',
      });
    });
    consoleError.mockRestore();
  });

  it('defaults to including unknown payers, also for stored settings without a valid policy', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ minReputation: 40, unknownPayerPolicy: 'bogus' })
    );
    const { result } = renderHook(() => useLPSettings());
    expect(result.current.settings.unknownPayerPolicy).toBe('include');
  });

  it('propagates updates to other mounted instances', () => {
    const page = renderHook(() => useLPSettings());
    const modal = renderHook(() => useLPSettings());

    act(() => modal.result.current.updateSettings({ unknownPayerPolicy: 'exclude' }));
    expect(page.result.current.settings.unknownPayerPolicy).toBe('exclude');

    // A later write from the other instance must not resurrect its stale copy.
    act(() => page.result.current.updateSettings({ minReputation: 60 }));
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({
      minReputation: 60,
      unknownPayerPolicy: 'exclude',
    });
  });
});
