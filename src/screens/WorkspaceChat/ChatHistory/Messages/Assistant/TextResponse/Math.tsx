import { memo, useMemo } from 'react';
import { ScrollView, Text, View, useWindowDimensions, type TextStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { texToSvg } from '@/utils/markdown/texToSvg';

/** Size of the chat's body text, which sets no fontSize of its own: React Native's default. */
const BODY_FONT_SIZE = 14;
/** MathJax's glyphs run a little small next to the body font. */
const MATH_SCALE = 1.15;

function useEmSize() {
  return BODY_FONT_SIZE * MATH_SCALE * useWindowDimensions().fontScale;
}

const CLOSERS: Record<string, string> = { $: '$', $$: '$$', '\\(': '\\)', '\\[': '\\]' };

/** Inline formula, drawn in the line of text. Invalid TeX falls back to its source as inline code. */
export const MathInline = memo(function MathInline({ tex, markup, display, color, fallbackStyle }: {
  tex: string;
  markup: string;
  display: boolean;
  color: string;
  fallbackStyle: TextStyle;
}) {
  const em = useEmSize();
  const svg = useMemo(() => texToSvg(tex, display), [tex, display]);
  if (!svg) return <Text style={fallbackStyle}>{`${markup}${tex}${CLOSERS[markup] ?? ''}`}</Text>;
  // An inline view sits on the baseline, so drop it by the formula's depth to line the baselines up.
  return (
    <View style={{ width: svg.width * em, height: svg.height * em, transform: [{ translateY: svg.depth * em }] }}>
      <SvgXml xml={svg.xml} width={svg.width * em} height={svg.height * em} color={color} />
    </View>
  );
});

/** Display formula on its own line, centred, scrolling sideways when wider than the message. */
export const MathBlock = memo(function MathBlock({ tex, color, fallbackStyle }: {
  tex: string;
  color: string;
  fallbackStyle: TextStyle;
}) {
  const em = useEmSize();
  const svg = useMemo(() => texToSvg(tex, true), [tex]);
  if (!svg) return <Text style={[fallbackStyle, { marginVertical: 8 }]}>{tex}</Text>;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginVertical: 8 }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
      <SvgXml xml={svg.xml} width={svg.width * em} height={svg.height * em} color={color} />
    </ScrollView>
  );
});
