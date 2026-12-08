import { useSyncExternalStore } from 'react';
import ActiveChatTurns, { type ActiveChatTurn } from '@/utils/chat/activeTurns';

/** Replies being generated anywhere in the app. Re-renders when one starts, ends, or starts or stops waiting on the user - not per token. */
export default function useActiveChatTurns(): ActiveChatTurn[] {
    return useSyncExternalStore(ActiveChatTurns.subscribe, ActiveChatTurns.getSnapshot);
}
