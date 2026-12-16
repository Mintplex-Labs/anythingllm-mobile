import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Keyboard, LayoutAnimation, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { CaretRight, GearSix, SquaresFour, Warning } from 'phosphor-react-native';
import SafeView, { usePageColumn } from '@/components/SafeView';
import { type BottomSheetModal } from '@/components/BottomSheetModal';
import WidgetPreview from '@/components/WidgetPreview';
import useRedirect from '@/hooks/useRedirect';
import { tKey } from '@/i18n';
import { ActionButton, Card, Chip, ScreenHeader, useJobColors } from '@/screens/ScheduledJobs/components';
import { showToast } from '@/utils/Notification';
import { WidgetsNative } from '@/utils/Widgets/native';
import { createWidgetThread, deleteWidgetThread } from '@/utils/Widgets/thread';
import { WIDGET_SIZE_DP, type WidgetAction, type WidgetPreviewResult, type WidgetRecord, type WidgetSize } from '@/utils/Widgets/types';
import { pinWidget, useWidgetsChanged } from '../actions';
import { PinUnsupportedSheet, WIDGET_STAGE_PADDING, WidgetStage } from '../components';
import { leaveWidgetEditor, type WidgetEditRouteParams } from '../navigation';
import WidgetChatPane from './ChatPane';
import WidgetSettingsSheet, { type SettingsSection } from './SettingsSheet';

/** Small and medium previews fit at their own height; large is scaled down to leave the chat room. */
const STAGE_HEIGHT = WIDGET_SIZE_DP.small.heightDp + WIDGET_STAGE_PADDING * 2;
/** Room for the one-line error under the preview. */
const ERROR_LINE_HEIGHT = 24;

/** `label` is a translation key - resolved with t() when rendered */
const SIZE_OPTIONS: { size: WidgetSize; label: string; a11y: string }[] = [
    { size: 'small', label: tKey('widgets.edit.size_small_short'), a11y: tKey('widgets.edit.size_small') },
    { size: 'medium', label: tKey('widgets.edit.size_medium_short'), a11y: tKey('widgets.edit.size_medium') },
    { size: 'large', label: tKey('widgets.edit.size_large_short'), a11y: tKey('widgets.edit.size_large') },
];

/**
 * A widget's own page: a live preview, controls to resize and pin it, and the chat that
 * edits it. Without a widget id it starts a new widget's thread and waits for the chat to build one.
 */
export default function WidgetEdit() {
    useRedirect();
    const route = useRoute();
    const params = route.params as WidgetEditRouteParams;
    // The drawer keeps this screen mounted; a different widget (or another "new") gets a fresh page.
    const pageKey = params?.widgetId ?? `new-${params?.nonce ?? 0}`;
    return <WidgetEditPage key={pageKey} initialWidgetId={params?.widgetId ?? null} />;
}

function WidgetEditPage({ initialWidgetId }: { initialWidgetId: string | null }) {
    const { t } = useTranslation();
    const JOB_COLORS = useJobColors();
    const column = usePageColumn();
    const [widgetId, setWidgetId] = useState<string | null>(initialWidgetId);
    const [threadSlug, setThreadSlug] = useState<string | null>(null);
    const [record, setRecord] = useState<WidgetRecord | null>(null);
    const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading');
    const [size, setSize] = useState<WidgetSize | null>(null);
    const [preview, setPreview] = useState<WidgetPreviewResult | null>(null);
    // Bumped with the tree a tap returns: the home screen plays animated drawings only after a tap.
    const [playKey, setPlayKey] = useState(0);
    const [pinning, setPinning] = useState(false);
    /** Above the navigation bar, as React Native reports it; 0 while closed (or a hardware keyboard). */
    const [keyboardHeight, setKeyboardHeight] = useState(0);
    const keyboardOpen = keyboardHeight > 0;
    const [focusSection, setFocusSection] = useState<SettingsSection | null>(null);
    const settingsSheetRef = useRef<BottomSheetModal>(null);
    const pinSheetRef = useRef<BottomSheetModal>(null);
    const sheetOpen = useRef(false);
    const previewRequest = useRef(0);
    const previewSize = size ?? record?.defaultSize ?? 'small';

    // A new widget gets its thread now; nothing native exists until the chat builds the widget.
    useEffect(() => {
        if (initialWidgetId) return;
        createWidgetThread(t('widgets.edit.new_widget'))
            .then((slug) => {
                setThreadSlug(slug);
                setStatus('ready');
            })
            .catch((error: any) => {
                console.error('[Widgets] could not start a widget thread', error);
                showToast(error?.message || t('widgets.edit.start_failed'), 'long');
                setStatus('failed');
            });
    }, [initialWidgetId]);

    const loadRecord = useCallback(async () => {
        if (!widgetId) return;
        try {
            const next = await WidgetsNative.get(widgetId);
            if (!next) return setStatus('missing');
            setRecord(next);
            setThreadSlug(next.threadSlug);
            setStatus('ready');
        } catch (error: any) {
            console.error('[Widgets] could not load widget', error);
            showToast(error?.message || t('widgets.edit.load_failed'), 'long');
            setStatus((current) => (current === 'loading' ? 'failed' : current));
        }
    }, [widgetId]);

    const renderPreview = useCallback(async () => {
        if (!widgetId) return;
        const request = ++previewRequest.current;
        try {
            const result = await WidgetsNative.renderPreview(widgetId, previewSize);
            if (request === previewRequest.current) setPreview(result);
        } catch (error: any) {
            if (request === previewRequest.current) setPreview((current) => ({ tree: current?.tree ?? null, error: error?.message ?? String(error) }));
        }
    }, [widgetId, previewSize]);

    useEffect(() => { loadRecord(); }, [loadRecord]);
    useEffect(() => { if (record) renderPreview(); }, [renderPreview, !!record]);

    const onWidgetChanged = useCallback(() => {
        loadRecord();
        renderPreview();
    }, [loadRecord, renderPreview]);
    useWidgetsChanged(onWidgetChanged, widgetId);

    const onWidgetCreated = useCallback((id: string) => setWidgetId(id), []);

    const leave = useCallback(() => {
        // A new widget's thread is only reachable through its widget; without one it would be lost.
        if (!widgetId && threadSlug) deleteWidgetThread(threadSlug).catch((error) => console.log('[Widgets] could not delete the unused thread', error));
        leaveWidgetEditor();
    }, [widgetId, threadSlug]);

    // Only while this screen is showing - the drawer keeps it mounted behind other screens. Registered
    // once per focus so an open sheet's own back handler, added later, still goes first.
    const leaveRef = useRef(leave);
    leaveRef.current = leave;
    useFocusEffect(useCallback(() => {
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            leaveRef.current();
            return true;
        });
        return () => subscription.remove();
    }, []));

    // The app draws edge-to-edge, so Android no longer resizes the window for the keyboard
    // (adjustResize has no effect): the page has to make room itself, as the main chat does. One
    // listener drives both the preview collapsing and the composer rising, in one animated layout
    // pass, so they cannot race or pad twice. Keyboards opened by the settings sheet are its own.
    useEffect(() => {
        const animate = () => LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        const show = Keyboard.addListener('keyboardDidShow', (event) => {
            if (sheetOpen.current) return;
            animate();
            setKeyboardHeight(event.endCoordinates.height);
        });
        const hide = Keyboard.addListener('keyboardDidHide', () => {
            animate();
            setKeyboardHeight(0);
        });
        return () => {
            show.remove();
            hide.remove();
        };
    }, []);

    const openSettings = (section: SettingsSection | null = null) => {
        setFocusSection(section);
        sheetOpen.current = true;
        Keyboard.dismiss();
        settingsSheetRef.current?.present();
    };

    const runAction = async (action: WidgetAction) => {
        if (!widgetId) return;
        try {
            const result = await WidgetsNative.runAction(widgetId, action, previewSize);
            setPreview(result);
            if (result.tree) setPlayKey((key) => key + 1);
        } catch (error: any) {
            showToast(error?.message || t('widgets.edit.action_failed'), 'long');
        }
    };

    const pin = async () => {
        if (!widgetId || pinning) return;
        setPinning(true);
        if ((await pinWidget(widgetId, previewSize)) === 'unsupported') pinSheetRef.current?.present();
        setPinning(false);
    };

    if (status === 'missing') return <RemovedState onBack={leave} />;

    const lastError = record?.lastError || preview?.error || null;
    const title = record?.name ?? t('widgets.edit.new_widget');
    const pinned = (record?.pinnedCount ?? 0) > 0;
    const previewMaxHeight = STAGE_HEIGHT - WIDGET_STAGE_PADDING * 2 - (lastError ? ERROR_LINE_HEIGHT : 0);

    return (
        // The chat pane owns the bottom edge (system bar and keyboard); the page's own bottom padding
        // would otherwise sit between the input and the keyboard.
        <SafeView scrollable={false} safeAreaClassNames="pt-[21px]" containerClassNames="flex-1 flex flex-col" containerStyle={{ paddingBottom: 0 }} safeAreaStyle={{ backgroundColor: JOB_COLORS.page }}>
            <ScreenHeader
                title={title}
                onBack={leave}
                right={record ? (
                    <TouchableOpacity onPress={() => openSettings()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityRole="button" accessibilityLabel={t('widgets.edit.open_settings')}>
                        <GearSix size={24} color={JOB_COLORS.text} />
                    </TouchableOpacity>
                ) : undefined}
            />
            {status === 'loading' || (!record && !threadSlug && status !== 'failed') ? (
                <View className="flex-1 items-center justify-center"><ActivityIndicator size="large" color={JOB_COLORS.text} /></View>
            ) : (
                <View className="flex-1 flex flex-col" style={[{ paddingHorizontal: 8, gap: 12 }, column]}>
                    {!keyboardOpen && (
                        <>
                            {/* Preview stage */}
                            <WidgetStage style={{ height: STAGE_HEIGHT }}>
                                <WidgetPreview
                                    tree={preview?.tree ?? null}
                                    size={previewSize}
                                    onAction={runAction}
                                    name={title}
                                    placeholder={!widgetId ? t('widgets.edit.placeholder_new') : preview ? t('widgets.edit.placeholder_no_preview') : t('common.loading')}
                                    maxHeight={previewMaxHeight}
                                    playKey={playKey}
                                />
                                {!!lastError && (
                                    <TouchableOpacity
                                        onPress={() => Alert.alert(t('widgets.edit.last_error_title'), lastError)}
                                        accessibilityRole="button"
                                        accessibilityLabel={t('widgets.edit.last_error_label', { error: lastError })}
                                        style={{ height: ERROR_LINE_HEIGHT, justifyContent: 'flex-end', alignSelf: 'stretch' }}>
                                        <Text numberOfLines={1} style={{ color: JOB_COLORS.muted, textAlign: 'center' }} className="text-sm">{lastError}</Text>
                                    </TouchableOpacity>
                                )}
                                {!!record?.draftCode && (
                                    <View
                                        pointerEvents="none"
                                        style={{ position: 'absolute', top: 8, alignSelf: 'center', backgroundColor: JOB_COLORS.warningBackground, borderColor: JOB_COLORS.warningBorder, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
                                        <Text style={{ color: JOB_COLORS.warning }} className="text-xs font-medium">{t('widgets.edit.draft_has_errors')}</Text>
                                    </View>
                                )}
                            </WidgetStage>

                            {/* Size, pin */}
                            <View className="flex flex-row items-center justify-between" style={{ gap: 8 }}>
                                <View className="flex flex-row" style={{ backgroundColor: JOB_COLORS.row, borderRadius: 8, padding: 4, gap: 4 }}>
                                    {SIZE_OPTIONS.map((option) => (
                                        // The chip's one-letter label would be read as a letter; give it the full size name.
                                        <View
                                            key={option.size}
                                            accessible
                                            accessibilityRole="button"
                                            accessibilityLabel={t(option.a11y)}
                                            accessibilityState={{ selected: previewSize === option.size }}
                                            accessibilityActions={[{ name: 'activate' }]}
                                            onAccessibilityAction={() => setSize(option.size)}>
                                            <Chip
                                                label={t(option.label)}
                                                selected={previewSize === option.size}
                                                onPress={() => setSize(option.size)}
                                                style={{ borderRadius: 6, paddingHorizontal: 12, minWidth: 36, alignItems: 'center' }}
                                            />
                                        </View>
                                    ))}
                                </View>
                                <TouchableOpacity
                                    onPress={pin}
                                    disabled={!widgetId || pinning}
                                    activeOpacity={0.8}
                                    accessibilityRole="button"
                                    accessibilityLabel={pinned ? t('widgets.edit.add_another_label') : t('widgets.edit.add_to_home_screen')}
                                    style={{ backgroundColor: pinned ? JOB_COLORS.secondaryButton : JOB_COLORS.inverse, opacity: widgetId ? 1 : 0.4, borderRadius: 999, paddingHorizontal: 14, height: 36, gap: 6, flexShrink: 1 }}
                                    className="flex flex-row items-center justify-center">
                                    {pinning
                                        ? <ActivityIndicator size="small" color={pinned ? JOB_COLORS.text : JOB_COLORS.onInverse} />
                                        : <SquaresFour size={16} color={pinned ? JOB_COLORS.text : JOB_COLORS.onInverse} />}
                                    <Text numberOfLines={1} style={{ color: pinned ? JOB_COLORS.text : JOB_COLORS.onInverse, flexShrink: 1 }} className="text-sm font-medium">
                                        {pinned ? t('widgets.edit.on_home_screen') : t('widgets.edit.add_to_home_screen')}
                                    </Text>
                                </TouchableOpacity>
                            </View>

                            {record?.needsSetup && <SetupBanner record={record} onPress={openSettings} />}
                        </>
                    )}

                    <View className="flex-1">
                        {threadSlug ? (
                            <WidgetChatPane
                                threadSlug={threadSlug}
                                widgetId={widgetId}
                                keyboardHeight={keyboardHeight}
                                onWidgetCreated={onWidgetCreated}
                                onWidgetChanged={onWidgetChanged}
                            />
                        ) : (
                            <Card style={{ alignItems: 'center', paddingVertical: 28 }}>
                                <Text style={{ color: JOB_COLORS.muted, textAlign: 'center' }} className="text-sm">{widgetId ? t('widgets.edit.load_failed') : t('widgets.edit.start_failed')}</Text>
                            </Card>
                        )}
                    </View>
                </View>
            )}

            {record && (
                <WidgetSettingsSheet
                    sheetRef={settingsSheetRef}
                    record={record}
                    focusSection={focusSection}
                    onRecordChange={(next) => {
                        setRecord(next);
                        renderPreview();
                    }}
                    onDeleted={leave}
                    onDismiss={() => { sheetOpen.current = false; }}
                />
            )}
            <PinUnsupportedSheet sheetRef={pinSheetRef} />
        </SafeView>
    );
}

/** "Finish setup: allow 1 site, enter 1 key" - opens the settings sheet on the part still to do. */
function SetupBanner({ record, onPress }: { record: WidgetRecord; onPress: (section: SettingsSection) => void }) {
    const { t } = useTranslation();
    const JOB_COLORS = useJobColors();
    const sites = record.hosts.filter((host) => !host.approved).length;
    const keys = record.secrets.filter((secret) => !secret.isSet).length;
    let summary: string;
    if (sites && keys) summary = t('widgets.edit.finish_setup_both', { sites: t('widgets.edit.site_count', { count: sites }), keys: t('widgets.edit.key_count', { count: keys }) });
    else if (sites) summary = t('widgets.edit.finish_setup_sites', { count: sites });
    else if (keys) summary = t('widgets.edit.finish_setup_keys', { count: keys });
    else summary = t('widgets.edit.finish_setup');
    return (
        <TouchableOpacity
            onPress={() => onPress(sites ? 'sites' : 'keys')}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={summary}
            style={{ backgroundColor: JOB_COLORS.warningBackground, borderColor: JOB_COLORS.warningBorder, borderWidth: 1, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 12, gap: 10 }}
            className="flex flex-row items-center">
            <Warning size={18} color={JOB_COLORS.warning} />
            <Text numberOfLines={1} style={{ color: JOB_COLORS.text, flex: 1 }} className="text-sm font-medium">{summary}</Text>
            <CaretRight size={16} color={JOB_COLORS.warning} />
        </TouchableOpacity>
    );
}

function RemovedState({ onBack }: { onBack: () => void }) {
    const { t } = useTranslation();
    const JOB_COLORS = useJobColors();
    const column = usePageColumn();
    return (
        <SafeView scrollable={false} safeAreaClassNames="pt-[21px]" containerClassNames="flex-1 flex flex-col" safeAreaStyle={{ backgroundColor: JOB_COLORS.page }}>
            <ScreenHeader title={t('widgets.edit.removed_title')} onBack={onBack} />
            <View style={[{ paddingHorizontal: 8 }, column]}>
                <Card style={{ alignItems: 'center', paddingVertical: 32, gap: 16 }}>
                    <View style={{ backgroundColor: JOB_COLORS.chip, width: 64, height: 64 }} className="flex items-center justify-center rounded-full">
                        <SquaresFour size={32} color={JOB_COLORS.text} />
                    </View>
                    <Text style={{ color: JOB_COLORS.muted, textAlign: 'center', paddingHorizontal: 12 }} className="text-sm">{t('widgets.edit.removed_body')}</Text>
                    <View style={{ width: '100%' }}>
                        <ActionButton title={t('common.back')} tone="secondary" onPress={onBack} />
                    </View>
                </Card>
            </View>
        </SafeView>
    );
}
