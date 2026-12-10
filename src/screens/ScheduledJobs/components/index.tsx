import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native';
import { ArrowLeft } from 'phosphor-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type ScheduledJobRunStatus } from '@/database/models/ScheduledJobRun';
import { useTranslation } from 'react-i18next';
import i18n, { tKey } from '@/i18n';
import { useIsLightMode } from '@/hooks/usePalette';
import { usePageColumn } from '@/components/SafeView';

/** Palette shared by the scheduled jobs screens - matches the user settings screens */
const DARK_JOB_COLORS = {
    page: '#0E0F0F',
    card: '#1B1B1E',
    row: '#27282A',
    /** Hairline between rows inside a card */
    divider: '#27282A',
    chip: '#3f3f42',
    /** Unselected chip and in-progress pill */
    chipIdle: 'rgba(255,255,255,0.08)',
    /** Selected chip and primary button fill, and the text on it */
    inverse: '#FFFFFF',
    onInverse: '#0E0F0F',
    secondaryButton: 'rgba(255,255,255,0.1)',
    /** Faint panel behind the schedule summary */
    subtle: 'rgba(255,255,255,0.05)',
    text: '#FFFFFF',
    muted: '#9F9FA0',
    placeholder: 'rgba(255,255,255,0.4)',
    accent: '#84CAFF',
    success: '#46C08A',
    successBackground: 'rgba(70,192,138,0.15)',
    danger: '#F97066',
    warning: '#FDB022',
    warningBackground: 'rgba(253,176,34,0.12)',
    warningBorder: 'rgba(253,176,34,0.4)',
    dangerBackground: 'rgba(122,39,26,0.2)',
};

export type JobColors = typeof DARK_JOB_COLORS;

const LIGHT_JOB_COLORS: JobColors = {
    page: '#FFFFFF',
    card: '#EDF2FA',
    row: '#E2E7EE',
    divider: '#D3D4D4',
    chip: '#D3D9E2',
    chipIdle: 'rgba(0,0,0,0.08)',
    inverse: '#0E0F0F',
    onInverse: '#FFFFFF',
    secondaryButton: 'rgba(0,0,0,0.08)',
    subtle: 'rgba(0,0,0,0.04)',
    text: '#0E0F0F',
    muted: '#6F6F71',
    placeholder: '#9CA3AF',
    accent: '#0284C7',
    success: '#039855',
    successBackground: '#DCFAE6',
    danger: '#D92D20',
    warning: '#B54708',
    warningBackground: '#FFFAEB',
    warningBorder: '#FEC84B',
    dangerBackground: '#FEE4E2',
};

/** The scheduled jobs palette for the color scheme on screen */
export function useJobColors(): JobColors {
    return useIsLightMode() ? LIGHT_JOB_COLORS : DARK_JOB_COLORS;
}

/** Centered title with a back arrow on the left and an optional action on the right (settings screen header) */
export function ScreenHeader({ title, subtitle, onBack, right }: { title: string; subtitle?: string; onBack: () => void; right?: React.ReactNode }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const JOB_COLORS = useJobColors();
    const column = usePageColumn();
    return (
        <View style={[{ paddingHorizontal: 30, paddingTop: insets.top, paddingBottom: 16 }, column]} className="w-full flex flex-row items-center justify-center relative">
            <TouchableOpacity onPress={onBack} style={{ top: insets.top + 2 }} className="absolute left-0 flex flex-row items-center gap-2" hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel={t('common.back')}>
                <ArrowLeft size={24} color={JOB_COLORS.text} weight="bold" />
            </TouchableOpacity>
            <View className="flex flex-col items-center" style={{ maxWidth: '70%' }}>
                <Text numberOfLines={1} ellipsizeMode="middle" className="text-white light:text-[#0E0F0F] text-lg font-medium">{title}</Text>
                {!!subtitle && <Text numberOfLines={1} ellipsizeMode="tail" style={{ color: JOB_COLORS.muted }} className="text-sm">{subtitle}</Text>}
            </View>
            {right !== undefined && <View className="absolute right-0 flex flex-row items-center">{right}</View>}
        </View>
    );
}

/** Uppercase muted section label */
export function SectionLabel({ children, trailing }: { children: React.ReactNode; trailing?: React.ReactNode }) {
    const JOB_COLORS = useJobColors();
    return (
        <View className="flex flex-row items-end justify-between">
            <Text style={{ color: JOB_COLORS.muted }} className="text-sm uppercase">{children}</Text>
            {trailing}
        </View>
    );
}

/** Dark rounded container the settings screens use for grouped rows */
export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
    const JOB_COLORS = useJobColors();
    return (
        <View className="flex flex-col" style={[{ backgroundColor: JOB_COLORS.card, padding: 14, gap: 12, borderRadius: 8 }, style]}>
            {children}
        </View>
    );
}

/** Small accent dot marking something the user has not seen yet */
export function UnreadDot({ size = 8, style }: { size?: number; style?: StyleProp<ViewStyle> }) {
    const { t } = useTranslation();
    const JOB_COLORS = useJobColors();
    return <View accessibilityLabel={t('scheduled_jobs.unseen')} style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: JOB_COLORS.accent }, style]} />;
}

/** Selectable pill - used for frequency, weekday and time choices */
export function Chip({ label, selected, onPress, disabled = false, style }: { label: string; selected: boolean; onPress: () => void; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
    const JOB_COLORS = useJobColors();
    return (
        <TouchableOpacity
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            style={[{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 999,
                backgroundColor: selected ? JOB_COLORS.inverse : JOB_COLORS.chipIdle,
                opacity: disabled ? 0.4 : 1,
            }, style]}>
            <Text style={{ color: selected ? JOB_COLORS.onInverse : JOB_COLORS.text }} className="text-sm font-medium">{label}</Text>
        </TouchableOpacity>
    );
}

/** Full-width action button. `tone` picks the accent: primary (white), secondary (translucent) or danger. */
export function ActionButton({ title, onPress, tone = 'primary', disabled = false, loading = false, icon }: {
    title: string;
    onPress: () => void;
    tone?: 'primary' | 'secondary' | 'danger';
    disabled?: boolean;
    loading?: boolean;
    icon?: React.ReactNode;
}) {
    const JOB_COLORS = useJobColors();
    const background = tone === 'primary' ? JOB_COLORS.inverse : tone === 'danger' ? JOB_COLORS.dangerBackground : JOB_COLORS.secondaryButton;
    const color = tone === 'primary' ? JOB_COLORS.onInverse : tone === 'danger' ? JOB_COLORS.danger : JOB_COLORS.text;
    return (
        <TouchableOpacity
            onPress={onPress}
            disabled={disabled || loading}
            activeOpacity={0.8}
            style={{ backgroundColor: background, opacity: disabled ? 0.4 : 1, paddingVertical: 14, borderRadius: 8, gap: 8 }}
            className="flex flex-row items-center justify-center">
            {loading ? <ActivityIndicator size="small" color={color} /> : icon}
            <Text style={{ color }} className="text-lg font-medium">{title}</Text>
        </TouchableOpacity>
    );
}

/** Translation keys - resolve with t() when rendering */
export const RUN_STATUS_LABELS: Record<ScheduledJobRunStatus, string> = {
    queued: tKey('scheduled_jobs.status.queued'),
    running: tKey('scheduled_jobs.status.running'),
    completed: tKey('scheduled_jobs.status.completed'),
    failed: tKey('scheduled_jobs.status.failed'),
    timed_out: tKey('scheduled_jobs.status.timed_out'),
    cancelled: tKey('scheduled_jobs.status.stopped'),
};

export function runStatusColor(status: ScheduledJobRunStatus, JOB_COLORS: JobColors): string {
    switch (status) {
        case 'completed': return JOB_COLORS.success;
        case 'failed': return JOB_COLORS.danger;
        case 'timed_out':
        case 'cancelled': return JOB_COLORS.warning;
        case 'running':
        case 'queued':
        default: return JOB_COLORS.accent;
    }
}

/** Status word colored by outcome, with a spinner while the run is in flight */
export function RunStatusLabel({ status, size = 'sm' }: { status: ScheduledJobRunStatus; size?: 'sm' | 'md' }) {
    const { t } = useTranslation();
    const JOB_COLORS = useJobColors();
    const inFlight = status === 'running' || status === 'queued';
    return (
        <View className="flex flex-row items-center" style={{ gap: 6 }}>
            {inFlight && <ActivityIndicator size="small" color={runStatusColor(status, JOB_COLORS)} style={{ transform: [{ scale: 0.7 }] }} />}
            <Text style={{ color: runStatusColor(status, JOB_COLORS) }} className={size === 'md' ? 'text-base font-medium' : 'text-sm font-medium'}>
                {RUN_STATUS_LABELS[status] ? t(RUN_STATUS_LABELS[status]) : status}
            </Text>
        </View>
    );
}

/** Amber notice used when jobs cannot run with the current LLM provider */
export function NoticeBanner({ title, body, action }: { title: string; body: string; action?: { label: string; onPress: () => void } }) {
    const JOB_COLORS = useJobColors();
    return (
        <View style={{ backgroundColor: JOB_COLORS.warningBackground, borderColor: JOB_COLORS.warningBorder, borderWidth: 1, borderRadius: 8, padding: 14, gap: 6 }}>
            <Text style={{ color: JOB_COLORS.warning }} className="text-base font-semibold">{title}</Text>
            <Text style={{ color: JOB_COLORS.text }} className="text-sm">{body}</Text>
            {action && (
                <TouchableOpacity onPress={action.onPress} style={{ marginTop: 4 }}>
                    <Text style={{ color: JOB_COLORS.warning }} className="text-sm font-medium">{action.label}</Text>
                </TouchableOpacity>
            )}
        </View>
    );
}

/** Relative "in 2h" / "3 min ago" style label, or an absolute date when far away */
export function formatRelativeTime(timestamp: number | null | undefined, now: number = Date.now()): string {
    if (!timestamp) return '—';
    const diff = timestamp - now;
    const abs = Math.abs(diff);
    const minute = 60_000;
    const hour = 60 * minute;
    const day = 24 * hour;
    const future = diff >= 0;
    if (abs < minute) return future ? i18n.t('scheduled_jobs.relative_time.in_under_a_minute') : i18n.t('scheduled_jobs.relative_time.just_now');
    if (abs < hour) {
        const minutes = Math.round(abs / minute);
        return future ? i18n.t('scheduled_jobs.relative_time.in_minutes', { minutes }) : i18n.t('scheduled_jobs.relative_time.minutes_ago', { minutes });
    }
    if (abs < day) {
        const hours = Math.floor(abs / hour);
        const minutes = Math.round((abs % hour) / minute);
        if (minutes) return future ? i18n.t('scheduled_jobs.relative_time.in_hours_minutes', { hours, minutes }) : i18n.t('scheduled_jobs.relative_time.hours_minutes_ago', { hours, minutes });
        return future ? i18n.t('scheduled_jobs.relative_time.in_hours', { hours }) : i18n.t('scheduled_jobs.relative_time.hours_ago', { hours });
    }
    if (abs < 7 * day) {
        const days = Math.round(abs / day);
        return future ? i18n.t('scheduled_jobs.relative_time.in_days', { days }) : i18n.t('scheduled_jobs.relative_time.days_ago', { days });
    }
    return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** `Sep 18, 9:00 AM` */
export function formatDateTime(timestamp: number | null | undefined): string {
    if (!timestamp) return '—';
    return new Date(timestamp).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
