import { memo, useCallback } from "react";
import { View } from "react-native";
import uiStore from "@/store/UIStore";
import ChatCompactionMarker from "@/components/ContextWindow/ChatCompactionMarker";
import { type ChatSummaryType } from "@/database/models/WorkspaceChatSummary";
import UserMessage from "./User";
import AssistantMessage from "./Assistant";
import { type DynamicChatMessage } from "@/screens/WorkspaceChat/ChatHistory";
import ErrorBoundary, { MessageErrorFallback, type ErrorFallbackProps } from "@/components/ErrorBoundary";

const renderMessageFallback = ({ error }: ErrorFallbackProps) => <MessageErrorFallback error={error} />;

/**
 * One row of the chat list. Memoised on the chat snapshot so a stream flush
 * only re-renders the row that is actually changing.
 * A row that fails to render shows a placeholder instead of breaking the whole thread.
 */
/**
 * Where the thread was summarized. Tapping it opens the context window sheet on this marker's summary.
 * Without a summary it is the summary being written right now, at `step` of `steps`.
 * Memoised on the summary itself, which keeps its identity while chats stream above it.
 */
export const CompactionMarkerRow = memo(function CompactionMarkerRow({ summary, step = 0, steps = 0 }: { summary: ChatSummaryType | null; step?: number; steps?: number }) {
    const onPress = useCallback(() => {
        if (summary) uiStore.emitter.emit(uiStore.globalEvents.CHAT_SUMMARY_FOCUSED, { summary });
    }, [summary]);
    return (
        <ErrorBoundary name="chat-compaction-marker" fallback={renderMessageFallback}>
            <ChatCompactionMarker summary={summary} pending={summary ? null : { step, steps }} onPress={onPress} />
        </ErrorBoundary>
    );
});

export default memo(function UserAssistantPair({ chat, summarized = false }: {
    chat: DynamicChatMessage;
    /** The thread was summarized after this chat, so a full context window is no longer its problem */
    summarized?: boolean;
}) {
    return (
        <ErrorBoundary name="chat-message" fallback={renderMessageFallback}>
            <View style={{ gap: 20 }} className="flex flex-col items-start w-full">
                <UserMessage chat={chat} />
                <AssistantMessage chat={chat} summarized={summarized} />
            </View>
        </ErrorBoundary>
    )
});
