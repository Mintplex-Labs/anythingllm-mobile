import React from 'react';
import { View, Text } from 'react-native';
import { Sparkle } from 'phosphor-react-native';
import { MEMORY_FIT_LABELS, MemoryFit } from '@/utils/models/memoryFit';
import { useTranslation } from 'react-i18next';
import { useIsLightMode } from '@/hooks/usePalette';

/**
 * Pills that describe how a model relates to the phone it is being viewed on.
 * Shared by the Hugging Face quant list, the catalog cards and the onboarding presets
 * so the same verdict looks the same everywhere.
 */

type BadgeSize = 'sm' | 'md';

const TEXT_SIZE: Record<BadgeSize, string> = {
  sm: 'text-[10px]',
  md: 'text-xs',
};
const PAD: Record<BadgeSize, string> = {
  sm: 'px-2 py-0.5',
  md: 'px-2.5 py-1',
};

/** Accent used for the "best for your device" callout: badge, card border and header copy. */
export const RECOMMENDED_COLOR = '#c4b5fd';
export const RECOMMENDED_BG = 'rgba(196, 181, 253, 0.18)';

/** The recommended accent for the active color scheme; the dark values are the constants above. */
export function recommendedColors(isLight: boolean) {
  return isLight
    ? { color: '#6D28D9', bg: 'rgba(109, 40, 217, 0.12)' }
    : { color: RECOMMENDED_COLOR, bg: RECOMMENDED_BG };
}

export function MemoryFitBadge({
  fit,
  size = 'sm',
  compact = false,
}: {
  fit: MemoryFit | null;
  size?: BadgeSize;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  // Only warn. A model that fits (or an unknown verdict) shows nothing, matching the HF picker.
  if (!fit || fit === 'ok') return null;
  const label = t(MEMORY_FIT_LABELS[fit][compact ? 'compact' : 'full']);
  const tone = fit === 'tight'
    ? { bg: 'bg-yellow-500/30', text: 'text-yellow-200 light:text-[#B54708]' }
    : { bg: 'bg-red-500/30', text: 'text-red-300 light:text-[#D92D20]' };
  return (
    <View className={`rounded-full ${PAD[size]} ${tone.bg}`}>
      <Text className={`${tone.text} ${TEXT_SIZE[size]} font-medium`}>{label}</Text>
    </View>
  );
}

export function RecommendedBadge({
  size = 'sm',
  label,
}: {
  size?: BadgeSize;
  label?: string;
}) {
  const { t } = useTranslation();
  const iconSize = size === 'sm' ? 10 : 12;
  const recommended = recommendedColors(useIsLightMode());
  return (
    <View
      className={`rounded-full flex-row items-center ${PAD[size]}`}
      style={{ backgroundColor: recommended.bg, gap: 4 }}>
      <Sparkle size={iconSize} color={recommended.color} weight="fill" />
      <Text className={`${TEXT_SIZE[size]} font-medium`} style={{ color: recommended.color }}>{label ?? t('models.recommended')}</Text>
    </View>
  );
}
