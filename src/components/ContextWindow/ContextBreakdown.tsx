import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { Broom, Notepad } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import { tKey } from '@/i18n';
import { MenuRow, useSheetColors } from '@/components/SheetMenu';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import { nFormatter, toPercentString } from '@/utils/formatters';
import { contextNearlyFull, contextUsageRatio } from './ContextUsageRing';
import { type ChatSummaryType } from '@/database/models/WorkspaceChatSummary';
import { COMPACT_OFFERED_AT } from '@/utils/chat/compaction';
import { type ContextUsage } from '@/utils/chat/contextUsage';

type PartKey = keyof ContextUsage['breakdown'];

/** The parts of the context window in the order they are drawn, with upstream's Tailwind 400 colors. */
const PARTS: { key: PartKey; label: string; color: string }[] = [
  { key: 'system', label: tKey('context_window.parts.system'), color: '#94A3B8' }, // slate-400
  { key: 'tools', label: tKey('context_window.parts.tools'), color: '#A78BFA' }, // violet-400
  { key: 'chat', label: tKey('context_window.parts.chat'), color: '#38BDF8' }, // sky-400
  { key: 'files', label: tKey('context_window.parts.files'), color: '#34D399' }, // emerald-400
  { key: 'other', label: tKey('context_window.parts.other'), color: '#FBBF24' }, // amber-400
];

/** Space between bar segments, echoing the notch in the ring */
const BAR_GAP = 2;
const BAR_HEIGHT = 8;
/** Smallest a used part may be drawn, so a tiny part still shows */
const MIN_SEGMENT_WIDTH = 3;

/** orange-600 in light mode reads better on the pale sheet than orange-500 */
const NEARLY_FULL_TEXT = { dark: '#F97316', light: '#EA580C' };

/**
 * Bottom sheet content that shows how full the context window is, what is taking up the space, and the
 * action to summarize the chat. It has no sheet of its own: put it inside one.
 */
export default function ContextBreakdown({
  usage,
  contextWindow,
  compaction,
  canCompact,
  onCompact,
  onStopCompaction,
  latestSummary,
  onViewSummary,
}: {
  /** null when the usage is not known yet */
  usage: ContextUsage | null;
  /** Context window of the model, null when unknown */
  contextWindow: number | null;
  /** Progress of a running summary, null when none is running */
  compaction: { step: number; steps: number } | null;
  canCompact: boolean;
  onCompact: () => void;
  onStopCompaction: () => void;
  /** The newest summary of this thread, if it was ever compacted */
  latestSummary: ChatSummaryType | null;
  onViewSummary: () => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const { mutedText, rowIconBackground } = useSheetColors();

  const total = usage?.total ?? 0;
  const windowTokens = Number(contextWindow);
  const windowKnown = Number.isFinite(windowTokens) && windowTokens > 0;
  const ratio = contextUsageRatio(total, contextWindow);
  const nearlyFull = windowKnown && contextNearlyFull(ratio);
  const usageColor = nearlyFull ? NEARLY_FULL_TEXT[isLight ? 'light' : 'dark'] : mutedText;
  const parts = PARTS.map((part) => ({ ...part, tokens: Math.max(0, usage?.breakdown?.[part.key] ?? 0) })).filter((part) => part.tokens > 0);
  // Usage can be estimated above the window; then the parts share the whole bar and no free space is left.
  const freeTokens = windowKnown ? Math.max(0, windowTokens - total) : 0;
  const emphasizeCompact = windowKnown && ratio >= COMPACT_OFFERED_AT;

  return (
    <View style={{ gap: 14 }}>
      <View className="flex flex-row items-center justify-between" style={{ gap: 12 }}>
        <Text style={{ color: palette.text }} className="text-lg font-medium">{t('context_window.title')}</Text>
        {!!usage && (
          <Text style={{ color: usageColor, flexShrink: 1, textAlign: 'right' }} className="text-sm" numberOfLines={1}>
            {t('context_window.usage', { used: nFormatter(total), window: windowKnown ? nFormatter(windowTokens) : '--' })}
            {windowKnown && ` (${toPercentString(ratio)})`}
          </Text>
        )}
      </View>

      {!usage ? (
        <Text style={{ color: mutedText }} className="text-sm">{t('context_window.not_available')}</Text>
      ) : (
        <>
          {windowKnown && (
            <View className="flex flex-col items-center" style={{ gap: 14, paddingTop: 2 }}>
              <View
                className="flex flex-row w-full"
                style={{ gap: BAR_GAP, height: BAR_HEIGHT }}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants">
                {parts.map((part) => (
                  <View
                    key={part.key}
                    style={{ flexGrow: part.tokens, flexBasis: 0, minWidth: MIN_SEGMENT_WIDTH, borderRadius: BAR_HEIGHT / 2, backgroundColor: part.color }}
                  />
                ))}
                {freeTokens > 0 && (
                  <View style={{ flexGrow: freeTokens, flexBasis: 0, borderRadius: BAR_HEIGHT / 2, backgroundColor: rowIconBackground }} />
                )}
              </View>
            </View>
          )}

          {parts.length > 0 && (
            <View style={{ gap: 6 }}>
              {parts.map((part) => (
                <View key={part.key} className="flex flex-row items-center" style={{ gap: 8 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: part.color }} />
                  <Text style={{ color: palette.text, flex: 1 }} className="text-sm" numberOfLines={1}>
                    {t(part.label)}
                  </Text>
                  <Text style={{ color: mutedText, fontVariant: ['tabular-nums'] }} className="text-sm">
                    {nFormatter(part.tokens)}
                    {windowKnown && ` · ${toPercentString(part.tokens / windowTokens, 1)}`}
                  </Text>
                </View>
              ))}
            </View>
          )}

          <Text style={{ color: mutedText }} className="text-xs">{t('context_window.estimates')}</Text>
        </>
      )}

      {compaction ? (
        <View style={{ gap: 10, paddingVertical: 10, paddingLeft: 14, paddingRight: 8, backgroundColor: rowIconBackground }} className="flex flex-row items-center rounded-xl">
          <ActivityIndicator color={palette.icon} size="small" />
          <Text style={{ color: palette.text, flex: 1 }} className="text-base" accessibilityLiveRegion="polite">
            {compaction.steps > 1
              ? t('compaction.summarizing_step', { step: compaction.step, steps: compaction.steps })
              : t('compaction.summarizing')}
          </Text>
          <TouchableOpacity
            onPress={onStopCompaction}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={{ paddingVertical: 6, paddingHorizontal: 14, backgroundColor: palette.inverse }}
            className="rounded-lg"
            accessibilityRole="button">
            <Text style={{ color: palette.onInverse }} className="text-sm font-semibold">{t('common.stop')}</Text>
          </TouchableOpacity>
        </View>
      ) : canCompact ? (
        <TouchableOpacity
          onPress={onCompact}
          style={{ gap: 8, paddingVertical: 14, backgroundColor: emphasizeCompact ? palette.inverse : rowIconBackground }}
          className="flex flex-row items-center justify-center rounded-xl"
          accessibilityRole="button">
          <Broom size={20} color={emphasizeCompact ? palette.onInverse : palette.icon} />
          <Text style={{ color: emphasizeCompact ? palette.onInverse : palette.text }} className="text-base font-semibold">
            {t('compaction.compact_chat')}
          </Text>
        </TouchableOpacity>
      ) : null}

      {!!latestSummary && (
        <MenuRow
          icon={<Notepad size={22} color={palette.icon} />}
          title={t('compaction.view_summary')}
          description={t('compaction.view_summary_description', {
            count: latestSummary.chatCount,
            tokens: nFormatter(Math.max(0, latestSummary.originalTokens - latestSummary.summaryTokens)),
          })}
          onPress={onViewSummary}
        />
      )}
    </View>
  );
}
