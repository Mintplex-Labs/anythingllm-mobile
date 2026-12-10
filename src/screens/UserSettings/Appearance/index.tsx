import { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, CheckCircle, DeviceMobile, Moon, Sun, type Icon } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import SafeView from '@/components/SafeView';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import { PAGE_MAX_WIDTH } from '@/hooks/useWideLayout';
import { tKey } from '@/i18n';
import {
  THEME_PREFERENCES,
  currentThemePreference,
  setThemePreference,
  type ThemePreference,
} from '@/utils/themePreference';
import { IWorkspacePageKey } from '../index';

interface AppearanceSettingsProps {
  goToPage: (page: IWorkspacePageKey) => void;
}

export const THEME_OPTIONS: Record<ThemePreference, { icon: Icon; title: string; description: string }> = {
  system: {
    icon: DeviceMobile,
    title: tKey('appearance.system'),
    description: tKey('appearance.system_description'),
  },
  light: { icon: Sun, title: tKey('appearance.light'), description: tKey('appearance.light_description') },
  dark: { icon: Moon, title: tKey('appearance.dark'), description: tKey('appearance.dark_description') },
};

/** Settings > Theme: follow the system, or always light or dark. Tapping one applies and saves it immediately. */
export default function AppearanceSettings({ goToPage }: AppearanceSettingsProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const selectedAccent = isLight ? '#0284C7' : '#36bffa';
  const insets = useSafeAreaInsets();
  const [active, setActive] = useState(currentThemePreference());
  const goBack = () => {
    goToPage('main');
    return true;
  };
  useHighjackBackButtonPress(goBack);

  function choose(next: ThemePreference) {
    setActive(next);
    setThemePreference(next).catch(() => {});
  }

  return (
    <SafeView
      scrollable={false}
      safeAreaClassNames="pt-[21px]"
      containerClassNames="flex flex-col flex-1"
      maxContentWidth={PAGE_MAX_WIDTH}
      safeAreaStyle={{ backgroundColor: palette.bgElevated }}>
      <View
        style={{ paddingTop: insets.top, paddingBottom: 20 }}
        className="w-full flex flex-row items-center justify-center relative">
        <TouchableOpacity onPress={goBack} style={{ top: insets.top + 2 }} className="absolute left-0 flex flex-row items-center gap-2">
          <ArrowLeft size={24} color={palette.icon} weight="bold" />
        </TouchableOpacity>
        <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('appearance.title')}</Text>
      </View>

      <View className="flex flex-col px-2" style={{ gap: 8 }}>
        {THEME_PREFERENCES.map(option => {
          const { icon: OptionIcon, title, description } = THEME_OPTIONS[option];
          const selected = option === active;
          return (
            <TouchableOpacity
              key={option}
              onPress={() => choose(option)}
              className="flex flex-row items-center rounded-lg px-4 py-3"
              style={{
                gap: 12,
                backgroundColor: selected ? palette.surfaceRaised : palette.surface,
                borderWidth: 1,
                borderColor: selected ? selectedAccent : 'transparent',
              }}>
              <OptionIcon size={22} color={palette.icon} />
              <View className="flex-1">
                <Text className="text-white light:text-[#0E0F0F] text-lg">{t(title)}</Text>
                <Text className="text-sm" style={{ color: palette.textSecondary }}>
                  {t(description)}
                </Text>
              </View>
              {selected && <CheckCircle size={22} color={selectedAccent} weight="fill" />}
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeView>
  );
}
