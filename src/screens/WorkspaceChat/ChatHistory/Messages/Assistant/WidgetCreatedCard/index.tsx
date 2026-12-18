import { memo, useEffect, useState } from "react";
import { DeviceEventEmitter, Text, TouchableOpacity, View } from "react-native";
import { CaretRight } from "phosphor-react-native";
import WidgetGlyph from "@/components/WidgetGlyph";
import { type IAgentAction, type IWidgetCreatedAction } from "@/database/models/WorkspaceChat";
import { WIDGET_CREATED_ACTION, WIDGETS_CHANGED_EVENT, type WidgetRecord } from "@/utils/Widgets/types";
import { WidgetsNative, widgetsPlatformSupported } from "@/utils/Widgets/native";
import { navigateWhenReady } from "@/utils/navigationRef";
import { PATHS } from "@/utils/paths";
import { useTranslation } from "react-i18next";
import { useIsLightMode } from "@/hooks/usePalette";

/**
 * One card per home screen widget the assistant built in this turn (persisted as a
 * `widget_created` action). Tapping opens the widget's edit page. The record is read live so the
 * card reflects setup that was finished, or the widget being deleted, after the chat was written.
 */
export default memo(function WidgetCreatedCards({ actions = [], isLoading = false }: { actions?: IAgentAction[]; isLoading?: boolean }) {
    // Like the other cards, wait for the reply to finish so streaming text does not keep pushing the card around.
    if (isLoading) return null;
    const widgets = actions.filter((action): action is IWidgetCreatedAction => action.type === WIDGET_CREATED_ACTION);
    if (widgets.length === 0) return null;
    return (
        <View style={{ width: '100%', gap: 8 }}>
            {widgets.map((action, index) => <WidgetCreatedCard key={`${action.action.widgetId}-${index}`} action={action} />)}
        </View>
    );
});

/** Same surfaces as `ScheduledJobCreatedCard`; the tag uses the scheduled jobs warning colours. */
const DARK_COLORS = {
    card: '#27272A',
    iconChip: '#3F3F46',
    text: '#FFFFFF',
    muted: '#A1A1AA',
    accent: '#84CAFF',
    warning: '#FDB022',
    warningBackground: 'rgba(253,176,34,0.12)',
} as const;

const LIGHT_COLORS: Record<keyof typeof DARK_COLORS, string> = {
    card: '#EDF2FA',
    iconChip: '#E2E7EE',
    text: '#0E0F0F',
    muted: '#6F6F71',
    accent: '#0284C7',
    warning: '#B54708',
    warningBackground: '#FFFAEB',
};

/** undefined while loading, null once the widget is known to be gone */
function useWidgetRecord(widgetId: string): WidgetRecord | null | undefined {
    const [record, setRecord] = useState<WidgetRecord | null | undefined>(undefined);
    useEffect(() => {
        if (!widgetsPlatformSupported) {
            setRecord(null);
            return;
        }
        let cancelled = false;
        const load = () => {
            WidgetsNative.get(widgetId)
                .then((next) => { if (!cancelled) setRecord(next); })
                .catch((error) => console.error('[WidgetCreatedCard] could not load widget', error));
        };
        load();
        const subscription = DeviceEventEmitter.addListener(WIDGETS_CHANGED_EVENT, load);
        return () => {
            cancelled = true;
            subscription.remove();
        };
    }, [widgetId]);
    return record;
}

function WidgetCreatedCard({ action }: { action: IWidgetCreatedAction }) {
    const { t } = useTranslation();
    const COLORS = useIsLightMode() ? LIGHT_COLORS : DARK_COLORS;
    const { widgetId } = action.action;
    const record = useWidgetRecord(widgetId);
    const removed = record === null;
    const name = record?.name ?? action.action.name;
    const description = record ? record.description : action.action.description;
    const subtitle = removed ? t('widgets.card.removed') : description || t('widgets.card.subtitle_fallback');
    const open = () => navigateWhenReady(PATHS.widget_edit, { widgetId });
    return (
        <TouchableOpacity
            onPress={open}
            disabled={removed}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityState={{ disabled: removed }}
            accessibilityLabel={removed ? t('widgets.card.removed_label', { name }) : t('widgets.card.open_label', { name })}
            style={{ backgroundColor: COLORS.card, borderRadius: 12, padding: 12, gap: 12, width: '100%', opacity: removed ? 0.5 : 1 }}
            className="flex flex-row items-center">
            <View style={{ backgroundColor: COLORS.iconChip, width: 40, height: 40 }} className="flex items-center justify-center rounded-lg">
                <WidgetGlyph size={26} color={COLORS.accent} cutout={COLORS.iconChip} />
            </View>
            <View className="flex-1 flex flex-col" style={{ gap: 2 }}>
                <Text numberOfLines={1} style={{ color: COLORS.text }} className="text-base font-medium">{name}</Text>
                <Text numberOfLines={1} style={{ color: COLORS.muted }} className="text-sm">{subtitle}</Text>
            </View>
            {!removed && (record?.needsSetup ? (
                <View style={{ backgroundColor: COLORS.warningBackground, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
                    <Text style={{ color: COLORS.warning }} className="text-xs font-medium">{t('widgets.card.needs_setup')}</Text>
                </View>
            ) : (
                <View className="flex flex-row items-center" style={{ gap: 2 }}>
                    <Text style={{ color: COLORS.accent }} className="text-sm font-medium">{t('widgets.card.view')}</Text>
                    <CaretRight size={14} color={COLORS.accent} />
                </View>
            ))}
        </TouchableOpacity>
    );
}
