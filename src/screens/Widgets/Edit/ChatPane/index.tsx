import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    FlatList,
    Keyboard,
    Text,
    TextInput,
    TouchableOpacity,
    View,
    type LayoutChangeEvent,
    type ListRenderItem,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { ArrowDown, PaperPlaneRight, Stop } from 'phosphor-react-native';
import UserAssistantPair, { CompactionMarkerRow } from '@/screens/WorkspaceChat/ChatHistory/Messages';
import { ActivityExpansionProvider } from '@/screens/WorkspaceChat/ChatHistory/Messages/Assistant/ActivityChain/ExpansionContext';
import usePalette from '@/hooks/usePalette';
import { isCompactionMarker, type ChatListItem } from '@/utils/chat/compaction';
import uiStore from '@/store/UIStore';
import { PATHS } from '@/utils/paths';
import useWidgetChat from '@/utils/Widgets/chat/useWidgetChat';
import { type WidgetsBlockedReason } from '@/utils/Widgets/gating';
import { WidgetsBlockedBanner } from '../../components';

interface WidgetChatPaneProps {
    /** The widget's edit thread */
    threadSlug: string;
    /** Null while the widget does not exist yet (a new widget's first messages) */
    widgetId: string | null;
    /** The thread's first `build_widget` created this widget. Later changes reach the page as `WidgetsChanged` events. */
    onWidgetCreated: (widgetId: string) => void;
    /**
     * The on-screen keyboard's height above the navigation bar (React Native's figure), 0 while
     * closed. The page passes it rather than the pane listening itself, so the composer rises in the
     * same layout pass in which the page collapses its preview.
     */
    keyboardHeight?: number;
}

/** Space under the composer while the keyboard is closed, above the navigation bar. */
const COMPOSER_BOTTOM_GAP = 16;
/** Space between the composer and the top of the keyboard. */
const COMPOSER_KEYBOARD_GAP = 8;

/** Distance from the end (px) within which the list still counts as "at the bottom" - same as the main chat. */
const AT_BOTTOM_THRESHOLD = 40;

const keyExtractor = (item: ChatListItem) => item.uuid!;

const STARTERS = [
    { label: 'widgets.chat.starters.tennis.label', prompt: 'widgets.chat.starters.tennis.prompt' },
    { label: 'widgets.chat.starters.workout.label', prompt: 'widgets.chat.starters.workout.prompt' },
    { label: 'widgets.chat.starters.countdown.label', prompt: 'widgets.chat.starters.countdown.prompt' },
] as const;

/**
 * The edit page's chat with the model about this one widget. Messages are the main chat's own rows
 * (`UserAssistantPair`), so bubbles, markdown, the activity chain with its tool rows, error cards and
 * summary markers look and behave exactly as they do there. Below them is a compact composer with
 * only a text field and the send/stop control.
 *
 * Meant to fill the space the edit page gives it below the preview, down to the bottom of the
 * window: the composer pads itself for the navigation bar, and for the keyboard the page reports.
 */
export default function WidgetChatPane({ threadSlug, widgetId, onWidgetCreated, keyboardHeight = 0 }: WidgetChatPaneProps) {
    const { t } = useTranslation();
    const chat = useWidgetChat({ threadSlug, widgetId });
    const { items, chats, isLoadingChats, isWorking, blockedReason, replyingElsewhere, error, send, stop } = chat;

    // A turn can outlive a render, and the pane: report to the latest callback, and not once it is gone.
    const onCreated = useRef(onWidgetCreated);
    onCreated.current = onWidgetCreated;
    const mounted = useRef(true);
    useEffect(() => () => { mounted.current = false; }, []);

    const submit = useCallback(async (text: string) => {
        const outcome = await send(text);
        if (outcome?.createdWidgetId && mounted.current) onCreated.current(outcome.createdWidgetId);
    }, [send]);

    const isNewWidget = !widgetId;
    return (
        <View style={{ flex: 1 }}>
            <MessageList
                items={items}
                hasChats={chats.length > 0}
                isLoading={isLoadingChats}
                empty={
                    <EmptyState
                        isNewWidget={isNewWidget}
                        disabled={!!blockedReason || isWorking || replyingElsewhere}
                        onStarter={(prompt) => submit(prompt)}
                    />
                }
            />
            {blockedReason ? (
                <BlockedNotice reason={blockedReason} />
            ) : (
                <Composer
                    keyboardHeight={keyboardHeight}
                    placeholder={isNewWidget ? t('widgets.chat.placeholder_new') : t('widgets.chat.placeholder_edit')}
                    working={isWorking}
                    sendDisabled={replyingElsewhere}
                    notice={error ?? (replyingElsewhere ? t('widgets.chat.replying_elsewhere') : null)}
                    onSend={submit}
                    onStop={stop}
                />
            )}
        </View>
    );
}

/**
 * The thread's messages, kept on the newest one while it streams unless the user scrolled up -
 * the main chat list's behaviour, without its full-screen layout (it sizes itself around the
 * prompt sheet, which this page does not have).
 */
function MessageList({ items, hasChats, isLoading, empty }: { items: ChatListItem[]; hasChats: boolean; isLoading: boolean; empty: React.ReactElement }) {
    const palette = usePalette();
    const listRef = useRef<FlatList<ChatListItem>>(null);
    const contentHeight = useRef(0);
    const viewHeight = useRef(0);
    const isAtBottomRef = useRef(true);
    const [isAtBottom, setIsAtBottom] = useState(true);

    const setAtBottom = useCallback((atBottom: boolean) => {
        if (atBottom === isAtBottomRef.current) return;
        isAtBottomRef.current = atBottom;
        setIsAtBottom(atBottom);
    }, []);

    const scrollToEnd = useCallback((animated: boolean) => {
        const offset = contentHeight.current - viewHeight.current;
        if (offset > 0) listRef.current?.scrollToOffset({ animated, offset });
    }, []);

    const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
        if (layoutMeasurement.height > 0) viewHeight.current = layoutMeasurement.height;
        setAtBottom(layoutMeasurement.height + contentOffset.y >= contentSize.height - AT_BOTTOM_THRESHOLD);
    }, [setAtBottom]);

    const handleContentSizeChange = useCallback((_width: number, height: number) => {
        contentHeight.current = height;
        if (isAtBottomRef.current) scrollToEnd(false);
    }, [scrollToEnd]);

    // The list shrinks when the keyboard opens (or the preview above it grows): stay on the newest message.
    const handleLayout = useCallback((event: LayoutChangeEvent) => {
        viewHeight.current = event.nativeEvent.layout.height;
        if (isAtBottomRef.current) scrollToEnd(false);
    }, [scrollToEnd]);

    useEffect(() => {
        const subscription = Keyboard.addListener('keyboardDidShow', () => {
            if (isAtBottomRef.current) requestAnimationFrame(() => scrollToEnd(true));
        });
        return () => subscription.remove();
    }, [scrollToEnd]);

    const jumpToBottom = useCallback(() => {
        isAtBottomRef.current = true;
        setIsAtBottom(true);
        listRef.current?.scrollToEnd({ animated: true });
    }, []);

    // Chats above the newest summary marker were summarized - a full context window is no longer their problem.
    const lastMarkerIndex = useMemo(() => {
        for (let index = items.length - 1; index >= 0; index--) {
            const item = items[index];
            if (isCompactionMarker(item) && item.summary) return index;
        }
        return -1;
    }, [items]);
    const renderItem = useCallback<ListRenderItem<ChatListItem>>(({ item, index }) => {
        if (isCompactionMarker(item)) return <CompactionMarkerRow summary={item.summary} step={item.step} steps={item.steps} />;
        return <UserAssistantPair chat={item} summarized={index < lastMarkerIndex} />;
    }, [lastMarkerIndex]);

    return (
        <ActivityExpansionProvider>
            <FlatList
                ref={listRef}
                style={{ flex: 1 }}
                contentContainerStyle={{ flexGrow: 1, paddingTop: 12, paddingHorizontal: 10, paddingBottom: 12 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                data={items}
                keyExtractor={keyExtractor}
                renderItem={renderItem}
                ListEmptyComponent={isLoading ? null : empty}
                onContentSizeChange={handleContentSizeChange}
                onLayout={handleLayout}
                onScroll={handleScroll}
                scrollEventThrottle={32}
                windowSize={7}
                maxToRenderPerBatch={6}
                updateCellsBatchingPeriod={40}
            />
            {!isAtBottom && hasChats && (
                <TouchableOpacity
                    onPress={jumpToBottom}
                    style={{ bottom: 12 }}
                    className="absolute self-center border border-white/20 bg-black/50 light:border-black/10 light:bg-[#EDF2FA] w-10 h-10 rounded-full justify-center items-center z-10"
                >
                    <ArrowDown size={22} color={palette.icon} />
                </TouchableOpacity>
            )}
        </ActivityExpansionProvider>
    );
}

function EmptyState({ isNewWidget, disabled, onStarter }: { isNewWidget: boolean; disabled: boolean; onStarter: (prompt: string) => void }) {
    const { t } = useTranslation();
    const palette = usePalette();
    return (
        <View className="flex-1 items-center justify-center" style={{ paddingHorizontal: 20, gap: 16 }}>
            <Text style={{ color: palette.textSecondary }} className="text-base text-center">
                {isNewWidget ? t('widgets.chat.empty_new') : t('widgets.chat.empty_edit')}
            </Text>
            {isNewWidget && (
                <View className="flex flex-row flex-wrap justify-center" style={{ gap: 10 }}>
                    {STARTERS.map((starter) => (
                        <TouchableOpacity
                            key={starter.label}
                            disabled={disabled}
                            activeOpacity={0.8}
                            onPress={() => onStarter(t(starter.prompt))}
                            accessibilityRole="button"
                            className="rounded-full border-white/20 light:border-black/10"
                            style={{ borderWidth: 1, paddingHorizontal: 14, paddingVertical: 6, opacity: disabled ? 0.5 : 1 }}
                        >
                            <Text className="text-sm text-white light:text-[#0E0F0F]">{t(starter.label)}</Text>
                        </TouchableOpacity>
                    ))}
                </View>
            )}
        </View>
    );
}

/**
 * Text field plus the send/stop control, styled like the app's other inline prompt (the assistant
 * overlay's pill) with the main chat's icons. Typing stays with the native field: the text is never
 * fed back as a prop, which would break IME composition (see the main prompt input).
 */
function Composer({ keyboardHeight, placeholder, working, sendDisabled, notice, onSend, onStop }: {
    keyboardHeight: number;
    placeholder: string;
    working: boolean;
    sendDisabled: boolean;
    notice: string | null;
    onSend: (text: string) => void;
    onStop: () => void;
}) {
    const { t } = useTranslation();
    const palette = usePalette();
    const insets = useSafeAreaInsets();
    const inputRef = useRef<TextInput>(null);
    const typed = useRef('');
    const [hasDraft, setHasDraft] = useState(false);
    const canSend = hasDraft && !working && !sendDisabled;

    const onChangeText = useCallback((text: string) => {
        typed.current = text;
        setHasDraft(!!text.trim());
    }, []);

    const submit = useCallback(() => {
        const text = typed.current.trim();
        if (!text || working || sendDisabled) return;
        typed.current = '';
        setHasDraft(false);
        inputRef.current?.clear();
        onSend(text);
    }, [working, sendDisabled, onSend]);

    return (
        // The keyboard's reported height leaves out the navigation bar it covers, so add the inset back
        // (as the main chat's list does) to land right on top of it.
        <View style={{ paddingBottom: keyboardHeight > 0 ? keyboardHeight + insets.bottom + COMPOSER_KEYBOARD_GAP : insets.bottom + COMPOSER_BOTTOM_GAP }}>
            {!!notice && (
                <Text numberOfLines={2} className="text-sm" style={{ color: palette.textSecondary, paddingHorizontal: 24, paddingTop: 6 }}>
                    {notice}
                </Text>
            )}
            <View className="flex flex-row items-end bg-white/10 light:bg-black/10" style={{ marginHorizontal: 12, marginTop: 10, borderRadius: 24, paddingLeft: 16, paddingRight: 12, gap: 10 }}>
                <TextInput
                    ref={inputRef}
                    multiline
                    defaultValue=""
                    onChangeText={onChangeText}
                    placeholder={placeholder}
                    placeholderTextColor={palette.placeholder}
                    className="flex-1 text-white light:text-[#0E0F0F] text-base"
                    style={{ paddingVertical: 12, minHeight: 48, maxHeight: 120 }}
                />
                <View style={{ paddingBottom: 12, minWidth: 25, alignItems: 'center' }}>
                    {working ? (
                        <TouchableOpacity onPress={onStop} accessibilityLabel={t('chat.prompt_input.stop_generating')}>
                            <Stop size={24} color={palette.icon} weight="fill" />
                        </TouchableOpacity>
                    ) : (
                        <TouchableOpacity onPress={submit} disabled={!canSend} accessibilityLabel={t('chat.prompt_input.send_prompt')} style={{ opacity: canSend ? 1 : 0.4 }}>
                            <PaperPlaneRight size={24} color={palette.icon} weight="fill" />
                        </TouchableOpacity>
                    )}
                </View>
            </View>
        </View>
    );
}

/** Replaces the composer while widgets cannot be edited. History stays readable above it. */
function BlockedNotice({ reason }: { reason: NonNullable<WidgetsBlockedReason> }) {
    const insets = useSafeAreaInsets();
    const navigation = useNavigation();

    const goToSettings = useCallback(() => {
        uiStore.emitter.emit(uiStore.globalEvents.REDIRECT, { path: PATHS.user_settings });
        navigation.reset({
            index: 0,
            // @ts-ignore - drawer routes are untyped
            routes: [{ name: PATHS.user_settings }],
        });
    }, [navigation]);

    return (
        <View style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: insets.bottom + COMPOSER_BOTTOM_GAP }}>
            <WidgetsBlockedBanner reason={reason} onOpenSettings={goToSettings} />
        </View>
    );
}
