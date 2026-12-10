import { memo, useEffect, useState, type ReactNode } from "react";
import { Image, Text, TouchableOpacity, View } from "react-native";
import { CalendarPlus, CaretRight, ChatCircleText, EnvelopeSimple } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { type IAgentAction } from "@/database/models/WorkspaceChat";
import {
    getDraftApps,
    getPreferredApp,
    normalizeEmailDraft,
    normalizeTextDraft,
    onPreferredAppChanged,
    type DraftKind,
    type EmailDraft,
    type MessagingApp,
    type TextDraft,
} from "@/utils/messaging";
import { describeRecurrence, formatEventWhen, normalizeCalendarEvent, type CalendarEvent } from "@/utils/calendar";
import { addCalendarEvent, openEmailDraft, openTextDraft } from "./openDraft";
import { useIsLightMode } from "@/hooks/usePalette";

/**
 * Cards for the texts, emails and calendar events the assistant drafted in this turn
 * (`text_draft` / `email_draft` / `calendar_event_creation` actions, plus the old `sms` / `email`
 * link actions). We can never send or save them ourselves - tapping one opens the app picker
 * (DraftSheet), which hands the draft to the user's messaging, mail or calendar app (events can
 * also be saved as an .ics file). The last app used replaces the card's generic icon. iOS cannot
 * list apps - see `openDraft.ios.ts`.
 *
 * Like file cards, they wait for the reply to finish so streaming text does not keep pushing them around.
 */
export const TextDraftCards = memo(function TextDraftCards({ actions = [], isLoading = false }: { actions?: IAgentAction[]; isLoading?: boolean }) {
    if (isLoading) return null;
    const drafts = actions.map(normalizeTextDraft).filter((draft): draft is TextDraft => !!draft);
    if (drafts.length === 0) return null;
    return (
        <View style={{ width: '100%', gap: 8 }}>
            {drafts.map((draft, index) => <TextDraftCard key={`text-draft-${index}`} draft={draft} />)}
        </View>
    );
});

export const EmailDraftCards = memo(function EmailDraftCards({ actions = [], isLoading = false }: { actions?: IAgentAction[]; isLoading?: boolean }) {
    if (isLoading) return null;
    const drafts = actions.map(normalizeEmailDraft).filter((draft): draft is EmailDraft => !!draft);
    if (drafts.length === 0) return null;
    return (
        <View style={{ width: '100%', gap: 8 }}>
            {drafts.map((draft, index) => <EmailDraftCard key={`email-draft-${index}`} draft={draft} />)}
        </View>
    );
});

export const CalendarEventCards = memo(function CalendarEventCards({ actions = [], isLoading = false }: { actions?: IAgentAction[]; isLoading?: boolean }) {
    if (isLoading) return null;
    const events = actions.map(normalizeCalendarEvent).filter((event): event is CalendarEvent => !!event);
    if (events.length === 0) return null;
    return (
        <View style={{ width: '100%', gap: 8 }}>
            {events.map((event, index) => <CalendarEventCard key={`calendar-event-${index}`} event={event} />)}
        </View>
    );
});

const DARK_COLORS = {
    /** zinc-800 - same surface as the file download and scheduled job cards */
    card: '#27272A',
    iconChip: '#3F3F46',
    text: '#FFFFFF',
    muted: '#A1A1AA',
    accent: '#84CAFF',
} as const;

const LIGHT_COLORS: Record<keyof typeof DARK_COLORS, string> = {
    card: '#EDF2FA',
    iconChip: '#E2E7EE',
    text: '#0E0F0F',
    muted: '#6F6F71',
    accent: '#0284C7',
};

function useCardColors() {
    return useIsLightMode() ? LIGHT_COLORS : DARK_COLORS;
}

/** The last used app for this kind of draft, if it is still installed and listed. Always null off Android. */
function usePreferredApp(kind: DraftKind): MessagingApp | null {
    const [preferred, setPreferred] = useState<MessagingApp | null>(null);
    useEffect(() => {
        let cancelled = false;
        const resolve = (packageName: string | null) => getDraftApps(kind).then(apps => {
            if (!cancelled) setPreferred(apps.find(app => app.packageName === packageName) ?? null);
        });
        getPreferredApp(kind).then(resolve);
        const unsubscribe = onPreferredAppChanged((changedKind, packageName) => {
            if (changedKind === kind) resolve(packageName);
        });
        return () => { cancelled = true; unsubscribe(); };
    }, [kind]);
    return preferred;
}

function TextDraftCard({ draft }: { draft: TextDraft }) {
    const { t } = useTranslation();
    const preferred = usePreferredApp('text');
    const COLORS = useCardColors();
    const title = draft.recipientName ?? draft.phoneNumber ?? t('chat.text_draft.new_message');

    return (
        <DraftCard
            icon={<ChatCircleText size={22} color={COLORS.accent} />}
            title={title}
            app={preferred}
            accessibilityLabel={t('chat.text_draft.open_label', { recipient: title })}
            onPress={() => openTextDraft(draft)}>
            <Text numberOfLines={1} style={{ color: COLORS.muted }} className="text-sm">{draft.body}</Text>
        </DraftCard>
    );
}

function EmailDraftCard({ draft }: { draft: EmailDraft }) {
    const { t } = useTranslation();
    const preferred = usePreferredApp('email');
    const COLORS = useCardColors();
    const subject = draft.subject || t('chat.email_draft.no_subject');
    const addresses = draft.to.length ? draft.to.join(', ') : null;
    const recipient = draft.recipientName && addresses
        ? `${draft.recipientName} · ${addresses}`
        : draft.recipientName ?? addresses ?? t('chat.email_draft.no_recipient');

    // Subject up top, who it is for as a hint under it, then a snippet of the body.
    return (
        <DraftCard
            icon={<EnvelopeSimple size={22} color={COLORS.accent} />}
            title={subject}
            app={preferred}
            accessibilityLabel={t('chat.email_draft.open_label', { subject })}
            onPress={() => openEmailDraft(draft)}>
            <Text numberOfLines={1} style={{ color: COLORS.muted }} className="text-xs">{recipient}</Text>
            {!!draft.body && <Text numberOfLines={1} style={{ color: COLORS.muted }} className="text-sm">{draft.body}</Text>}
        </DraftCard>
    );
}

function CalendarEventCard({ event }: { event: CalendarEvent }) {
    const { t } = useTranslation();
    const preferred = usePreferredApp('calendar');
    const COLORS = useCardColors();
    const detail = event.eventLocation || event.description;

    // Title up top, when it is as a hint under it, then where (or what) it is.
    return (
        <DraftCard
            icon={<CalendarPlus size={22} color={COLORS.accent} />}
            title={event.title}
            app={preferred}
            accessibilityLabel={t('chat.calendar_event.open_label', { title: event.title })}
            onPress={() => addCalendarEvent(event)}>
            <Text numberOfLines={1} style={{ color: COLORS.muted }} className="text-xs">
                {[formatEventWhen(event, t('chat.calendar_event.all_day')), event.recurrence ? describeRecurrence(event.recurrence, false) : null].filter(Boolean).join(' · ')}
            </Text>
            {!!detail && <Text numberOfLines={1} style={{ color: COLORS.muted }} className="text-sm">{detail}</Text>}
        </DraftCard>
    );
}

/**
 * Shared shell: on the left the app the draft last opened in (a generic icon until one is picked),
 * a title with detail lines under it, and "Open" on the right.
 */
function DraftCard({ icon, title, app, accessibilityLabel, onPress, children }: {
    icon: ReactNode;
    title: string;
    app: MessagingApp | null;
    accessibilityLabel: string;
    onPress: () => void;
    children: ReactNode;
}) {
    const { t } = useTranslation();
    const COLORS = useCardColors();
    return (
        <TouchableOpacity
            onPress={onPress}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            style={{ backgroundColor: COLORS.card, borderRadius: 12, padding: 12, gap: 12, width: '100%' }}
            className="flex flex-row items-center">
            {app?.icon ? (
                <Image source={{ uri: app.icon }} accessibilityLabel={app.label} style={{ width: 40, height: 40, borderRadius: 8 }} />
            ) : (
                <View style={{ backgroundColor: COLORS.iconChip, width: 40, height: 40 }} className="flex items-center justify-center rounded-lg">
                    {icon}
                </View>
            )}
            <View style={{ flex: 1, minWidth: 0, gap: 2 }} className="flex flex-col">
                <Text numberOfLines={1} style={{ color: COLORS.text }} className="text-base font-medium">{title}</Text>
                {children}
            </View>
            <View className="flex flex-row items-center" style={{ gap: 2 }}>
                <Text style={{ color: COLORS.accent }} className="text-sm font-medium">{t('chat.draft.open')}</Text>
                <CaretRight size={14} color={COLORS.accent} />
            </View>
        </TouchableOpacity>
    );
}
