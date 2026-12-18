import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { useWallet } from '@/context/WalletContext';
import type { NotificationCategory } from '@/context/NotificationContext';
import type { UnknownPayerPolicy } from '@/utils/risk';

const SETTINGS_KEY = 'iln-lp-settings';
/** Notifies other mounted `useLPSettings` instances, e.g. the page behind the settings modal. */
const SETTINGS_CHANGED_EVENT = 'iln:lp-settings-changed';

export interface NotificationPreferences {
  categories: Record<NotificationCategory, boolean>;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  email: string;
}

interface LPSettings {
  minReputation: number;
  /** Applies only while `minReputation` is above zero. */
  unknownPayerPolicy: UnknownPayerPolicy;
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

const DEFAULT_SETTINGS: LPSettings = {
  minReputation: 0,
  unknownPayerPolicy: 'include',
  notificationPreferences: DEFAULT_NOTIFICATION_PREFERENCES,
};

export function useLPSettings() {
  const { address } = useWallet();
  const [settings, setSettings] = useState<LPSettings>(DEFAULT_SETTINGS);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(SETTINGS_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        setSettings({
          ...DEFAULT_SETTINGS,
          ...parsed,
          unknownPayerPolicy: parsed.unknownPayerPolicy === 'exclude' ? 'exclude' : 'include',
          notificationPreferences: {
            ...DEFAULT_NOTIFICATION_PREFERENCES,
            ...(parsed.notificationPreferences ?? {}),
            categories: {
              ...DEFAULT_NOTIFICATION_PREFERENCES.categories,
              ...(parsed.notificationPreferences?.categories ?? {}),
            },
          },
        });
      }
    } catch (e) {
      console.error('Failed to load LP settings', e);
    } finally {
      setIsLoaded(true);
    }
  }, []);

  useEffect(() => {
    const onSettingsChanged = (event: Event) => {
      setSettings((event as CustomEvent<LPSettings>).detail);
    };
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged);
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged);
  }, []);

  const saveSettings = useCallback((updated: LPSettings) => {
    setSettings(updated);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent(SETTINGS_CHANGED_EVENT, { detail: updated }));
  }, []);

  const updateSettings = (newSettings: Partial<LPSettings>) => {
    saveSettings({ ...settings, ...newSettings });
  };

  const updateNotificationPreferences = useCallback(
    (partial: Partial<NotificationPreferences>) => {
      const updatedPrefs: NotificationPreferences = {
        ...settings.notificationPreferences,
        ...partial,
        categories: {
          ...settings.notificationPreferences.categories,
          ...(partial.categories ?? {}),
        },
      };

      saveSettings({ ...settings, notificationPreferences: updatedPrefs });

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
    [settings, address, saveSettings]
  );

  return {
    settings,
    updateSettings,
    updateNotificationPreferences,
    isLoaded,
  };
}
