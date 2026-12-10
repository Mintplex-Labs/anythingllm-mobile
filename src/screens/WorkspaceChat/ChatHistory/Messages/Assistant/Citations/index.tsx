import { memo, type ReactNode } from "react";
import { type IChatCitation } from "@/database/models/WorkspaceChat";
import { Image, Text, TouchableOpacity, View } from "react-native";
import useCalendarApp from "@/hooks/useCalendarApp";
import { CalendarBlank, FileText } from "phosphor-react-native";
import Favicon from "@/screens/WorkspaceChat/ChatHistory/CitationsActionSheet/Favicon";
import uiStore from "@/store/UIStore";
import { useTranslation } from "react-i18next";
import { useIsLightMode } from "@/hooks/usePalette";

const CIRCLE_SIZE = 22;
const ICON_SIZE = CIRCLE_SIZE - 2;
const OVERLAP_OFFSET = 17;
const MAX_VISIBLE = 3;
const RING_COLOR = "rgba(255,255,255,0.6)";
const LIGHT_RING_COLOR = "rgba(0,0,0,0.15)";

/**
 * Collapses citations that point at the same document or URL so the chip
 * reflects distinct sources rather than every chunk referenced.
 */
export function combineLikeCitations(citations: IChatCitation[]): IChatCitation[] {
    const seen = new Set<string>();
    const unique: IChatCitation[] = [];
    for (const citation of citations) {
        const key = citation.type === 'web-search'
            ? `web:${citation.reference.url}`
            : citation.type === 'calendar-event'
                // Recurring events share an id - each occurrence is its own source.
                ? `cal:${citation.event.id}:${citation.event.beginTime}`
                : `doc:${citation.document.uuid || citation.document.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(citation);
    }
    return unique;
}

function SourceCircle({ citation }: { citation: IChatCitation }) {
    if (citation.type === 'web-search') return <Favicon url={citation.reference.url} size={ICON_SIZE} fallbackColor="#000" />;
    if (citation.type === 'calendar-event') return <CalendarAppCircle />;
    return <GlyphCircle><FileText size={11} color="#000" weight="bold" /></GlyphCircle>;
}

/** The calendar app's own icon, like a favicon for web sources - a plain calendar glyph when it is unknown */
function CalendarAppCircle() {
    const calendarApp = useCalendarApp();
    if (calendarApp?.icon) return <Image source={{ uri: calendarApp.icon }} style={{ width: ICON_SIZE, height: ICON_SIZE, borderRadius: ICON_SIZE / 2 }} />;
    return <GlyphCircle><CalendarBlank size={11} color="#000" weight="bold" /></GlyphCircle>;
}

function GlyphCircle({ children }: { children: ReactNode }) {
    return (
        <View
            style={{ width: ICON_SIZE, height: ICON_SIZE, borderRadius: ICON_SIZE / 2, backgroundColor: '#FFF' }}
            className="flex items-center justify-center"
        >
            {children}
        </View>
    );
}

export default memo(function CitationsContainer({ citations, isLoading }: { citations?: IChatCitation[]; isLoading?: boolean }) {
    const { t } = useTranslation();
    const isLight = useIsLightMode();
    if (!citations?.length || isLoading) return null;

    const combined = combineLikeCitations(citations);
    const visible = combined.slice(0, MAX_VISIBLE);
    const remaining = Math.max(0, combined.length - MAX_VISIBLE);

    return (
        <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => uiStore.emitter.emit(uiStore.globalEvents.CITATIONS_FOCUSED, citations)}
            className="flex flex-row items-center justify-start rounded-full border-white/20 light:border-black/10"
            style={{ borderWidth: 1, paddingHorizontal: 12, paddingVertical: 5, gap: 6 }}
        >
            <Text className="text-xs text-white light:text-[#0E0F0F]">{t('chat.citations.sources')}</Text>
            <View style={{ position: 'relative', height: CIRCLE_SIZE, width: (visible.length - 1) * OVERLAP_OFFSET + CIRCLE_SIZE }}>
                {visible.map((citation, idx) => (
                    <View
                        key={idx}
                        style={{
                            position: 'absolute',
                            top: 0,
                            left: idx * OVERLAP_OFFSET,
                            zIndex: MAX_VISIBLE - idx,
                            width: CIRCLE_SIZE,
                            height: CIRCLE_SIZE,
                            borderRadius: CIRCLE_SIZE / 2,
                            borderWidth: 1,
                            borderColor: isLight ? LIGHT_RING_COLOR : RING_COLOR,
                            backgroundColor: "#FFF",
                            overflow: 'hidden',
                        }}
                        className="flex items-center justify-center"
                    >
                        <SourceCircle citation={citation} />
                    </View>
                ))}
            </View>
            {remaining > 0 && <Text className="text-xs text-white light:text-[#0E0F0F]">+ {remaining}</Text>}
        </TouchableOpacity>
    )
});
