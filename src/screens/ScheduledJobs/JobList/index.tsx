import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { ClockCountdown, CaretRight, Plus } from 'phosphor-react-native';
import SafeView, { usePageColumn } from '@/components/SafeView';
import ToggleSwitch from '@/components/ToggleSwitch';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import useTableChanges from '@/hooks/useTableChanges';
import ScheduledJob, { type ScheduledJobType } from '@/database/models/ScheduledJob';
import ScheduledJobRun, { type ScheduledJobRunType } from '@/database/models/ScheduledJobRun';
import { describeCron } from '@/utils/ScheduledJobs/cron';
import { syncNativeSchedule, supportsBackgroundRuns, openBatterySettings } from '@/utils/ScheduledJobs/scheduler';
import { showToast } from '@/utils/Notification';
import uiStore from '@/store/UIStore';
import { PATHS } from '@/utils/paths';
import { ActionButton, Card, NoticeBanner, RunStatusLabel, ScreenHeader, SectionLabel, UnreadDot, formatRelativeTime, useJobColors } from '../components';
import useJobsBlockedReason, { BLOCKED_COPY } from '../useJobsBlockedReason';
import useBatteryOptimized from '../useBatteryOptimized';

type JobRow = ScheduledJobType & { latestRun: ScheduledJobRunType | null; unread: number };

export default function JobList({ onBack, onCreate, onOpenJob }: { onBack: () => void; onCreate: () => void; onOpenJob: (jobUuid: string) => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const JOB_COLORS = useJobColors();
    const column = usePageColumn();
    const navigation = useNavigation();
    const { blocked } = useJobsBlockedReason();
    const batteryOptimized = useBatteryOptimized();
    const [jobs, setJobs] = useState<JobRow[]>([]);
    const [loading, setLoading] = useState(true);
    useHighjackBackButtonPress(() => { onBack(); return true; });

    const load = useCallback(async () => {
        try {
            const all = await ScheduledJob.find();
            const rows = await Promise.all(all.map(async (job) => ({
                ...job,
                latestRun: await ScheduledJobRun.latestForJob(job.uuid),
                unread: await ScheduledJobRun.unreadCount(job.uuid),
            })));
            setJobs(rows);
        } catch (error) {
            console.error('[ScheduledJobs] failed to load jobs', error);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);
    useTableChanges([ScheduledJob.table, ScheduledJobRun.table], load);

    const toggleEnabled = async (job: JobRow) => {
        // Optimistic flip so the switch animates right away
        setJobs((current) => current.map((row) => (row.uuid === job.uuid ? { ...row, enabled: !row.enabled } : row)));
        try {
            await ScheduledJob.setEnabled(job.uuid, !job.enabled);
            await syncNativeSchedule();
        } catch (error: any) {
            showToast(error?.message || t('scheduled_jobs.update_failed'));
            load();
        }
    };

    const openAppBatterySettings = () => {
        openBatterySettings().catch((error: any) => showToast(error?.message || t('scheduled_jobs.list.open_battery_settings_failed')));
    };

    const goToSettings = () => {
        uiStore.emitter.emit(uiStore.globalEvents.REDIRECT, { path: PATHS.user_settings });
        navigation.reset({
            index: 0,
            // @ts-ignore
            routes: [{ name: PATHS.user_settings }],
        });
    };

    return (
        <SafeView scrollable={false} safeAreaClassNames="pt-[21px]" containerClassNames="flex-1 flex flex-col" safeAreaStyle={{ backgroundColor: JOB_COLORS.page }}>
            <ScreenHeader title={t('scheduled_jobs.title')} onBack={onBack} />
            <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={[{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 24, flexGrow: 1 }, column]}>
                {blocked && (
                    <NoticeBanner
                        title={t(BLOCKED_COPY[blocked].title)}
                        body={t(BLOCKED_COPY[blocked].body)}
                        action={{ label: t('scheduled_jobs.list.open_llm_settings'), onPress: goToSettings }}
                    />
                )}
                {!blocked && batteryOptimized && (
                    <NoticeBanner
                        title={t('scheduled_jobs.list.battery_optimized_title')}
                        body={t('scheduled_jobs.list.battery_optimized_body')}
                        action={{ label: t('scheduled_jobs.list.open_battery_settings'), onPress: openAppBatterySettings }}
                    />
                )}

                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <SectionLabel trailing={!!jobs.length && <Text style={{ color: JOB_COLORS.muted }} className="text-sm">{t('scheduled_jobs.list.enabled_count', { enabled: jobs.filter((j) => j.enabled).length, total: jobs.length })}</Text>}>
                        {t('scheduled_jobs.list.your_jobs')}
                    </SectionLabel>
                    {loading ? (
                        <View className="w-full items-center" style={{ paddingVertical: 40 }}>
                            <ActivityIndicator size="large" color={JOB_COLORS.text} />
                        </View>
                    ) : jobs.length === 0 ? (
                        <EmptyState blocked={!!blocked} onCreate={onCreate} />
                    ) : (
                        <Card style={{ gap: 0, paddingVertical: 4 }}>
                            {jobs.map((job, index) => (
                                <JobListRow
                                    key={job.uuid}
                                    job={job}
                                    last={index === jobs.length - 1}
                                    paused={!!blocked}
                                    onPress={() => onOpenJob(job.uuid)}
                                    onToggle={() => toggleEnabled(job)}
                                />
                            ))}
                        </Card>
                    )}
                    <Text style={{ color: JOB_COLORS.muted }} className="text-sm">
                        {supportsBackgroundRuns() ? t('scheduled_jobs.list.explainer_background') : t('scheduled_jobs.list.explainer_foreground')}
                    </Text>
                </View>
            </ScrollView>

            {(jobs.length > 0 || loading) && (
                <View style={[{ paddingHorizontal: 8, paddingBottom: insets.bottom + 12, paddingTop: 8 }, column]}>
                    <ActionButton title={t('scheduled_jobs.list.new_job')} icon={<Plus size={20} color={JOB_COLORS.onInverse} weight="bold" />} onPress={onCreate} disabled={!!blocked} />
                </View>
            )}
        </SafeView>
    );
}

function JobListRow({ job, last, paused, onPress, onToggle }: { job: JobRow; last: boolean; paused: boolean; onPress: () => void; onToggle: () => void }) {
    const { t } = useTranslation();
    const JOB_COLORS = useJobColors();
    const inFlight = job.latestRun?.status === 'running' || job.latestRun?.status === 'queued';
    let statusLine: string;
    if (inFlight) statusLine = t('scheduled_jobs.running_now');
    else if (!job.enabled) statusLine = t('scheduled_jobs.paused');
    else if (paused) statusLine = t('scheduled_jobs.list.waiting_for_cloud');
    else if (job.nextRunAt) statusLine = t('scheduled_jobs.list.next_run', { time: formatRelativeTime(job.nextRunAt) });
    else statusLine = t('scheduled_jobs.list.not_scheduled');

    return (
        <TouchableOpacity
            onPress={onPress}
            activeOpacity={0.7}
            className="flex flex-row items-center"
            style={{ gap: 12, paddingVertical: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: JOB_COLORS.divider }}>
            <View className="flex-1 flex flex-col" style={{ gap: 2 }}>
                <View className="flex flex-row items-center" style={{ gap: 8 }}>
                    {job.unread > 0 && <UnreadDot />}
                    <Text numberOfLines={1} style={{ color: job.enabled ? JOB_COLORS.text : JOB_COLORS.muted, flexShrink: 1 }} className="text-lg font-medium">{job.name}</Text>
                </View>
                <Text numberOfLines={1} style={{ color: JOB_COLORS.muted }} className="text-sm">{describeCron(job.schedule)}</Text>
                <View className="flex flex-row items-center" style={{ gap: 6 }}>
                    {job.latestRun && !inFlight && <RunStatusLabel status={job.latestRun.status} />}
                    {job.latestRun && !inFlight && <Text style={{ color: JOB_COLORS.muted }} className="text-sm">·</Text>}
                    <Text style={{ color: inFlight ? JOB_COLORS.accent : JOB_COLORS.muted }} className="text-sm">{statusLine}</Text>
                </View>
            </View>
            <ToggleSwitch isOn={job.enabled} onToggle={onToggle} />
            <CaretRight size={18} color={JOB_COLORS.muted} />
        </TouchableOpacity>
    );
}

function EmptyState({ blocked, onCreate }: { blocked: boolean; onCreate: () => void }) {
    const JOB_COLORS = useJobColors();
    const { t } = useTranslation();
    return (
        <Card style={{ alignItems: 'center', paddingVertical: 32, gap: 16 }}>
            <View style={{ backgroundColor: JOB_COLORS.chip, width: 64, height: 64 }} className="flex items-center justify-center rounded-full">
                <ClockCountdown size={32} color={JOB_COLORS.text} />
            </View>
            <View className="flex flex-col items-center" style={{ gap: 6 }}>
                <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('scheduled_jobs.list.empty_title')}</Text>
                <Text style={{ color: JOB_COLORS.muted, textAlign: 'center', paddingHorizontal: 12 }} className="text-sm">
                    {t('scheduled_jobs.list.empty_body')}
                </Text>
            </View>
            <View style={{ width: '100%' }}>
                <ActionButton title={t('scheduled_jobs.list.create_first')} icon={<Plus size={20} color={JOB_COLORS.onInverse} weight="bold" />} onPress={onCreate} disabled={blocked} />
            </View>
        </Card>
    );
}
