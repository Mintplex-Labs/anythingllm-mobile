import { useMemo } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Markdown, { MarkdownIt } from 'react-native-markdown-display';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import type { Palette } from '@/utils/palette';
import useWideLayout from '@/hooks/useWideLayout';

const markdownIt = MarkdownIt({ typographer: true });

const createMdStyles = (palette: Palette, isLight: boolean) => StyleSheet.create({
  body: { color: palette.text, fontSize: 15, lineHeight: 22 },
  heading1: {
    color: palette.text,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 12,
  },
  heading2: {
    color: palette.text,
    fontSize: 17,
    fontWeight: '600',
    marginBottom: 8,
  },
  bullet_list_icon: { color: palette.textSecondary, fontSize: 14, marginTop: 2 },
  list_item: { marginVertical: 3 },
  strong: { color: palette.text, fontWeight: '600' },
  code_inline: {
    color: palette.text,
    backgroundColor: isLight ? palette.accentSurface : 'rgba(178,221,255,0.2)',
    borderRadius: 4,
    paddingHorizontal: 4,
    fontFamily: 'monospace',
  },
  link: { color: palette.accent, textDecorationLine: 'underline' },
});

export default function ChangelogModal({
  visible,
  content,
  onClose,
}: {
  visible: boolean;
  content: string;
  onClose: () => void;
}) {
  const palette = usePalette();
  const isLight = useIsLightMode();
  const mdStyles = useMemo(() => createMdStyles(palette, isLight), [palette, isLight]);
  const { isWide } = useWideLayout();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={[styles.card, { backgroundColor: palette.surface }, isWide && styles.wideCard]}>
          <ScrollView
            showsVerticalScrollIndicator
            contentContainerStyle={{ paddingBottom: 8 }}>
            <Pressable onPress={e => e.stopPropagation()}>
              <Markdown markdownit={markdownIt} style={mdStyles}>
                {content}
              </Markdown>
            </Pressable>
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    borderRadius: 12,
    padding: 20,
    maxHeight: '70%',
    width: '100%',
  },
  // Readable line length on a tablet or desktop window instead of spanning it
  wideCard: { maxWidth: 560 },
});
