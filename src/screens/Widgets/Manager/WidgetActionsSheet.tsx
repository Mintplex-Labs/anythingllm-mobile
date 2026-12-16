import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { BottomSheetBackdrop, BottomSheetScrollView, BottomSheetTextInput, type BottomSheetBackdropProps } from '@gorhom/bottom-sheet';
import { ArrowsClockwise, PencilSimple, SquaresFour, Trash } from 'phosphor-react-native';
import { BottomSheetModal } from '@/components/BottomSheetModal';
import { MenuRow, SheetHeader, useSheetColors } from '@/components/SheetMenu';
import useKeyboardHeight from '@/hooks/useKeyboardHeight';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import useWideLayout, { useSheetFrame } from '@/hooks/useWideLayout';
import { ActionButton } from '@/screens/ScheduledJobs/components';
import { showToast } from '@/utils/Notification';
import { WidgetsNative } from '@/utils/Widgets/native';
import { WIDGET_LIMITS, type WidgetRecord } from '@/utils/Widgets/types';

type Page = 'menu' | 'rename';

export const WIDGET_INPUT_STYLE = { height: 44, paddingHorizontal: 14, borderRadius: 8 } as const;

/** Long-press options for a widget row: rename, refresh, pin and delete. */
export default function WidgetActionsSheet({
    sheetRef,
    widget,
    onRefresh,
    onPin,
    onDelete,
    onRenamed,
}: {
    sheetRef: React.RefObject<BottomSheetModal | null>;
    widget: WidgetRecord | null;
    onRefresh: (widget: WidgetRecord) => Promise<unknown>;
    onPin: (widget: WidgetRecord) => void;
    onDelete: (widget: WidgetRecord) => void;
    onRenamed: (widget: WidgetRecord) => void;
}) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const palette = usePalette();
    const isLight = useIsLightMode();
    const keyboardHeight = useKeyboardHeight();
    const { windowHeight } = useWideLayout();
    const sheetFrame = useSheetFrame();
    const { sheetBackground, mutedText, danger } = useSheetColors();
    const [page, setPage] = useState<Page>('menu');
    const [name, setName] = useState('');
    const [saving, setSaving] = useState(false);
    const [refreshing, setRefreshing] = useState(false);

    useEffect(() => { setName(widget?.name ?? ''); }, [widget?.id, widget?.name]);

    const renderBackdrop = useCallback(
        (props: BottomSheetBackdropProps) => <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.7} />,
        [],
    );

    const close = () => sheetRef.current?.dismiss();

    const rename = async () => {
        if (!widget) return;
        const trimmed = name.trim();
        if (!trimmed) return;
        setSaving(true);
        try {
            const updated = await WidgetsNative.update(widget.id, { name: trimmed });
            onRenamed(updated);
            close();
        } catch (error: any) {
            showToast(error?.message || t('widgets.manager.rename_failed'), 'long');
        } finally {
            setSaving(false);
        }
    };

    const refresh = async () => {
        if (!widget) return;
        setRefreshing(true);
        await onRefresh(widget);
        setRefreshing(false);
        close();
    };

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
            onDismiss={() => setPage('menu')}>
            <BottomSheetScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16) + 8 + keyboardHeight }}>
                {widget && page === 'menu' && (
                    <View>
                        <SheetHeader title={widget.name} />
                        <MenuRow icon={<PencilSimple size={22} color={palette.icon} />} title={t('common.rename')} onPress={() => setPage('rename')} />
                        <MenuRow
                            icon={<ArrowsClockwise size={22} color={palette.icon} />}
                            title={t('widgets.manager.refresh_now')}
                            onPress={refresh}
                            disabled={refreshing}
                            trailing={refreshing ? <ActivityIndicator color={palette.icon} /> : null}
                        />
                        <MenuRow
                            icon={<SquaresFour size={22} color={palette.icon} />}
                            title={t('widgets.edit.add_to_home_screen')}
                            onPress={() => { close(); onPin(widget); }}
                            trailing={null}
                        />
                        <MenuRow
                            icon={<Trash size={22} color={danger} />}
                            title={t('common.delete')}
                            titleColor={danger}
                            onPress={() => { close(); onDelete(widget); }}
                            trailing={null}
                        />
                    </View>
                )}
                {widget && page === 'rename' && (
                    <View style={{ gap: 16 }}>
                        <SheetHeader title={t('widgets.manager.rename_title')} onBack={() => setPage('menu')} />
                        <BottomSheetTextInput
                            value={name}
                            onChangeText={setName}
                            autoFocus
                            maxLength={WIDGET_LIMITS.nameLength}
                            placeholder={t('widgets.setup.name_placeholder')}
                            placeholderTextColor={isLight ? palette.placeholder : palette.textMuted}
                            returnKeyType="done"
                            onSubmitEditing={rename}
                            accessibilityLabel={t('widgets.setup.name_title')}
                            style={{ ...WIDGET_INPUT_STYLE, backgroundColor: palette.surfaceRaised, color: palette.text }}
                        />
                        <ActionButton title={t('common.save')} onPress={rename} loading={saving} disabled={!name.trim() || name.trim() === widget.name} />
                    </View>
                )}
            </BottomSheetScrollView>
        </BottomSheetModal>
    );
}
