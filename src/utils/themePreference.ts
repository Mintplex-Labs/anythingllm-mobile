import { Appearance, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemePreference = 'system' | 'light' | 'dark';
export const THEME_PREFERENCES: ThemePreference[] = ['system', 'light', 'dark'];

const STORAGE_KEY = 'anythingllm_theme_preference';

// Android 9 and older have no system theme, yet React Native reports them as light.
const hasSystemTheme = Platform.OS !== 'android' || Platform.Version >= 29;

let preference: ThemePreference = 'system';

function apply() {
  if (preference !== 'system') return Appearance.setColorScheme(preference);
  // Dark is the app's base style, so it is also what "system" means on a device with no system theme.
  if (!hasSystemTheme) return Appearance.setColorScheme('dark');
  Appearance.setColorScheme(null);
  if (!Appearance.getColorScheme()) Appearance.setColorScheme('dark');
}

/** The theme picked in Settings. "system" until one is picked. */
export function currentThemePreference(): ThemePreference {
  return preference;
}

let hydration: Promise<void> | null = null;
/**
 * Apply the theme the user picked in Settings, or the system's when none was. Safe to call many times.
 * The system theme is applied right away, so the app is never in the wrong one while the saved pick loads.
 */
export function hydrateThemePreference(): Promise<void> {
  if (!hydration) {
    apply();
    hydration = AsyncStorage.getItem(STORAGE_KEY)
      .then(saved => {
        if (saved === 'light' || saved === 'dark') {
          preference = saved;
          apply();
        }
      })
      .catch(() => {});
  }
  return hydration;
}

/** Switch the theme and remember it across launches. */
export async function setThemePreference(next: ThemePreference) {
  preference = next;
  apply();
  await AsyncStorage.setItem(STORAGE_KEY, next);
}
