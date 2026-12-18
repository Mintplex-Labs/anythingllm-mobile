import React, { useCallback } from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { BottomSheetBackdrop, BottomSheetScrollView, type BottomSheetBackdropProps, type BottomSheetScrollViewMethods } from '@gorhom/bottom-sheet';
import { BottomSheetModal } from '@/components/BottomSheetModal';
import { SheetHeader, useSheetColors } from '@/components/SheetMenu';
import ToggleSwitch from '@/components/ToggleSwitch';
import useKeyboardHeight from '@/hooks/useKeyboardHeight';
import usePalette from '@/hooks/usePalette';
import useWideLayout, { useSheetFrame } from '@/hooks/useWideLayout';
import { tKey } from '@/i18n';
import { ActionButton, NoticeBanner, useJobColors } from '@/screens/ScheduledJobs/components';
import { type WidgetsBlockedReason } from '@/utils/Widgets/gating';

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

/** Text fields inside the widget sheets. */
export const WIDGET_INPUT_STYLE = { height: 44, paddingHorizontal: 14, borderRadius: 8 } as const;

/** Title, description and a switch. */
export function ToggleRow({ title, description, isOn, onToggle }: { title: string; description?: string; isOn: boolean; onToggle: () => void }) {
    const palette = usePalette();
    return (
        <View
            className="flex w-full flex-row items-center justify-between"
            accessible
            accessibilityRole="switch"
            accessibilityLabel={title}
            accessibilityState={{ checked: isOn }}
            accessibilityActions={[{ name: 'activate' }]}
            onAccessibilityAction={onToggle}>
            <View className="flex flex-col items-start" style={{ flex: 1, paddingRight: 12 }}>
                <Text style={{ color: palette.text }} className="text-[14px] font-semibold">{title}</Text>
                {!!description && <Text style={{ color: palette.textSecondary, maxWidth: '95%' }} className="text-sm">{description}</Text>}
            </View>
            <ToggleSwitch isOn={isOn} onToggle={onToggle} />
        </View>
    );
}

/** Translation keys - resolve with t() when rendering */
const BLOCKED_COPY: Record<NonNullable<WidgetsBlockedReason>, { title: string; body: string }> = {
    unsupported: { title: tKey('widgets.blocked.unsupported_title'), body: tKey('widgets.blocked.unsupported_body') },
    no_provider: { title: tKey('widgets.blocked.no_provider_title'), body: tKey('widgets.blocked.no_provider_body') },
    on_device_provider: { title: tKey('widgets.blocked.on_device_title'), body: tKey('widgets.blocked.on_device_body') },
};

/** Why widgets cannot be built or edited right now, with the way to the model settings when that fixes it. */
export function WidgetsBlockedBanner({ reason, onOpenSettings }: { reason: NonNullable<WidgetsBlockedReason>; onOpenSettings: () => void }) {
    const { t } = useTranslation();
    return (
        <NoticeBanner
            title={t(BLOCKED_COPY[reason].title)}
            body={t(BLOCKED_COPY[reason].body)}
            action={reason === 'unsupported' ? undefined : { label: t('widgets.blocked.open_settings'), onPress: onOpenSettings }}
        />
    );
}

/**
 * The bottom sheet of the widget screens: sized to its content, scrolling when that is taller than
 * the window, and padded for the navigation bar and the keyboard.
 */
export function WidgetSheet({
    sheetRef,
    scrollRef,
    gap,
    onChange,
    onDismiss,
    children,
}: {
    sheetRef: React.RefObject<BottomSheetModal | null>;
    scrollRef?: React.RefObject<BottomSheetScrollViewMethods | null>;
    /** Space between the sheet's direct children. */
    gap?: number;
    onChange?: (index: number) => void;
    onDismiss?: () => void;
    children: React.ReactNode;
}) {
    const insets = useSafeAreaInsets();
    const keyboardHeight = useKeyboardHeight();
    const { windowHeight } = useWideLayout();
    const sheetFrame = useSheetFrame();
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
            maxDynamicContentSize={windowHeight * 0.85}
            enablePanDownToClose
            keyboardBehavior="extend"
            keyboardBlurBehavior="restore"
            android_keyboardInputMode="adjustResize"
            backdropComponent={renderBackdrop}
            backgroundStyle={{ backgroundColor: sheetBackground }}
            handleIndicatorStyle={{ backgroundColor: mutedText, width: 45, margin: 10 }}
            onChange={onChange}
            onDismiss={onDismiss}>
            <BottomSheetScrollView
                ref={scrollRef}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16) + 8 + keyboardHeight, gap }}>
                {children}
            </BottomSheetScrollView>
        </BottomSheetModal>
    );
}

/** Explains the manual route when the launcher cannot pin widgets from apps. */
export function PinUnsupportedSheet({ sheetRef }: { sheetRef: React.RefObject<BottomSheetModal | null> }) {
    const { t } = useTranslation();
    const palette = usePalette();
    return (
        <WidgetSheet sheetRef={sheetRef} gap={20}>
            <SheetHeader title={t('widgets.edit.add_to_home_screen')} />
            <Text style={{ color: palette.text }} className="text-base">{t('widgets.edit.pin_unsupported')}</Text>
            <ActionButton title={t('common.ok')} onPress={() => sheetRef.current?.dismiss()} />
        </WidgetSheet>
    );
}
