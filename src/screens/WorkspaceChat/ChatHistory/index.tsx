import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { FlatList, RefreshControl, View, NativeSyntheticEvent, NativeScrollEvent, LayoutChangeEvent, TouchableOpacity, ListRenderItem, ViewToken } from "react-native";
import useWideLayout, { CHAT_MAX_WIDTH } from "@/hooks/useWideLayout";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { snapPointsDefault } from "../PromptInput";
import UserAssistantPair, { CompactionMarkerRow } from "./Messages";
import { type WorkspaceChatType } from "@/database/models/WorkspaceChat";
import EmptyList, { EmptyListLoading } from "./EmptyList";
import { CHAT_HANDLER_EVENTS, useChatHistoryContext } from "@/hooks/useChatHandler/index";
import { isCompactionMarker, type ChatListItem } from "@/utils/chat/compaction";
import uiStore from "@/store/UIStore";
import useKeyboardHeight from "@/hooks/useKeyboardHeight";
import { ArrowDown } from "phosphor-react-native";
import { ActivityExpansionProvider } from "./Messages/Assistant/ActivityChain/ExpansionContext";
import usePalette from "@/hooks/usePalette";

export interface DynamicChatMessage extends Partial<WorkspaceChatType> {
    type?: 'message' | 'error'
    isLoading?: boolean; // indicates if the message is in the process of being generated. Does not exist in the db record.
}

/** Distance from the end (px) within which the list still counts as "at the bottom" */
const AT_BOTTOM_THRESHOLD = 40;
/** Fallback to clear the "programmatic scroll in flight" flag if no momentum-end event arrives. */
const PROGRAMMATIC_SCROLL_TIMEOUT_MS = 600;

const keyExtractor = (item: ChatListItem) => item.uuid!;
/** Once the last message is on screen, how long the content must stop growing before a newly opened thread counts as laid out. */
const OPENING_SETTLE_MS = 300;
/** Opening a thread never holds the list for longer than this, whatever the rows do. */
const OPENING_MAX_MS = 8_000;
/** How often an opening thread is scrolled to the end of what is rendered so far. */
const OPENING_NUDGE_MS = 100;
/** Any part of a row on screen counts as seeing it. */
const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 0 };

export default function ChatHistory() {
    const flatListRef = useRef<FlatList<ChatListItem>>(null);
    const contentHeight = useRef(0);
    const viewHeight = useRef(0);
    const isAtBottomRef = useRef(true);
    // True while an animated scroll-to-end we triggered is in flight. Scroll events emitted
    // mid-animation would otherwise flip the button back on before the list lands.
    const programmaticScrollRef = useRef(false);
    const programmaticScrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const insets = useSafeAreaInsets();
    const palette = usePalette();
    // Only the history slice of the handler - typing in the prompt must not re-render the list.
    // `items` is what is drawn (chats plus compaction markers); `chats` still decides whether the thread is empty.
    const { chats, items, isLoadingChats, canScrollChatHistory, isWorking, fetchChats } = useChatHistoryContext();
    const [refreshing, setRefreshing] = useState(false);
    const [isAtBottom, setIsAtBottom] = useState(true);
    // A thread opens on its last message (the chat screen is mounted again for every thread). The list only renders the rows around what is on screen,
    // so the end of a long thread does not exist yet when it opens: scrolling to the end of what is
    // rendered makes the list render the next rows, which moves the end again. Until the last row is
    // on screen and has stopped growing, or the user takes over, every growth scrolls to the end.
    const openingRef = useRef(true);
    /** The last row has been on screen since the thread started opening */
    const openingReachedEndRef = useRef(false);
    const openingSettleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const openingMaxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const openingNudgeTimer = useRef<ReturnType<typeof setInterval> | null>(null);
    const clearOpeningTimers = useCallback(() => {
        if (openingSettleTimer.current) clearTimeout(openingSettleTimer.current);
        if (openingMaxTimer.current) clearTimeout(openingMaxTimer.current);
        if (openingNudgeTimer.current) clearInterval(openingNudgeTimer.current);
        openingSettleTimer.current = null;
        openingMaxTimer.current = null;
        openingNudgeTimer.current = null;
    }, []);
    const endOpening = useCallback(() => {
        openingRef.current = false;
        clearOpeningTimers();
    }, [clearOpeningTimers]);
    useEffect(() => clearOpeningTimers, [clearOpeningTimers]);
    const lastItemUuidRef = useRef<string | undefined>(undefined);
    lastItemUuidRef.current = items[items.length - 1]?.uuid;
    const settleOpening = useCallback(() => {
        if (openingSettleTimer.current) clearTimeout(openingSettleTimer.current);
        openingSettleTimer.current = setTimeout(endOpening, OPENING_SETTLE_MS);
    }, [endOpening]);
    // FlatList does not allow this callback to change, hence the ref.
    const handleViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<ChatListItem>[] }) => {
        if (!openingRef.current || openingReachedEndRef.current) return;
        if (!viewableItems.some((token) => token.item?.uuid === lastItemUuidRef.current)) return;
        openingReachedEndRef.current = true;
        settleOpening();
    }).current;
    const hasChatsRef = useRef(false);
    hasChatsRef.current = chats.length > 0;
    const keyboardHeight = useKeyboardHeight();
    const { isWide, windowHeight } = useWideLayout();
    const promptInputHeight = useMemo(() => (windowHeight * (100 - parseFloat(snapPointsDefault[0])) / 100), [windowHeight]);
    const chatHistoryHeight = useMemo(() => promptInputHeight - (65 + insets.top + 13), [promptInputHeight, insets.top]);
    const promptInputContainerHeight = useMemo(() => windowHeight - promptInputHeight, [windowHeight, promptInputHeight]);
    const footerHeight = useMemo(() => {
        return promptInputContainerHeight + 20;
    }, [promptInputContainerHeight]);

    // Padding lives on the content container (not the list's own style) so the scroll viewport
    // reported by scroll events matches the view height we measure - otherwise the "at bottom"
    // math is off by the padding and the jump-to-bottom button never dismisses.
    // In the wide layout the messages narrow to a centered column above the composer; the list
    // itself stays full width so it scrolls from anywhere beside the column too.
    const contentContainerStyle = useMemo(() => {
        return {
            paddingTop: 20,
            paddingHorizontal: 10,
            paddingBottom: keyboardHeight > 0 ? keyboardHeight + insets.bottom : insets.bottom,
            ...(isWide ? { width: '100%', maxWidth: CHAT_MAX_WIDTH, alignSelf: 'center' } as const : null),
        }
    }, [keyboardHeight, insets.bottom, isWide]);

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        fetchChats().finally(() => setRefreshing(false));
        uiStore.emitter.emit(CHAT_HANDLER_EVENTS.CLEAR_ATTACHMENTS);
        uiStore.emitter.emit(uiStore.globalEvents.CHAT_HISTORY_REFRESHED);
    }, [fetchChats]);

    const setAtBottom = useCallback((atBottom: boolean) => {
        if (atBottom === isAtBottomRef.current) return;
        isAtBottomRef.current = atBottom;
        setIsAtBottom(atBottom);
    }, []);

    const clearProgrammaticScroll = useCallback(() => {
        programmaticScrollRef.current = false;
        if (programmaticScrollTimer.current) {
            clearTimeout(programmaticScrollTimer.current);
            programmaticScrollTimer.current = null;
        }
    }, []);

    /** Follow the stream: only nudges the list when the user is already pinned to the bottom. */
    const followBottom = useCallback(() => {
        if (!isAtBottomRef.current) return;
        const offset = contentHeight.current - viewHeight.current;
        if (offset > 0) flatListRef.current?.scrollToOffset({ animated: false, offset });
    }, []);

    /** User tapped the arrow: jump to the end and dismiss the button immediately. */
    const jumpToBottom = useCallback(() => {
        clearProgrammaticScroll();
        programmaticScrollRef.current = true;
        programmaticScrollTimer.current = setTimeout(clearProgrammaticScroll, PROGRAMMATIC_SCROLL_TIMEOUT_MS);
        setAtBottom(true);
        flatListRef.current?.scrollToEnd({ animated: true });
    }, [clearProgrammaticScroll, setAtBottom]);

    const evaluateScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
        // The scroll event knows the true viewport size - keep our ref in sync with it.
        if (layoutMeasurement.height > 0) viewHeight.current = layoutMeasurement.height;
        return layoutMeasurement.height + contentOffset.y >= contentSize.height - AT_BOTTOM_THRESHOLD;
    }, []);

    const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const atBottom = evaluateScroll(event);
        // While the thread opens the list is moved by us, and a row measured since the last move
        // would read as the user having scrolled up.
        if (openingRef.current) return;
        if (programmaticScrollRef.current) {
            // Ignore the intermediate frames of our own animation; once it lands, resume normal tracking.
            if (atBottom) clearProgrammaticScroll();
            return;
        }
        setAtBottom(atBottom);
    }, [evaluateScroll, setAtBottom, clearProgrammaticScroll]);

    // Settled positions (finger lifted / momentum finished / our scrollToEnd landed) are authoritative.
    const handleScrollSettled = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
        clearProgrammaticScroll();
        setAtBottom(evaluateScroll(event));
    }, [evaluateScroll, setAtBottom, clearProgrammaticScroll]);

    // Fires on every stream flush while a reply grows - keep it to a ref write + one native scroll call.
    const handleContentSizeChange = useCallback((_width: number, height: number) => {
        contentHeight.current = height;
        if (openingRef.current) {
            // Past the end on purpose: the list clamps it, and `scrollToEnd` guesses from rows not measured yet.
            flatListRef.current?.scrollToOffset({ animated: false, offset: height });
            if (openingReachedEndRef.current) settleOpening();
            // The list is laid out empty while the chats load, so the limit starts with the first chats.
            else if (hasChatsRef.current && !openingMaxTimer.current) {
                openingMaxTimer.current = setTimeout(endOpening, OPENING_MAX_MS);
                // A scroll made while the list is still laying rows out can be dropped, and then
                // nothing grows to cause the next one. Keep asking until the end is reached.
                openingNudgeTimer.current = setInterval(() => {
                    flatListRef.current?.scrollToOffset({ animated: false, offset: contentHeight.current });
                }, OPENING_NUDGE_MS);
            }
            return;
        }
        followBottom();
    }, [followBottom, endOpening, settleOpening]);

    // The thread was summarized after every chat above its last marker.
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

    const handleLayout = useCallback((e: LayoutChangeEvent) => {
        viewHeight.current = e.nativeEvent.layout.height;
    }, []);

    const listFooter = useMemo(() => <View style={{ height: footerHeight }} />, [footerHeight]);
    const listEmpty = useMemo(
        () => (isLoadingChats ? <EmptyListLoading height={chatHistoryHeight} /> : <EmptyList height={chatHistoryHeight} />),
        [isLoadingChats, chatHistoryHeight]
    );

    return (
        <ActivityExpansionProvider>
            <FlatList
                ref={flatListRef}
                style={{ flex: 1 }}
                contentContainerStyle={contentContainerStyle}
                showsVerticalScrollIndicator={false}
                scrollEnabled={canScrollChatHistory}
                data={items}
                keyExtractor={keyExtractor}
                renderItem={renderItem}
                ListEmptyComponent={listEmpty}
                ListFooterComponent={listFooter}
                onContentSizeChange={handleContentSizeChange}
                onLayout={handleLayout}
                onScroll={handleScroll}
                onScrollBeginDrag={endOpening}
                onViewableItemsChanged={handleViewableItemsChanged}
                viewabilityConfig={VIEWABILITY_CONFIG}
                onScrollEndDrag={handleScrollSettled}
                onMomentumScrollEnd={handleScrollSettled}
                scrollEventThrottle={32}
                // Rows are tall and markdown-heavy: keep fewer offscreen rows mounted than the
                // default 21 viewports while still leaving a comfortable buffer either side.
                windowSize={7}
                maxToRenderPerBatch={6}
                updateCellsBatchingPeriod={40}
                refreshControl={
                    <RefreshControl
                        enabled={!isWorking}
                        refreshing={refreshing}
                        onRefresh={onRefresh}
                        tintColor={palette.icon}
                        colors={["#000"]}
                    />
                }
            />

            {!isAtBottom && chats.length > 0 && (
                <TouchableOpacity
                    onPress={jumpToBottom}
                    style={{ bottom: promptInputContainerHeight + 15 }}
                    className="absolute self-center border border-white/20 bg-black/50 light:border-black/10 light:bg-[#EDF2FA] w-10 h-10 rounded-full justify-center items-center z-10"
                >
                    <ArrowDown size={22} color={palette.icon} />
                </TouchableOpacity>
            )}
        </ActivityExpansionProvider>
    )
}
