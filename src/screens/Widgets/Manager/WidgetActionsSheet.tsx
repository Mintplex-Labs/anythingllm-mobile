import React, { useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ArrowsClockwise, SquaresFour, Trash } from 'phosphor-react-native';
import { BottomSheetModal } from '@/components/BottomSheetModal';
import { MenuRow, SheetHeader, useSheetColors } from '@/components/SheetMenu';
import usePalette from '@/hooks/usePalette';
import { type WidgetRecord } from '@/utils/Widgets/types';
import { WidgetSheet } from '../components';

/** Long-press options for a widget card: refresh, pin and delete. */
export default function WidgetActionsSheet({
    sheetRef,
    widget,
    onRefresh,
    onPin,
    onDelete,
}: {
    sheetRef: React.RefObject<BottomSheetModal | null>;
    widget: WidgetRecord | null;
    onRefresh: (widget: WidgetRecord) => Promise<unknown>;
    onPin: (widget: WidgetRecord) => void;
    onDelete: (widget: WidgetRecord) => void;
}) {
    const { t } = useTranslation();
    const palette = usePalette();
    const { danger } = useSheetColors();
    const [refreshing, setRefreshing] = useState(false);

    const close = () => sheetRef.current?.dismiss();

    const refresh = async () => {
        if (!widget) return;
        setRefreshing(true);
        await onRefresh(widget);
        setRefreshing(false);
        close();
    };

    return (
        <WidgetSheet sheetRef={sheetRef}>
            {widget && (
                <>
                    <SheetHeader title={widget.name} />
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
                </>
            )}
        </WidgetSheet>
    );
}
