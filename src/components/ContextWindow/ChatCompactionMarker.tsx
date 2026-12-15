import React, { useEffect, useState } from 'react';
import { Text, TouchableOpacity, View, type LayoutChangeEvent } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useTranslation } from 'react-i18next';
import { useIsLightMode } from '@/hooks/usePalette';
import { nFormatter } from '@/utils/formatters';
import { type ChatSummaryType } from '@/database/models/WorkspaceChatSummary';

/** Upstream's Tailwind colors: zinc-600 / slate-300 lines with zinc-400 / slate-500 text, a step lighter while pending */
const MARKER_COLORS = {
  dark: { line: '#52525B', pendingLine: '#71717A', label: '#A1A1AA' },
  light: { line: '#CBD5E1', pendingLine: '#94A3B8', label: '#64748B' },
};

const WAVE_HEIGHT = 8;
/** One rise or fall of the wave; a full wave is twice this */
const HALF_WAVE = 8;

/**
 * The break in the chat list where the chat was summarized. The chats above it stay visible, but the model is
 * given their summary instead. Tapping it opens that summary. While a summary is being written it shows the
 * progress, pulses, and cannot be tapped.
 */
export default function ChatCompactionMarker({
  summary,
  pending,
  onPress,
}: {
  summary: ChatSummaryType | null;
  /** Progress of the summary being written, null once it is saved */
  pending: { step: number; steps: number } | null;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const isLight = useIsLightMode();
  const colors = MARKER_COLORS[isLight ? 'light' : 'dark'];
  const pulse = useSharedValue(1);
  const isPending = !!pending;

  useEffect(() => {
    if (isPending) {
      pulse.value = withRepeat(withTiming(0.4, { duration: 1000, easing: Easing.inOut(Easing.ease) }), -1, true);
    } else {
      cancelAnimation(pulse);
      pulse.value = 1;
    }
    return () => cancelAnimation(pulse);
  }, [isPending, pulse]);

  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  if (pending) {
    const label = pending.steps > 1 ? t('compaction.summarizing_step', { step: pending.step, steps: pending.steps }) : t('compaction.summarizing');
    return (
      <View className="flex flex-row w-full items-center" style={{ gap: 12, marginVertical: 20 }} accessibilityRole="progressbar" accessibilityLabel={label}>
        <Squiggle color={colors.pendingLine} />
        <Animated.View style={[{ flexShrink: 1 }, pulseStyle]}>
          <Text style={{ color: colors.label }} className="text-xs" numberOfLines={1}>
            {label}
          </Text>
        </Animated.View>
        <Squiggle color={colors.pendingLine} />
      </View>
    );
  }

  const originalTokens = summary?.originalTokens ?? 0;
  const label = `${t('compaction.summarized')}${originalTokens > 0 ? ` · ${t('compaction.tokens', { tokens: nFormatter(originalTokens) })}` : ''}`;
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.6}
      hitSlop={{ top: 12, bottom: 12, left: 0, right: 0 }}
      className="flex flex-row w-full items-center"
      style={{ gap: 12, marginVertical: 20, minHeight: 24 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t('compaction.view_summary')}>
      <Squiggle color={colors.line} />
      <Text style={{ color: colors.label, flexShrink: 1 }} className="text-xs" numberOfLines={1}>{label}</Text>
      <Squiggle color={colors.line} />
    </TouchableOpacity>
  );
}

/**
 * A wavy line that fills the width it is given. The path is built for the measured width, so it repeats
 * rather than stretches when the layout gets wider, and the last partial wave is clipped at the edge.
 */
function Squiggle({ color }: { color: string }) {
  const [width, setWidth] = useState(0);
  const handleLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next !== width) setWidth(next);
  };
  // M0 4 Q4 0 8 4 T16 4 ... : one curve up, then each smooth "t" segment mirrors the last.
  const segments = Math.ceil(width / HALF_WAVE);
  const d = segments > 0 ? `M0 ${WAVE_HEIGHT / 2} q${HALF_WAVE / 2} -${WAVE_HEIGHT / 2} ${HALF_WAVE} 0${` t${HALF_WAVE} 0`.repeat(Math.max(0, segments - 1))}` : '';
  return (
    <View style={{ flex: 1, minWidth: 0, height: WAVE_HEIGHT }} onLayout={handleLayout} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {width > 0 && (
        <Svg width={width} height={WAVE_HEIGHT}>
          <Path d={d} stroke={color} strokeWidth={1.25} fill="none" />
        </Svg>
      )}
    </View>
  );
}
