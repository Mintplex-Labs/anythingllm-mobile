import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { CaretLeft, CaretRight } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';

/** Shared palette for the option sheets (thread menu, message actions, ...) in dark mode. Use `useSheetColors` to follow the color scheme. */
export const SHEET_BACKGROUND = '#1B1B1E';
export const ROW_ICON_BACKGROUND = '#3f3f42';
export const MUTED_TEXT = '#9F9FA0';
export const SUCCESS = '#46C08A';
export const DANGER = '#F97066';

/** The option sheet colors for the color scheme on screen. */
export function useSheetColors() {
  const palette = usePalette();
  const isLight = useIsLightMode();
  return {
    sheetBackground: isLight ? palette.surface : SHEET_BACKGROUND,
    rowIconBackground: isLight ? palette.surfaceActive : ROW_ICON_BACKGROUND,
    mutedText: isLight ? palette.textSecondary : MUTED_TEXT,
    success: isLight ? palette.success : SUCCESS,
    danger: isLight ? palette.danger : DANGER,
  };
}

/** Centered title with optional back caret and a single-line muted subtitle */
export function SheetHeader({ title, subtitle, onBack }: { title: string; subtitle?: string; onBack?: () => void }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const { mutedText } = useSheetColors();
  return (
    <View style={{ marginBottom: 18 }} className="flex flex-col items-center">
      <View className="flex w-full flex-row items-center justify-center" style={{ minHeight: 28 }}>
        {onBack && (
          <TouchableOpacity
            onPress={onBack}
            style={{ position: 'absolute', left: 0 }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel={t('common.back')}>
            <CaretLeft size={24} color={palette.icon} />
          </TouchableOpacity>
        )}
        <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{title}</Text>
      </View>
      {!!subtitle && (
        <Text numberOfLines={1} ellipsizeMode="tail" style={{ color: mutedText, marginTop: 2, maxWidth: '80%' }} className="text-sm">
          {subtitle}
        </Text>
      )}
    </View>
  );
}

/** One tappable option: circular icon chip, title, optional description and a trailing caret */
export function MenuRow({
  icon,
  title,
  description,
  onPress,
  disabled = false,
  trailing,
  titleColor,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  onPress: () => void;
  disabled?: boolean;
  /** Right-hand slot. Defaults to a caret; pass `null` to render nothing. */
  trailing?: React.ReactNode;
  /** Defaults to the scheme's text color */
  titleColor?: string;
}) {
  const palette = usePalette();
  const { rowIconBackground, mutedText } = useSheetColors();
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      style={{ gap: 14, paddingVertical: 10, opacity: disabled ? 0.5 : 1 }}
      className="flex flex-row items-center">
      <View style={{ backgroundColor: rowIconBackground, width: 44, height: 44 }} className="flex items-center justify-center rounded-full">
        {icon}
      </View>
      <View className="flex-1 flex flex-col">
        <Text style={{ color: titleColor ?? palette.text }} className="text-lg font-medium">{title}</Text>
        {!!description && <Text style={{ color: mutedText }} className="text-sm">{description}</Text>}
      </View>
      {trailing === undefined ? <CaretRight size={20} color={mutedText} /> : trailing}
    </TouchableOpacity>
  );
}
