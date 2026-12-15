import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSheetColors } from '@/components/SheetMenu';
import usePalette, { useAppColorScheme, useIsLightMode } from '@/hooks/usePalette';
import { nFormatter, toPercentString } from '@/utils/formatters';
import ChatMarkdown from '@/screens/WorkspaceChat/ChatHistory/Messages/Assistant/TextResponse/ChatMarkdown';
import { markdownTheme } from '@/screens/WorkspaceChat/ChatHistory/Messages/Assistant/TextResponse/rules';
import { type ChatSummaryType } from '@/database/models/WorkspaceChatSummary';

/**
 * Bottom sheet content for one chat summary: what it is, what it saved, and the summary text the model is
 * given in place of the chats above the break. It has no sheet of its own: put it inside one.
 */
export default function CompactionDetails({ summary }: { summary: ChatSummaryType }) {
  const { t } = useTranslation();
  const { mutedText } = useSheetColors();
  const { rules, styles } = markdownTheme(useAppColorScheme());
  const originalTokens = Math.max(0, summary.originalTokens || 0);
  const summaryTokens = Math.max(0, summary.summaryTokens || 0);
  const savedTokens = Math.max(originalTokens - summaryTokens, 0);
  const tokens = (count: number) => t('compaction.tokens', { tokens: nFormatter(count) });

  return (
    <View style={{ gap: 16 }}>
      <Text style={{ color: mutedText }} className="text-sm">{t('compaction.description')}</Text>
      <View style={{ gap: 8 }}>
        <View className="flex flex-row" style={{ gap: 8 }}>
          <Stat label={t('compaction.chats_summarized')} value={nFormatter(summary.chatCount || 0)} />
          <Stat
            label={t('compaction.tokens_saved')}
            value={`~${nFormatter(savedTokens)}`}
            detail={originalTokens > 0 ? toPercentString(savedTokens / originalTokens) : null}
          />
        </View>
        <View className="flex flex-row" style={{ gap: 8 }}>
          <Stat label={t('compaction.before')} value={tokens(originalTokens)} />
          <Stat label={t('compaction.after')} value={tokens(summaryTokens)} />
        </View>
      </View>
      <ChatMarkdown rules={rules} style={styles}>{summary.summary || ''}</ChatMarkdown>
    </View>
  );
}

/** One tile of the 2x2 grid: small muted label over the value, with an optional muted detail after it */
function Stat({ label, value, detail = null }: { label: string; value: string; detail?: string | null }) {
  const palette = usePalette();
  const isLight = useIsLightMode();
  const { mutedText } = useSheetColors();
  return (
    // White tiles on the pale light sheet, raised gray tiles on the dark one.
    <View style={{ flex: 1, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: isLight ? palette.bg : palette.surfaceRaised }} className="rounded-lg">
      <Text style={{ color: mutedText }} className="text-xs" numberOfLines={1}>{label}</Text>
      <Text style={{ color: palette.text }} className="text-base font-medium" numberOfLines={1}>
        {value}
        {!!detail && <Text style={{ color: mutedText }} className="text-sm font-normal">{` (${detail})`}</Text>}
      </Text>
    </View>
  );
}
