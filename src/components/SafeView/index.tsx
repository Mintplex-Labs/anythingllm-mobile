import { useMemo } from "react";
import { Edge, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { ScrollView, StyleProp, View, ViewStyle } from "react-native";
import LinearGradient from "react-native-linear-gradient";
import { useIsLightMode } from "@/hooks/usePalette";
import useWideLayout, { PAGE_MAX_WIDTH } from "@/hooks/useWideLayout";

/**
 * Style that narrows a page's content to a centered column of up to `maxWidth` in the wide layout,
 * so rows and inputs don't stretch across a tablet or desktop window. Undefined in the phone layout.
 * Put it on a header row and on a ScrollView's contentContainerStyle (not its style), so the scroll
 * view itself stays full width and scrolls from anywhere on the page.
 */
export function usePageColumn(maxWidth: number = PAGE_MAX_WIDTH): ViewStyle | undefined {
  const { isWide } = useWideLayout();
  return useMemo(
    () => (isWide ? { width: '100%', maxWidth, alignSelf: 'center' } : undefined),
    [isWide, maxWidth],
  );
}

interface SafeViewProps {
  edges?: Edge[];
  scrollable?: boolean;
  children: React.ReactNode;
  safeAreaStyle?: StyleProp<ViewStyle>;
  safeAreaClassNames?: string;
  containerClassNames?: string;
  applyInsets?: boolean;
  applyGradient?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
  /**
   * In the wide layout, narrow the content container to a centered column of this width (see
   * usePageColumn). When scrollable, the scroll view stays full width and only its content narrows.
   * Pages that scroll an inner ScrollView instead use usePageColumn on their own rows.
   */
  maxContentWidth?: number;
}

export default function SafeView({
  edges = [],
  scrollable = true,
  safeAreaStyle = {},
  safeAreaClassNames = 'bg-[--primary-bg]',
  containerClassNames = '',
  containerStyle = {},
  applyInsets = true,
  applyGradient = false,
  maxContentWidth,
  children
}: SafeViewProps) {
  const insets = useSafeAreaInsets();
  const isLight = useIsLightMode();
  const pageColumn = usePageColumn(maxContentWidth);
  const column = maxContentWidth ? pageColumn : undefined;
  const contentStyle = column ? [containerStyle, column] : containerStyle;
  const containerClassInitial = applyInsets ? `p-4 pb-[${insets.bottom}px]` : '';

  return (
    <SafeAreaView className={`h-full ${safeAreaClassNames}`} edges={edges} style={safeAreaStyle}>
      {applyGradient && (
        <LinearGradient
          pointerEvents="none"
          colors={[isLight ? '#DCEBF5' : '#213037', 'transparent']}
          start={{ x: 0, y: 1 }}
          end={{ x: 0, y: 0 }}
          style={{ flex: 1, zIndex: 0, position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
      )}

      {scrollable ? (
        <ScrollView contentContainerClassName={`${containerClassInitial} ${containerClassNames}`} contentContainerStyle={contentStyle}>
          {children}
        </ScrollView>
      ) : (
        <View className={`${containerClassInitial} ${containerClassNames}`} style={contentStyle}>
          {children}
        </View>
      )}
    </SafeAreaView>
  );
}