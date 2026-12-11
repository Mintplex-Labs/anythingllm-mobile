import { memo, useMemo, useState } from 'react';
import { View, TouchableOpacity, Text } from 'react-native';
import Markdown, { MarkdownIt } from 'react-native-markdown-display';
import { type WorkspaceChatResponseType } from '@/database/models/WorkspaceChat';
import { markdownTheme } from './rules';
import { useAppColorScheme } from '@/hooks/usePalette';
import { useTranslation } from 'react-i18next';
import useWideLayout from '@/hooks/useWideLayout';
import { formatDuration, formatGroupedNumber, formatNumber } from '@/utils/formatters';
import mathPlugin from '@/utils/markdown/mathPlugin';

/**
 * One parser for every message. The library builds a fresh MarkdownIt instance
 * per render when none is supplied, which is wasted work on every stream flush.
 */
const markdownIt = MarkdownIt({ typographer: true, linkify: true }).use(mathPlugin);

/** Images fill the message width, which suits a phone. The wide layout's column would blow them up, so cap them there. */
const WIDE_IMAGE_MAX_WIDTH = 480;

export default memo(function TextResponseContainer({
  uuid,
  textResponse,
  metrics,
  onLongPress,
}: {
  uuid?: string;
  textResponse?: string;
  metrics?: WorkspaceChatResponseType['metrics'];
  /** Opens the message actions sheet for this pair (copy, delete, fork) */
  onLongPress?: () => void;
}) {
  const { t } = useTranslation();
  const [showMetrics, setShowMetrics] = useState(false);
  const { rules: markdownRules, styles: themeStyles } = markdownTheme(useAppColorScheme());
  const { isWide } = useWideLayout();
  const markdownStyles = useMemo(
    () => (isWide ? { ...themeStyles, image: { ...(themeStyles as any).image, maxWidth: WIDE_IMAGE_MAX_WIDTH } } : themeStyles),
    [themeStyles, isWide],
  );
  if (!textResponse) return null;
  const totalTokens = Number(metrics?.total_tokens) || 0;

  const handlePress = () => {
    if (!metrics) return;
    setShowMetrics(!showMetrics);
  };

  return (
    <View key={`${uuid}-text-response-container`} className="flex flex-row items-start w-full justify-start">
      <TouchableOpacity
        onPress={handlePress}
        onLongPress={onLongPress}
        delayLongPress={500}
        activeOpacity={0.7}
        style={{ width: '100%' }}>
        <Markdown markdownit={markdownIt} rules={markdownRules} style={markdownStyles} mergeStyle={false}>{textResponse}</Markdown>
        {showMetrics && !!metrics && (
          <View className="flex flex-row w-full px-2 justify-end items-center gap-1">
            <Text className="text-sm text-gray-500 light:text-[#9CA3AF]">
              {t('chat.metrics.tokens', { count: totalTokens, value: formatNumber(totalTokens, 1) })}
            </Text>
            <Text className="text-sm text-gray-500 light:text-[#9CA3AF]">•</Text>
            <Text className="text-sm text-gray-500 light:text-[#9CA3AF]">{formatDuration(Number(metrics.duration))}</Text>
            <Text className="text-sm text-gray-500 light:text-[#9CA3AF]">•</Text>
            <Text className="text-sm text-gray-500 light:text-[#9CA3AF]">{formatGroupedNumber(Number(metrics.outputTps))} tok/s</Text>
          </View>
        )}
      </TouchableOpacity>
    </View>
  );
});
