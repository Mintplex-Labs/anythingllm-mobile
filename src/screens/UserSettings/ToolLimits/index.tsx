import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import SafeView, { usePageColumn } from '@/components/SafeView';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import { showToast } from '@/utils/Notification';
import { DEFAULT_TOOL_LIMITS, getToolLimits, isValidToolLimit, setToolLimit, type ToolLimitProviderType } from '@/utils/ToolsManager/toolLimits';
import { IWorkspacePageKey } from '../index';

interface ToolLimitsProps {
  goToPage: (page: IWorkspacePageKey) => void;
}

/**
 * Settings > Tool calling > Tool limits: the most tools offered to the model in one reply, set apart
 * for cloud providers and on-device models. With more tools enabled than the limit, only the most
 * relevant ones for the prompt are offered. Applies to every workspace and saves as it is typed.
 */
export default function ToolLimits({ goToPage }: ToolLimitsProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const column = usePageColumn();
  const [limits, setLimits] = useState<Record<ToolLimitProviderType, number> | null>(null);
  const goBack = () => {
    goToPage('main');
    return true;
  };
  useHighjackBackButtonPress(goBack);

  useEffect(() => {
    getToolLimits().then(setLimits);
  }, []);

  return (
    <SafeView
      scrollable={false}
      safeAreaClassNames="pt-[21px]"
      containerClassNames="flex flex-col flex-1"
      safeAreaStyle={{ backgroundColor: palette.bgElevated }}>
      {/* Header */}
      <View
        style={[{ paddingTop: insets.top, paddingBottom: 20 }, column]}
        className="w-full flex flex-row items-center justify-center relative">
        <TouchableOpacity onPress={goBack} style={{ top: insets.top + 2 }} className="absolute left-0 flex flex-row items-center gap-2">
          <ArrowLeft size={24} color={palette.icon} weight="bold" />
        </TouchableOpacity>
        <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('settings.utility.tool_limits')}</Text>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} className="flex-1">
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 24 }, column]}>
          <Text style={{ color: palette.textSecondary }} className="text-sm">
            {t('settings.tool_limits.description')}
          </Text>
          {limits && (
            <>
              <LimitInput
                providerType="cloud"
                label={t('settings.tool_limits.cloud_label')}
                hint={t('settings.tool_limits.cloud_hint', { limit: DEFAULT_TOOL_LIMITS.cloud })}
                initialValue={limits.cloud}
              />
              <LimitInput
                providerType="on-device"
                label={t('settings.tool_limits.on_device_label')}
                hint={t('settings.tool_limits.on_device_hint', { limit: DEFAULT_TOOL_LIMITS['on-device'] })}
                initialValue={limits['on-device']}
              />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeView>
  );
}

function LimitInput({ providerType, label, hint, initialValue }: { providerType: ToolLimitProviderType; label: string; hint: string; initialValue: number }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const defaultValue = DEFAULT_TOOL_LIMITS[providerType];
  // The raw text is kept apart from the saved number so the input can be emptied while retyping.
  const [text, setText] = useState(String(initialValue));
  const [saved, setSaved] = useState(initialValue);
  const parsed = /^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN;
  const invalid = text.trim() !== '' && !isValidToolLimit(parsed);

  async function save(value: number) {
    if (value === saved) return;
    const previous = saved;
    setSaved(value);
    try {
      await setToolLimit(providerType, value);
    } catch (e) {
      console.error('[ToolLimits] could not save tool limit', e);
      setSaved(previous);
      setText(String(previous));
      showToast(t('settings.update_failed'));
    }
  }

  function onChangeText(next: string) {
    const digits = next.replace(/[^\d]/g, '');
    setText(digits);
    const value = Number(digits);
    if (digits !== '' && isValidToolLimit(value)) save(value);
  }

  function reset() {
    setText(String(defaultValue));
    save(defaultValue);
  }

  return (
    <View className="w-full flex flex-col" style={{ gap: 10 }}>
      <View className="flex flex-row items-center justify-between">
        <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">{label}</Text>
        {(saved !== defaultValue || text !== String(defaultValue)) && (
          <TouchableOpacity onPress={reset} hitSlop={8} accessibilityRole="button">
            <Text className="text-white light:text-[#0E0F0F] text-sm">{t('common.reset')}</Text>
          </TouchableOpacity>
        )}
      </View>
      <TextInput
        keyboardType="number-pad"
        maxLength={4}
        accessibilityLabel={label}
        style={{
          backgroundColor: palette.surfaceRaised,
          textAlignVertical: 'center',
          padding: 16,
          borderWidth: 1,
          borderColor: invalid ? palette.danger : 'transparent',
        }}
        className="rounded-lg text-white light:text-[#0E0F0F] text-left"
        placeholderTextColor={isLight ? palette.placeholder : 'rgba(255,255,255,0.5)'}
        value={text}
        onChangeText={onChangeText}
        // Leaving it empty or invalid keeps the last saved limit
        onBlur={() => setText(String(saved))}
        placeholder={String(defaultValue)}
      />
      {invalid && <Text style={{ color: palette.danger }} className="text-sm">{t('settings.tool_limits.min_error')}</Text>}
      <Text style={{ color: palette.textSecondary }} className="text-sm">{hint}</Text>
    </View>
  );
}
