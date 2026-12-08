import React, { useMemo } from 'react';
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Warning } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import { describeLowMemory, LowMemoryStatus } from '@/utils/models/lowMemory';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import type { Palette } from '@/utils/palette';

export const LOW_MEMORY_COLOR = '#FBBF24';

/** The low memory warning color for the color scheme on screen. */
export function useLowMemoryColor() {
  const palette = usePalette();
  return useIsLightMode() ? palette.warning : LOW_MEMORY_COLOR;
}

function useStyles() {
  const palette = usePalette();
  const isLight = useIsLightMode();
  return useMemo(() => createStyles(palette, isLight), [palette, isLight]);
}

/**
 * Explains that the on-device model is short on free RAM. Used as the model chip's popover
 * (info only, "Got it") and as the once-per-launch warning before a prompt is sent, where
 * `onConfirm` adds a "Send anyway" button and `onClose` acts as cancel.
 *
 * StyleSheet instead of className: NativeWind does not reliably style content rendered inside an RN Modal.
 */
export default function LowMemoryModal({
  status,
  visible,
  onClose,
  onConfirm,
}: {
  status: LowMemoryStatus | null;
  visible: boolean;
  onClose: () => void;
  onConfirm?: () => void;
}) {
  const { t } = useTranslation();
  const styles = useStyles();
  const lowMemoryColor = useLowMemoryColor();
  if (!status) return null;
  const { title, advice, stats } = describeLowMemory(status);

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.card} onPress={e => e.stopPropagation()}>
          <View style={styles.header}>
            <View style={styles.iconBadge}>
              <Warning size={18} color={lowMemoryColor} weight="bold" />
            </View>
            <Text style={styles.title}>{title}</Text>
          </View>

          <View style={styles.stats}>
            <MemoryStat label={t('models.low_memory.free')} value={stats.free} highlight />
            <View style={styles.statDivider} />
            <MemoryStat label={t('models.low_memory.total')} value={stats.total} />
            <View style={styles.statDivider} />
            <MemoryStat label={status.loaded ? t('models.low_memory.model_loaded') : t('models.low_memory.model_needs')} value={stats.model} />
          </View>

          <Text style={styles.body}>{advice}</Text>

          <View style={styles.actions}>
            {onConfirm ? (
              <>
                <TouchableOpacity onPress={onClose} style={styles.secondaryButton} activeOpacity={0.7}>
                  <Text style={styles.secondaryButtonText}>{t('common.cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={onConfirm} style={styles.button} activeOpacity={0.7}>
                  <Text style={styles.buttonText}>{t('models.low_memory.send_anyway')}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity onPress={onClose} style={styles.button} activeOpacity={0.7}>
                <Text style={styles.buttonText}>{t('models.low_memory.got_it')}</Text>
              </TouchableOpacity>
            )}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function MemoryStat({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  const styles = useStyles();
  const lowMemoryColor = useLowMemoryColor();
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
      <Text style={[styles.statValue, highlight && { color: lowMemoryColor }]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

const createStyles = (palette: Palette, isLight: boolean) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: palette.surface,
    borderRadius: 16,
    padding: 20,
    gap: 16,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(251,191,36,0.12)',
  },
  title: { color: palette.text, fontSize: 17, fontWeight: '600' },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: palette.surfaceRaised,
    borderRadius: 12,
    paddingVertical: 12,
  },
  stat: { flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: 4 },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: isLight ? palette.borderSubtle : 'rgba(255,255,255,0.12)' },
  statLabel: { color: palette.textSecondary, fontSize: 12 },
  statValue: { color: palette.text, fontSize: 15, fontWeight: '600' },
  body: { color: isLight ? '#3F3F46' : '#C4C4C7', fontSize: 14, lineHeight: 21 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  button: {
    backgroundColor: palette.overlay,
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  buttonText: { color: palette.text, fontSize: 14, fontWeight: '500' },
  secondaryButton: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  secondaryButtonText: { color: palette.textSecondary, fontSize: 14, fontWeight: '500' },
});
