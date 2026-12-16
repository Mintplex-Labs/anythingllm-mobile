import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { Plus, SquaresFour, Warning } from 'phosphor-react-native';
import SafeView, { usePageColumn } from '@/components/SafeView';
import { type BottomSheetModal } from '@/components/BottomSheetModal';
import WidgetPreview from '@/components/WidgetPreview';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import i18n, { tKey } from '@/i18n';
import { ActionButton, Card, NoticeBanner, ScreenHeader, SectionLabel, formatRelativeTime, useJobColors } from '@/screens/ScheduledJobs/components';
import type { IWorkspacePageKey } from '@/screens/UserSettings';
import uiStore from '@/store/UIStore';
import ToolsManager from '@/utils/ToolsManager';
import { showToast } from '@/utils/Notification';
import { useWidgetsBlockedReason } from '@/utils/Widgets/gating';
import { WidgetsNative } from '@/utils/Widgets/native';
import { WIDGET_SIZE_DP, WIDGET_TOOL_IDS, type WidgetNode, type WidgetRecord } from '@/utils/Widgets/types';
import { confirmAndDeleteWidget, pinWidget, refreshWidget, useWidgetsChanged } from '../actions';
import { PinUnsupportedSheet, ToggleRow, WIDGET_STAGE_PADDING, WidgetStage } from '../components';
import { openWidgetEditor } from '../navigation';
import WidgetActionsSheet from './WidgetActionsSheet';

type BlockedReason = NonNullable<ReturnType<typeof useWidgetsBlockedReason>>;

/** Same spacing as the page's other stacked blocks. */
const CARD_GAP = 12;
/** A small widget's own width: narrower than this and the grid drops a column (never below two). */
const MIN_CARD_WIDTH = WIDGET_SIZE_DP.small.widthDp;

/** Translation keys - resolve with t() when rendering */
const BLOCKED_COPY: Record<BlockedReason, { title: string; body: string }> = {
    unsupported: { title: tKey('widgets.manager.blocked.unsupported_title'), body: tKey('widgets.manager.blocked.unsupported_body') },
    no_provider: { title: tKey('widgets.manager.blocked.no_provider_title'), body: tKey('widgets.manager.blocked.no_provider_body') },
    on_device_provider: { title: tKey('widgets.manager.blocked.on_device_title'), body: tKey('widgets.manager.blocked.on_device_body') },
};

/**
 * Settings > Home screen widgets: the switch that offers the build tool in chats, and a card showing
 * each widget the user has made. Laid out like the scheduled jobs list, its closest sibling.
 */
export default function WidgetsManager({ goToPage }: { goToPage: (page: IWorkspacePageKey) => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const JOB_COLORS = useJobColors();
    const column = usePageColumn();
    const blocked = useWidgetsBlockedReason();
    const [widgets, setWidgets] = useState<WidgetRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [selected, setSelected] = useState<WidgetRecord | null>(null);
    const actionsSheetRef = useRef<BottomSheetModal>(null);
    const pinSheetRef = useRef<BottomSheetModal>(null);
    const buildTool = useBuildToolSetting();
    const { trees, loadPreview } = useWidgetPreviews();

    const goBack = () => {
        goToPage('main');
        return true;
    };
    useHighjackBackButtonPress(goBack);

    /** Reloads the list, and the preview of `changedId` (every preview when null). */
    const load = useCallback(async (changedId: string | null = null) => {
        try {
            const list = await WidgetsNative.list();
            setWidgets(list);
            for (const widget of list) if (!changedId || widget.id === changedId) loadPreview(widget.id);
        } catch (error: any) {
            console.error('[Widgets] failed to load widgets', error);
            showToast(error?.message || t('widgets.manager.load_failed'));
        } finally {
            setLoading(false);
        }
    }, [t, loadPreview]);

    useFocusEffect(useCallback(() => { load(); }, [load]));
    useWidgetsChanged(load);

    const openActions = useCallback((widget: WidgetRecord) => {
        setSelected(widget);
        actionsSheetRef.current?.present();
    }, []);
    const openEditor = useCallback((widget: WidgetRecord) => openWidgetEditor(widget.id), []);

    const pin = async (widget: WidgetRecord) => {
        if ((await pinWidget(widget.id, widget.defaultSize)) === 'unsupported') pinSheetRef.current?.present();
    };

    const remove = async (widget: WidgetRecord) => {
        if (await confirmAndDeleteWidget(widget)) setWidgets((current) => current.filter((row) => row.id !== widget.id));
    };

    const refresh = async (widget: WidgetRecord) => {
        const updated = await refreshWidget(widget.id);
        if (!updated) return;
        setWidgets((current) => current.map((row) => (row.id === updated.id ? updated : row)));
        loadPreview(updated.id);
    };

    return (
        <SafeView scrollable={false} safeAreaClassNames="pt-[21px]" containerClassNames="flex-1 flex flex-col" safeAreaStyle={{ backgroundColor: JOB_COLORS.page }}>
            <ScreenHeader title={t('widgets.manager.title')} onBack={goBack} />
            <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={[{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 24, flexGrow: 1 }, column]}>
                <Card>
                    <ToggleRow
                        title={t('widgets.manager.build_tool_title')}
                        description={t('widgets.manager.build_tool_description')}
                        isOn={buildTool.enabled}
                        onToggle={buildTool.toggle}
                    />
                </Card>

                {blocked && (
                    <NoticeBanner
                        title={t(BLOCKED_COPY[blocked].title)}
                        body={t(BLOCKED_COPY[blocked].body)}
                        action={blocked === 'unsupported' ? undefined : { label: t('widgets.manager.open_llm_settings'), onPress: () => goToPage('advanced_model_preferences') }}
                    />
                )}

                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <SectionLabel
                        trailing={widgets.length > 0 && (
                            <TouchableOpacity
                                onPress={() => openWidgetEditor()}
                                disabled={!!blocked}
                                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                accessibilityRole="button"
                                accessibilityLabel={t('widgets.manager.new_widget')}
                                accessibilityState={{ disabled: !!blocked }}
                                style={{ gap: 4, opacity: blocked ? 0.4 : 1 }}
                                className="flex flex-row items-center">
                                <Plus size={14} color={JOB_COLORS.accent} weight="bold" />
                                <Text style={{ color: JOB_COLORS.accent }} className="text-sm font-medium">{t('widgets.manager.new_widget')}</Text>
                            </TouchableOpacity>
                        )}>
                        {t('widgets.manager.your_widgets')}
                    </SectionLabel>
                    {loading ? (
                        <View className="w-full items-center" style={{ paddingVertical: 40 }}>
                            <ActivityIndicator size="large" color={JOB_COLORS.text} />
                        </View>
                    ) : widgets.length === 0 ? (
                        <EmptyState blocked={!!blocked} onCreate={() => openWidgetEditor()} />
                    ) : (
                        <WidgetGrid widgets={widgets} trees={trees} onOpen={openEditor} onActions={openActions} />
                    )}
                </View>
            </ScrollView>

            <WidgetActionsSheet
                sheetRef={actionsSheetRef}
                widget={selected}
                onRefresh={refresh}
                onPin={pin}
                onDelete={remove}
                onRenamed={(updated) => setWidgets((current) => current.map((row) => (row.id === updated.id ? updated : row)))}
            />
            <PinUnsupportedSheet sheetRef={pinSheetRef} />
        </SafeView>
    );
}

/**
 * The build tool's switch, stored in the same per-tool map the chat's tools sheet reads and writes,
 * so flipping it in either place shows in the other.
 */
function useBuildToolSetting() {
    const [enabled, setEnabled] = useState(false);
    useEffect(() => {
        uiStore.getFromStorage<Record<string, boolean>>('tools', {}).then((stored) => setEnabled(!!stored[WIDGET_TOOL_IDS.build]));
        const listener = uiStore.emitter.addListener('tools', (event: { details?: Record<string, boolean> }) => setEnabled(!!event?.details?.[WIDGET_TOOL_IDS.build]));
        return () => listener.remove();
    }, []);

    const toggle = async () => {
        const next = !enabled;
        setEnabled(next);
        try {
            const stored = await uiStore.getFromStorage<Record<string, boolean>>('tools', {});
            await uiStore.setToStorage('tools', { ...stored, [WIDGET_TOOL_IDS.build]: next });
            ToolsManager.resetTools();
        } catch (error) {
            console.error('[Widgets] could not save the build tool setting', error);
            setEnabled(!next);
            showToast(i18n.t('settings.update_failed'));
        }
    };
    return { enabled, toggle };
}

/**
 * Each widget's small-size tree for the cards, fetched without a network refresh. A card keeps the
 * tree it has until a newer one arrives, so reloading never flashes the placeholder.
 */
function useWidgetPreviews() {
    const [trees, setTrees] = useState<Record<string, WidgetNode | null>>({});
    const latestRequest = useRef<Record<string, number>>({});

    const loadPreview = useCallback(async (id: string) => {
        const request = (latestRequest.current[id] ?? 0) + 1;
        latestRequest.current[id] = request;
        try {
            const { tree } = await WidgetsNative.renderPreview(id, 'small', false);
            if (latestRequest.current[id] === request) setTrees((current) => ({ ...current, [id]: tree }));
        } catch (error) {
            // The card falls back to its placeholder; the edit page is where errors are explained.
            console.log('[Widgets] could not render a card preview', error);
        }
    }, []);

    return { trees, loadPreview };
}

/**
 * Cards in as many columns as fit at a small widget's width, at least two, so a wide window gets more
 * columns instead of bigger cards.
 */
function WidgetGrid({ widgets, trees, onOpen, onActions }: {
    widgets: WidgetRecord[];
    trees: Record<string, WidgetNode | null>;
    onOpen: (widget: WidgetRecord) => void;
    onActions: (widget: WidgetRecord) => void;
}) {
    const [width, setWidth] = useState(0);
    const columns = Math.max(2, Math.floor((width + CARD_GAP) / (MIN_CARD_WIDTH + CARD_GAP)));
    const cardWidth = Math.floor((width - CARD_GAP * (columns - 1)) / columns);

    const onLayout = (event: LayoutChangeEvent) => {
        const next = Math.floor(event.nativeEvent.layout.width);
        if (next !== width) setWidth(next);
    };

    return (
        <View onLayout={onLayout} className="w-full flex flex-row flex-wrap" style={{ gap: CARD_GAP }}>
            {width > 0 && widgets.map((widget) => (
                <WidgetCard key={widget.id} widget={widget} tree={trees[widget.id] ?? null} width={cardWidth} onOpen={onOpen} onActions={onActions} />
            ))}
        </View>
    );
}

const WidgetCard = memo(function WidgetCard({ widget, tree, width, onOpen, onActions }: {
    widget: WidgetRecord;
    tree: WidgetNode | null;
    width: number;
    onOpen: (widget: WidgetRecord) => void;
    onActions: (widget: WidgetRecord) => void;
}) {
    const { t } = useTranslation();
    const JOB_COLORS = useJobColors();
    const needsAttention = widget.needsSetup || !!widget.lastError;
    // As tall as the preview at this width, so the space around the widget is the same on every side.
    const { widthDp, heightDp } = WIDGET_SIZE_DP.small;
    const previewWidth = Math.min(widthDp, width - WIDGET_STAGE_PADDING * 2);
    const stageHeight = Math.round((previewWidth * heightDp) / widthDp) + WIDGET_STAGE_PADDING * 2;
    return (
        <TouchableOpacity
            onPress={() => onOpen(widget)}
            onLongPress={() => onActions(widget)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={needsAttention ? `${widget.name}, ${t('widgets.manager.needs_attention')}` : widget.name}
            accessibilityActions={[{ name: 'longpress', label: t('widgets.manager.more_actions') }]}
            onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === 'longpress') onActions(widget); }}
            style={{ width }}>
            <Card style={{ padding: 0, gap: 0, overflow: 'hidden' }}>
                <WidgetStage style={{ width, height: stageHeight }}>
                    {/* A picture of the widget: its buttons must not run and the card is the only press target. */}
                    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ width: '100%' }}>
                        <WidgetPreview tree={tree} size="small" name={widget.name} />
                    </View>
                    {needsAttention && (
                        <View
                            pointerEvents="none"
                            style={{ position: 'absolute', top: 8, end: 8, width: 28, height: 28, borderRadius: 14, backgroundColor: JOB_COLORS.card, borderWidth: 1, borderColor: JOB_COLORS.warningBorder }}
                            className="items-center justify-center">
                            <Warning size={16} color={JOB_COLORS.warning} weight="bold" />
                        </View>
                    )}
                </WidgetStage>
                <View style={{ paddingHorizontal: WIDGET_STAGE_PADDING, paddingBottom: WIDGET_STAGE_PADDING, gap: 2 }}>
                    <Text numberOfLines={1} style={{ color: JOB_COLORS.text }} className="text-lg font-medium">{widget.name}</Text>
                    {!!widget.lastRefreshedAt && (
                        <Text numberOfLines={1} style={{ color: JOB_COLORS.muted }} className="text-sm">
                            {t('widgets.manager.updated', { time: formatRelativeTime(widget.lastRefreshedAt) })}
                        </Text>
                    )}
                </View>
            </Card>
        </TouchableOpacity>
    );
});

function EmptyState({ blocked, onCreate }: { blocked: boolean; onCreate: () => void }) {
    const { t } = useTranslation();
    const JOB_COLORS = useJobColors();
    return (
        <Card style={{ alignItems: 'center', paddingVertical: 32, gap: 16 }}>
            <View style={{ backgroundColor: JOB_COLORS.chip, width: 64, height: 64 }} className="flex items-center justify-center rounded-full">
                <SquaresFour size={32} color={JOB_COLORS.text} />
            </View>
            <View className="flex flex-col items-center" style={{ gap: 6 }}>
                <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('widgets.manager.empty_title')}</Text>
                <Text style={{ color: JOB_COLORS.muted, textAlign: 'center', paddingHorizontal: 12 }} className="text-sm">
                    {t('widgets.manager.empty_body')}
                </Text>
            </View>
            <View style={{ width: '100%' }}>
                <ActionButton title={t('widgets.manager.new_widget')} icon={<Plus size={20} color={JOB_COLORS.onInverse} weight="bold" />} onPress={onCreate} disabled={blocked} />
            </View>
        </Card>
    );
}
