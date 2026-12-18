import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { useWallet } from '@/context/WalletContext';
import type { NotificationCategory } from '@/context/NotificationContext';
import {
  NOTIFICATION_CATEGORIES,
  notificationPreferencesStorageKey,
} from '@/utils/notificationHelpers';

/**
 * Device-level LP risk settings. Notification preferences are NOT stored here:
 * they are scoped to the connected wallet address (see
 * `notificationPreferencesStorageKey`) so they never leak between wallets or
 * into an unauthenticated session.
 */
const SETTINGS_KEY = 'iln-lp-settings';

export interface NotificationPreferences {
  categories: Record<NotificationCategory, boolean>;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  email: string;
}

interface LPSettings {
  minReputation: number;
  notificationPreferences: NotificationPreferences;
}

const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  categories: {
    invoice: true,
    lp: true,
    governance: true,
    reputation: true,
    admin: true,
  },
  inAppEnabled: true,
  emailEnabled: false,
  email: '',
};

function cloneDefaultNotificationPreferences(): NotificationPreferences {
  return {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    categories: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories },
  };
}

function normalizeNotificationPreferences(raw: unknown): NotificationPreferences {
  const source =
    raw && typeof raw === 'object' ? (raw as Partial<NotificationPreferences>) : {};
  const rawCategories =
    source.categories && typeof source.categories === 'object'
      ? (source.categories as Record<string, unknown>)
      : {};
  const categories = { ...DEFAULT_NOTIFICATION_PREFERENCES.categories };

  for (const category of NOTIFICATION_CATEGORIES) {
    const value = rawCategories[category];
    if (typeof value === 'boolean') {
      categories[category] = value;
    }
  }

  return {
    categories,
    inAppEnabled:
      typeof source.inAppEnabled === 'boolean'
        ? source.inAppEnabled
        : DEFAULT_NOTIFICATION_PREFERENCES.inAppEnabled,
    emailEnabled:
      typeof source.emailEnabled === 'boolean'
        ? source.emailEnabled
        : DEFAULT_NOTIFICATION_PREFERENCES.emailEnabled,
    email: typeof source.email === 'string' ? source.email : DEFAULT_NOTIFICATION_PREFERENCES.email,
  };
}

function loadNotificationPreferences(walletAddress: string): NotificationPreferences {
  try {
    const stored = localStorage.getItem(notificationPreferencesStorageKey(walletAddress));
    if (!stored) return cloneDefaultNotificationPreferences();
    return normalizeNotificationPreferences(JSON.parse(stored));
  } catch (e) {
    console.error('Failed to load notification preferences', e);
    return cloneDefaultNotificationPreferences();
  }
}

export function useLPSettings() {
  const { address } = useWallet();
  const [minReputation, setMinReputation] = useState(0);
  const [notificationState, setNotificationState] = useState<{
    wallet: string | null;
    preferences: NotificationPreferences;
  }>({
    wallet: null,
    preferences: cloneDefaultNotificationPreferences(),
  });
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(SETTINGS_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        const storedMinReputation =
          typeof parsed?.minReputation === 'number' && Number.isFinite(parsed.minReputation)
            ? parsed.minReputation
            : 0;
        setMinReputation(storedMinReputation);

        // Legacy versions wrote notification preferences (including email) to
        // this global key. They are not tied to a wallet, so they are ignored
        // and removed instead of being applied to whichever wallet connects.
        if (parsed && typeof parsed === 'object' && 'notificationPreferences' in parsed) {
          try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify({ minReputation: storedMinReputation }));
          } catch (e) {
            console.error('Failed to migrate LP settings', e);
          }
        }
      }
    } catch (e) {
      console.error('Failed to load LP settings', e);
    } finally {
      setIsLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!address) {
      setNotificationState({
        wallet: null,
        preferences: cloneDefaultNotificationPreferences(),
      });
      return;
    }

    const storageKey = notificationPreferencesStorageKey(address);
    setNotificationState({
      wallet: address,
      preferences: loadNotificationPreferences(address),
    });

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== storageKey) return;
      setNotificationState({
        wallet: address,
        preferences: loadNotificationPreferences(address),
      });
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [address]);

  // Never expose another wallet's preferences while the effect above catches up.
  const activeNotificationPreferences = useMemo(
    () =>
      address && notificationState.wallet === address
        ? notificationState.preferences
        : cloneDefaultNotificationPreferences(),
    [address, notificationState]
  );

  const settings = useMemo<LPSettings>(
    () => ({
      minReputation,
      notificationPreferences: activeNotificationPreferences,
    }),
    [minReputation, activeNotificationPreferences]
  );

  const updateSettings = useCallback((newSettings: Partial<LPSettings>) => {
    setMinReputation((current) => {
      const next = newSettings.minReputation ?? current;
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify({ minReputation: next }));
      } catch (e) {
        console.error('Failed to save LP settings', e);
      }
      return next;
    });
  }, []);

  const updateNotificationPreferences = useCallback(
    (partial: Partial<NotificationPreferences>) => {
      if (!address) return;

      const updatedPrefs: NotificationPreferences = {
        ...activeNotificationPreferences,
        ...partial,
        categories: {
          ...activeNotificationPreferences.categories,
          ...(partial.categories ?? {}),
        },
      };

      setNotificationState({ wallet: address, preferences: updatedPrefs });

      try {
        localStorage.setItem(
          notificationPreferencesStorageKey(address),
          JSON.stringify(updatedPrefs)
        );
      } catch (e) {
        console.error('Failed to persist notification preferences', e);
      }

      if (updatedPrefs.emailEnabled && updatedPrefs.email && address) {
        supabase
          .from('reminder_preferences')
          .upsert({
            address,
            email: updatedPrefs.email,
            enabled: true,
            updated_at: new Date().toISOString(),
          })
          .then(({ error }: { error: { message: string } | null }) => {
            if (error) {
              console.error('Failed to sync email preference to Supabase', error);
            }
          });
      } else if (!updatedPrefs.emailEnabled && address) {
        supabase
          .from('reminder_preferences')
          .update({ enabled: false, updated_at: new Date().toISOString() })
          .eq('address', address)
          .then(({ error }: { error: { message: string } | null }) => {
            if (error) {
              console.error('Failed to sync email preference to Supabase', error);
            }
          });
      }
    },
    [activeNotificationPreferences, address]
  );

  return {
    settings,
    updateSettings,
    updateNotificationPreferences,
    isLoaded,
  };
}
