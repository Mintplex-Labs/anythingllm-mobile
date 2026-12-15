import { memo } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { Broom, Warning } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { type WorkspaceChatResponseType } from "@/database/models/WorkspaceChat";
import { CHAT_HANDLER_EVENTS } from "@/hooks/useChatHandler";
import { useIsLightMode } from "@/hooks/usePalette";
import uiStore from "@/store/UIStore";

/** amber-400 on dark, amber-600 on light - the same warning accent the desktop app uses for this notice */
const DARK_ACCENT = '#FBBF24';
const LIGHT_ACCENT = '#D97706';

/**
 * Shown under a reply that ran into the model's limits, so a reply that stops mid-sentence or
 * forgets earlier messages is explained. When the context window was what ran out, it offers to
 * summarize the chat, which is what frees the window up.
 */
export default memo(function TokenLimitNotice({
    metrics,
    threadSlug,
}: {
    metrics?: WorkspaceChatResponseType['metrics'];
    /** Thread to summarize. Without one the notice is shown with no action. */
    threadSlug?: string;
}) {
    const { t } = useTranslation();
    const accent = useIsLightMode() ? LIGHT_ACCENT : DARK_ACCENT;
    const truncated = !!metrics?.truncated;
    const contextFull = !!metrics?.context_full;
    if (!truncated && !contextFull) return null;

    let message = t('chat.limits.reply_cut_tokens');
    if (contextFull) message = truncated ? t('chat.limits.reply_cut_context') : t('chat.limits.history_dropped');

    return (
        <View style={{ gap: 8, width: '100%' }} className="flex flex-col items-start" accessibilityRole="alert">
            <View style={{ gap: 6 }} className="flex flex-row items-start">
                <Warning size={16} color={accent} style={{ marginTop: 1 }} />
                <Text style={{ color: accent, flex: 1, fontSize: 13, lineHeight: 18 }}>{message}</Text>
            </View>
            {contextFull && !!threadSlug && (
                <TouchableOpacity
                    onPress={() => uiStore.emitter.emit(CHAT_HANDLER_EVENTS.COMPACT_CHAT, { threadSlug })}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityRole="button"
                    style={{ gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: accent }}
                    className="flex flex-row items-center">
                    <Broom size={15} color={accent} />
                    <Text style={{ color: accent, fontSize: 13, fontWeight: '500' }}>{t('chat.limits.summarize')}</Text>
                </TouchableOpacity>
            )}
        </View>
    );
});
