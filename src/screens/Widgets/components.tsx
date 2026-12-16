import React, { useCallback } from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { BottomSheetBackdrop, BottomSheetView, type BottomSheetBackdropProps } from '@gorhom/bottom-sheet';
import { BottomSheetModal } from '@/components/BottomSheetModal';
import { SheetHeader, useSheetColors } from '@/components/SheetMenu';
import ToggleSwitch from '@/components/ToggleSwitch';
import usePalette from '@/hooks/usePalette';
import { useSheetFrame } from '@/hooks/useWideLayout';
import { ActionButton, useJobColors } from '@/screens/ScheduledJobs/components';

/** Space between a widget preview and the edge of the stage it sits on. */
export const WIDGET_STAGE_PADDING = 16;

/**
 * The panel a widget preview sits on, so the widget reads as an object rather than part of the page.
 * Shared by the edit page and the manager's cards so both show a widget the same way.
 */
export function WidgetStage({ style, children }: { style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
    const JOB_COLORS = useJobColors();
    return (
        <View style={[{ backgroundColor: JOB_COLORS.card, borderRadius: 8, padding: WIDGET_STAGE_PADDING }, style]} className="items-center justify-center">
            {children}
        </View>
    );
}

/** Title, description and a switch - the option row of the scheduled job form and the tools sheet. */
export function ToggleRow({ title, description, isOn, onToggle, disabled = false }: { title: string; description?: string; isOn: boolean; onToggle: () => void; disabled?: boolean }) {
    const palette = usePalette();
    return (
        <View
            className="flex w-full flex-row items-center justify-between"
            style={{ opacity: disabled ? 0.45 : 1 }}
            accessible
            accessibilityRole="switch"
            accessibilityLabel={title}
            accessibilityState={{ checked: isOn, disabled }}
            accessibilityActions={[{ name: 'activate' }]}
            onAccessibilityAction={() => !disabled && onToggle()}>
            <View className="flex flex-col items-start" style={{ flex: 1, paddingRight: 12 }}>
                <Text style={{ color: palette.text }} className="text-[14px] font-semibold">{title}</Text>
                {!!description && <Text style={{ color: palette.textSecondary, maxWidth: '95%' }} className="text-sm">{description}</Text>}
            </View>
            {disabled
                ? <View pointerEvents="none"><ToggleSwitch isOn={isOn} onToggle={() => {}} /></View>
                : <ToggleSwitch isOn={isOn} onToggle={onToggle} />}
        </View>
    );
}

/** Explains the manual route when the launcher cannot pin widgets from apps. */
export function PinUnsupportedSheet({ sheetRef }: { sheetRef: React.RefObject<BottomSheetModal | null> }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const sheetFrame = useSheetFrame();
    const palette = usePalette();
    const { sheetBackground, mutedText } = useSheetColors();
    const renderBackdrop = useCallback(
        (props: BottomSheetBackdropProps) => <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.7} />,
        [],
    );
    return (
        <BottomSheetModal
            ref={sheetRef}
            style={sheetFrame}
            index={0}
            enableDynamicSizing
            enablePanDownToClose
            backdropComponent={renderBackdrop}
            backgroundStyle={{ backgroundColor: sheetBackground }}
            handleIndicatorStyle={{ backgroundColor: mutedText, width: 45, margin: 10 }}>
            <BottomSheetView style={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 20 }}>
                <SheetHeader title={t('widgets.edit.add_to_home_screen')} />
                <Text style={{ color: palette.text }} className="text-base">{t('widgets.edit.pin_unsupported')}</Text>
                <ActionButton title={t('common.ok')} onPress={() => sheetRef.current?.dismiss()} />
            </BottomSheetView>
        </BottomSheetModal>
    );
}
