import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useWallet } from '@/context/WalletContext';
import type { NotificationCategory } from '@/context/NotificationContext';
import {
  NOTIFICATION_CATEGORIES,
  notificationPreferencesStorageKey,
} from '@/utils/notificationHelpers';
import type { UnknownPayerPolicy } from '@/utils/risk';

/**
 * Device-level LP risk settings. Notification preferences are NOT stored here:
 * they are scoped to the connected wallet address (see
 * `notificationPreferencesStorageKey`) so they never leak between wallets or
 * into an unauthenticated session.
 */
const SETTINGS_KEY = 'iln-lp-settings';
/** Notifies other mounted `useLPSettings` instances, e.g. the page behind the settings modal. */
const SETTINGS_CHANGED_EVENT = 'iln:lp-settings-changed';

export interface NotificationPreferences {
  categories: Record<NotificationCategory, boolean>;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  email: string;
}

interface DeviceSettings {
  minReputation: number;
  /** Applies only while `minReputation` is above zero. */
  unknownPayerPolicy: UnknownPayerPolicy;
}

interface LPSettings extends DeviceSettings {
  notificationPreferences: NotificationPreferences;
}

const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  minReputation: 0,
  unknownPayerPolicy: 'include',
};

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

function normalizeUnknownPayerPolicy(value: unknown): UnknownPayerPolicy {
  return value === 'exclude' ? 'exclude' : 'include';
}

function serializeDeviceSettings(settings: DeviceSettings): Record<string, unknown> {
  const payload: Record<string, unknown> = { minReputation: settings.minReputation };
  // Keep the default policy implicit so existing stored settings keep their
  // compact shape; non-default policies must survive reloads and sync events.
  if (settings.unknownPayerPolicy !== 'include') {
    payload.unknownPayerPolicy = settings.unknownPayerPolicy;
  }
  return payload;
}

function loadDeviceSettings(): DeviceSettings {
  try {
    const stored = localStorage.getItem(SETTINGS_KEY);
    if (!stored) return { ...DEFAULT_DEVICE_SETTINGS };

    const parsed = JSON.parse(stored);
    const minReputation =
      typeof parsed?.minReputation === 'number' && Number.isFinite(parsed.minReputation)
        ? parsed.minReputation
        : 0;
    const unknownPayerPolicy = normalizeUnknownPayerPolicy(parsed?.unknownPayerPolicy);

    // Legacy versions wrote notification preferences (including email) to
    // this global key. They are not tied to a wallet, so they are ignored
    // and removed instead of being applied to whichever wallet connects.
    if (parsed && typeof parsed === 'object' && 'notificationPreferences' in parsed) {
      try {
        localStorage.setItem(
          SETTINGS_KEY,
          JSON.stringify(serializeDeviceSettings({ minReputation, unknownPayerPolicy }))
        );
      } catch (e) {
        console.error('Failed to migrate LP settings', e);
      }
    }

    return { minReputation, unknownPayerPolicy };
  } catch (e) {
    console.error('Failed to load LP settings', e);
    return { ...DEFAULT_DEVICE_SETTINGS };
  }
}

export function useLPSettings() {
  const { address } = useWallet();
  const [deviceSettings, setDeviceSettings] = useState<DeviceSettings>({
    ...DEFAULT_DEVICE_SETTINGS,
  });
  const deviceSettingsRef = useRef(deviceSettings);
  const [notificationState, setNotificationState] = useState<{
    wallet: string | null;
    preferences: NotificationPreferences;
  }>({
    wallet: null,
    preferences: cloneDefaultNotificationPreferences(),
  });
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    const loaded = loadDeviceSettings();
    deviceSettingsRef.current = loaded;
    setDeviceSettings(loaded);
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    const onSettingsChanged = (event: Event) => {
      const detail = (event as CustomEvent<Partial<DeviceSettings>>).detail;
      if (!detail || typeof detail !== 'object') return;
      const current = deviceSettingsRef.current;
      const next: DeviceSettings = {
        minReputation:
          typeof detail.minReputation === 'number' && Number.isFinite(detail.minReputation)
            ? detail.minReputation
            : current.minReputation,
        unknownPayerPolicy:
          detail.unknownPayerPolicy === 'exclude' || detail.unknownPayerPolicy === 'include'
            ? detail.unknownPayerPolicy
            : current.unknownPayerPolicy,
      };
      deviceSettingsRef.current = next;
      setDeviceSettings(next);
    };
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged);
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged);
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
      minReputation: deviceSettings.minReputation,
      unknownPayerPolicy: deviceSettings.unknownPayerPolicy,
      notificationPreferences: activeNotificationPreferences,
    }),
    [deviceSettings, activeNotificationPreferences]
  );

  const saveDeviceSettings = useCallback((updated: DeviceSettings) => {
    deviceSettingsRef.current = updated;
    setDeviceSettings(updated);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(serializeDeviceSettings(updated)));
    } catch (e) {
      console.error('Failed to save LP settings', e);
    }
    window.dispatchEvent(new CustomEvent(SETTINGS_CHANGED_EVENT, { detail: updated }));
  }, []);

  const updateSettings = useCallback(
    (newSettings: Partial<LPSettings>) => {
      const current = deviceSettingsRef.current;
      const next: DeviceSettings = {
        minReputation:
          typeof newSettings.minReputation === 'number' && Number.isFinite(newSettings.minReputation)
            ? newSettings.minReputation
            : current.minReputation,
        unknownPayerPolicy:
          newSettings.unknownPayerPolicy === 'exclude' ||
          newSettings.unknownPayerPolicy === 'include'
            ? newSettings.unknownPayerPolicy
            : current.unknownPayerPolicy,
      };
      saveDeviceSettings(next);
    },
    [saveDeviceSettings]
  );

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
