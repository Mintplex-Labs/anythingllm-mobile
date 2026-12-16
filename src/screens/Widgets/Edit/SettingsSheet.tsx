import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, TouchableOpacity, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
    BottomSheetBackdrop,
    BottomSheetScrollView,
    BottomSheetTextInput,
    type BottomSheetBackdropProps,
    type BottomSheetScrollViewMethods,
} from '@gorhom/bottom-sheet';
import { CaretDown, CaretRight } from 'phosphor-react-native';
import { BottomSheetModal } from '@/components/BottomSheetModal';
import AwaitableAlert from '@/components/AwaitableAlert';
import { SheetHeader, useSheetColors } from '@/components/SheetMenu';
import ToggleSwitch from '@/components/ToggleSwitch';
import useKeyboardHeight from '@/hooks/useKeyboardHeight';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import useWideLayout, { useSheetFrame } from '@/hooks/useWideLayout';
import { tKey } from '@/i18n';
import { ActionButton, Chip, useJobColors } from '@/screens/ScheduledJobs/components';
import { showToast } from '@/utils/Notification';
import { WidgetsNative } from '@/utils/Widgets/native';
import { WIDGET_LIMITS, type WidgetRecord, type WidgetSecret } from '@/utils/Widgets/types';
import { confirmAndDeleteWidget } from '../actions';
import { WIDGET_INPUT_STYLE } from '../Manager/WidgetActionsSheet';

export type SettingsSection = 'sites' | 'keys';
/** Sections the sheet can scroll to: the ones it opens on, plus the one holding the name field. */
type TrackedSection = SettingsSection | 'name';

/** `label` is a translation key - resolved with t() when rendered */
const REFRESH_OPTIONS: { minutes: number; label: string }[] = [
    { minutes: 15, label: tKey('widgets.setup.refresh_15') },
    { minutes: 30, label: tKey('widgets.setup.refresh_30') },
    { minutes: 60, label: tKey('widgets.setup.refresh_60') },
    { minutes: 120, label: tKey('widgets.setup.refresh_120') },
];

/**
 * A widget's setup: the sites it may call, its keys, how often it refreshes, its name, its saved
 * data, and delete. Opened from the edit page's gear, or from the setup banner scrolled to the part
 * that still needs the user.
 */
export default function WidgetSettingsSheet({
    sheetRef,
    record,
    focusSection,
    onRecordChange,
    onDeleted,
    onDismiss,
}: {
    sheetRef: React.RefObject<BottomSheetModal | null>;
    record: WidgetRecord;
    /** Scrolled to when the sheet opens. */
    focusSection: SettingsSection | null;
    onRecordChange: (record: WidgetRecord) => void;
    onDeleted: () => void;
    onDismiss?: () => void;
}) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const keyboardHeight = useKeyboardHeight();
    const { windowHeight } = useWideLayout();
    const sheetFrame = useSheetFrame();
    const { sheetBackground, mutedText } = useSheetColors();
    const scrollRef = useRef<BottomSheetScrollViewMethods>(null);
    const sectionOffsets = useRef<Partial<Record<TrackedSection, number>>>({});

    const renderBackdrop = useCallback(
        (props: BottomSheetBackdropProps) => <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.7} />,
        [],
    );

    const onSheetChange = (index: number) => {
        if (index < 0 || !focusSection) return;
        const y = sectionOffsets.current[focusSection];
        if (y !== undefined) scrollRef.current?.scrollTo({ y, animated: true });
    };

    const trackSection = (section: TrackedSection) => (event: LayoutChangeEvent) => {
        sectionOffsets.current[section] = event.nativeEvent.layout.y;
    };

    // Edge-to-edge, the window does not shrink for the keyboard: the sheet stays at its full height
    // behind it, and the scroll view sees a focused field as visible even when the keyboard covers
    // it. Once the keyboard is up (and the content has its room to scroll), bring the field's section
    // to the top of the sheet.
    const pendingReveal = useRef<number | null>(null);
    const flushReveal = useCallback(() => {
        if (pendingReveal.current === null) return;
        scrollRef.current?.scrollTo({ y: pendingReveal.current, animated: true });
        pendingReveal.current = null;
    }, []);
    const revealSection = (section: TrackedSection, offsetInSection = 0) => {
        const y = sectionOffsets.current[section];
        if (y === undefined) return;
        pendingReveal.current = y + offsetInSection;
        // Moving between fields with the keyboard already up gets no new keyboard event.
        if (keyboardHeight > 0) requestAnimationFrame(flushReveal);
    };
    useEffect(() => {
        if (keyboardHeight > 0) requestAnimationFrame(flushReveal);
        else pendingReveal.current = null;
    }, [keyboardHeight, flushReveal]);

    const remove = async () => {
        if (await confirmAndDeleteWidget(record)) {
            sheetRef.current?.dismiss();
            onDeleted();
        }
    };

    return (
        <BottomSheetModal
            ref={sheetRef}
            style={sheetFrame}
            index={0}
            enableDynamicSizing
            maxDynamicContentSize={windowHeight * 0.85}
            enablePanDownToClose
            keyboardBehavior="extend"
            keyboardBlurBehavior="restore"
            android_keyboardInputMode="adjustResize"
            backdropComponent={renderBackdrop}
            backgroundStyle={{ backgroundColor: sheetBackground }}
            handleIndicatorStyle={{ backgroundColor: mutedText, width: 45, margin: 10 }}
            onChange={onSheetChange}
            onDismiss={onDismiss}>
            <BottomSheetScrollView
                ref={scrollRef}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16) + 8 + keyboardHeight, gap: 28 }}>
                <SheetHeader title={t('widgets.setup.title')} subtitle={record.name} />

                <View onLayout={trackSection('sites')}>
                    <SitesSection record={record} onRecordChange={onRecordChange} />
                </View>
                {record.secrets.length > 0 && (
                    <View onLayout={trackSection('keys')}>
                        <KeysSection record={record} onRecordChange={onRecordChange} onInputFocus={(rowY) => revealSection('keys', rowY)} />
                    </View>
                )}
                <RefreshSection record={record} onRecordChange={onRecordChange} />
                <View onLayout={trackSection('name')}>
                    <NameSection record={record} onRecordChange={onRecordChange} onInputFocus={() => revealSection('name')} />
                </View>
                <SavedDataSection record={record} onRecordChange={onRecordChange} />
                <Section title={t('widgets.setup.delete_title')}>
                    <ActionButton title={t('widgets.setup.delete_button')} tone="danger" onPress={remove} />
                </Section>
            </BottomSheetScrollView>
        </BottomSheetModal>
    );
}

type SectionProps = { record: WidgetRecord; onRecordChange: (record: WidgetRecord) => void };

/** Section heading, content and a muted note, spaced like the tools sheet. */
function Section({ title, helper, children }: { title: string; helper?: string; children: React.ReactNode }) {
    const palette = usePalette();
    return (
        <View style={{ gap: 12 }} className="flex w-full flex-col">
            <Text className="text-white light:text-[#0E0F0F] font-semibold">{title}</Text>
            {children}
            {!!helper && <Text style={{ color: palette.textSecondary }} className="text-sm">{helper}</Text>}
        </View>
    );
}

function SitesSection({ record, onRecordChange }: SectionProps) {
    const { t } = useTranslation();
    const palette = usePalette();
    // Flip the switch right away; native confirms or the toast explains and it flips back.
    const [pending, setPending] = useState<Record<string, boolean>>({});

    const toggle = async (host: string, approved: boolean) => {
        setPending((current) => ({ ...current, [host]: approved }));
        try {
            onRecordChange(await WidgetsNative.setHostApproved(record.id, host, approved));
        } catch (error: any) {
            showToast(error?.message || t('widgets.setup.update_failed'), 'long');
        } finally {
            setPending((current) => {
                const rest = { ...current };
                delete rest[host];
                return rest;
            });
        }
    };

    return (
        <Section title={t('widgets.setup.sites_title')} helper={record.hosts.length ? t('widgets.setup.sites_helper') : undefined}>
            {record.hosts.length === 0 ? (
                <Text style={{ color: palette.textSecondary }} className="text-sm">{t('widgets.setup.sites_empty')}</Text>
            ) : (
                record.hosts.map(({ host, approved }) => {
                    const isOn = pending[host] ?? approved;
                    return (
                        <View
                            key={host}
                            className="flex w-full flex-row items-center justify-between"
                            accessible
                            accessibilityRole="switch"
                            accessibilityLabel={t('widgets.setup.allow_site_label', { host })}
                            accessibilityState={{ checked: isOn }}
                            accessibilityActions={[{ name: 'activate' }]}
                            onAccessibilityAction={() => toggle(host, !isOn)}>
                            <Text numberOfLines={1} style={{ color: palette.text, fontFamily: 'monospace', flex: 1, paddingRight: 12 }} className="text-[14px]">{host}</Text>
                            <ToggleSwitch isOn={isOn} onToggle={() => toggle(host, !isOn)} />
                        </View>
                    );
                })
            )}
        </Section>
    );
}

/** `onInputFocus` gets the focused row's offset within the section. */
function KeysSection({ record, onRecordChange, onInputFocus }: SectionProps & { onInputFocus: (rowY: number) => void }) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState<string | null>(null);
    const rowOffsets = useRef<Record<string, number>>({});
    return (
        <Section title={t('widgets.setup.keys_title')} helper={t('widgets.setup.keys_helper')}>
            {record.secrets.map((secret) => (
                <SecretRow
                    key={secret.name}
                    onLayout={(event) => { rowOffsets.current[secret.name] = event.nativeEvent.layout.y; }}
                    onInputFocus={() => onInputFocus(rowOffsets.current[secret.name] ?? 0)}
                    widgetId={record.id}
                    secret={secret}
                    expanded={expanded === secret.name}
                    onToggleExpanded={() => setExpanded((current) => (current === secret.name ? null : secret.name))}
                    onSaved={(next) => {
                        onRecordChange(next);
                        setExpanded(null);
                    }}
                />
            ))}
        </Section>
    );
}

/** One key: never shows a stored value, only whether one is saved. */
function SecretRow({ widgetId, secret, expanded, onToggleExpanded, onSaved, onLayout, onInputFocus }: {
    widgetId: string;
    secret: WidgetSecret;
    expanded: boolean;
    onToggleExpanded: () => void;
    onSaved: (record: WidgetRecord) => void;
    onLayout: (event: LayoutChangeEvent) => void;
    onInputFocus: () => void;
}) {
    const { t } = useTranslation();
    const palette = usePalette();
    const isLight = useIsLightMode();
    const JOB_COLORS = useJobColors();
    const [value, setValue] = useState('');
    const [busy, setBusy] = useState<'save' | 'remove' | null>(null);

    useEffect(() => { if (!expanded) setValue(''); }, [expanded]);

    const save = async () => {
        if (!value.trim()) return;
        setBusy('save');
        try {
            const next = await WidgetsNative.setSecret(widgetId, secret.name, value.trim());
            setValue('');
            showToast(t('widgets.setup.key_saved_toast', { label: secret.label }));
            onSaved(next);
        } catch (error: any) {
            showToast(error?.message || t('widgets.setup.update_failed'), 'long');
        } finally {
            setBusy(null);
        }
    };

    const remove = async () => {
        setBusy('remove');
        try {
            onSaved(await WidgetsNative.clearSecret(widgetId, secret.name));
        } catch (error: any) {
            showToast(error?.message || t('widgets.setup.update_failed'), 'long');
        } finally {
            setBusy(null);
        }
    };

    const status = secret.isSet ? t('widgets.setup.key_saved') : t('widgets.setup.key_not_set');
    const Caret = expanded ? CaretDown : CaretRight;
    return (
        <View style={{ gap: 12 }} onLayout={onLayout}>
            <TouchableOpacity
                onPress={onToggleExpanded}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`${secret.label}, ${status}`}
                accessibilityState={{ expanded }}
                className="flex w-full flex-row items-center">
                <View className="flex-1 flex flex-col" style={{ paddingRight: 12 }}>
                    <Text style={{ color: palette.text }} className="text-[14px] font-semibold">{secret.label}</Text>
                    <Text numberOfLines={1} style={{ color: palette.textSecondary }} className="text-sm">{t('widgets.setup.key_host', { host: secret.host })}</Text>
                </View>
                <View style={{ gap: 4 }} className="flex flex-row items-center">
                    <Text style={{ color: secret.isSet ? JOB_COLORS.success : JOB_COLORS.warning }} className="text-sm">{status}</Text>
                    <Caret size={18} color={palette.iconSecondary} />
                </View>
            </TouchableOpacity>
            {expanded && (
                <View style={{ gap: 10 }}>
                    <BottomSheetTextInput
                        value={value}
                        onChangeText={setValue}
                        autoFocus
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoComplete="off"
                        importantForAutofill="no"
                        contextMenuHidden={false}
                        placeholder={secret.isSet ? t('widgets.setup.key_replace_placeholder') : t('widgets.setup.key_placeholder')}
                        placeholderTextColor={isLight ? palette.placeholder : palette.textMuted}
                        returnKeyType="done"
                        onSubmitEditing={save}
                        onFocus={onInputFocus}
                        accessibilityLabel={secret.label}
                        style={{ ...WIDGET_INPUT_STYLE, backgroundColor: palette.surfaceRaised, color: palette.text }}
                    />
                    <View className="flex flex-row" style={{ gap: 10 }}>
                        <View style={{ flex: 1 }}>
                            <ActionButton title={t('common.save')} onPress={save} loading={busy === 'save'} disabled={!value.trim() || busy !== null} />
                        </View>
                        {secret.isSet && (
                            <View style={{ flex: 1 }}>
                                <ActionButton title={t('common.remove')} tone="danger" onPress={remove} loading={busy === 'remove'} disabled={busy !== null} />
                            </View>
                        )}
                    </View>
                </View>
            )}
        </View>
    );
}

function RefreshSection({ record, onRecordChange }: SectionProps) {
    const { t } = useTranslation();
    const [selected, setSelected] = useState(record.refreshIntervalMins);
    useEffect(() => { setSelected(record.refreshIntervalMins); }, [record.refreshIntervalMins]);

    const choose = async (minutes: number) => {
        if (minutes === selected) return;
        const previous = selected;
        setSelected(minutes);
        try {
            onRecordChange(await WidgetsNative.update(record.id, { refreshIntervalMins: minutes }));
        } catch (error: any) {
            setSelected(previous);
            showToast(error?.message || t('widgets.setup.update_failed'), 'long');
        }
    };

    return (
        <Section title={t('widgets.setup.refresh_title')} helper={t('widgets.setup.refresh_helper')}>
            <View className="flex flex-row flex-wrap" style={{ gap: 8 }}>
                {REFRESH_OPTIONS.map((option) => (
                    <Chip key={option.minutes} label={t(option.label)} selected={selected === option.minutes} onPress={() => choose(option.minutes)} />
                ))}
            </View>
        </Section>
    );
}

function NameSection({ record, onRecordChange, onInputFocus }: SectionProps & { onInputFocus: () => void }) {
    const { t } = useTranslation();
    const palette = usePalette();
    const isLight = useIsLightMode();
    const [name, setName] = useState(record.name);
    const [saving, setSaving] = useState(false);
    useEffect(() => { setName(record.name); }, [record.name]);
    const changed = !!name.trim() && name.trim() !== record.name;

    const save = async () => {
        if (!changed) return;
        setSaving(true);
        try {
            onRecordChange(await WidgetsNative.update(record.id, { name: name.trim() }));
            showToast(t('widgets.setup.renamed'));
        } catch (error: any) {
            showToast(error?.message || t('widgets.manager.rename_failed'), 'long');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Section title={t('widgets.setup.name_title')}>
            <BottomSheetTextInput
                value={name}
                onChangeText={setName}
                maxLength={WIDGET_LIMITS.nameLength}
                placeholder={t('widgets.setup.name_placeholder')}
                placeholderTextColor={isLight ? palette.placeholder : palette.textMuted}
                returnKeyType="done"
                onSubmitEditing={save}
                onFocus={onInputFocus}
                accessibilityLabel={t('widgets.setup.name_title')}
                style={{ ...WIDGET_INPUT_STYLE, backgroundColor: palette.surfaceRaised, color: palette.text }}
            />
            {changed && <ActionButton title={t('common.save')} tone="secondary" onPress={save} loading={saving} />}
        </Section>
    );
}

function SavedDataSection({ record, onRecordChange }: SectionProps) {
    const { t } = useTranslation();
    const [resetting, setResetting] = useState(false);

    const reset = async () => {
        const confirmed = await AwaitableAlert(
            t('widgets.setup.reset_data_confirm_title'),
            t('widgets.setup.reset_data_confirm_message'),
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('common.reset'), style: 'destructive' },
        );
        if (!confirmed) return;
        setResetting(true);
        try {
            onRecordChange(await WidgetsNative.update(record.id, { state: {} }));
            showToast(t('widgets.setup.reset_data_done'));
        } catch (error: any) {
            showToast(error?.message || t('widgets.setup.update_failed'), 'long');
        } finally {
            setResetting(false);
        }
    };

    return (
        <Section title={t('widgets.setup.saved_data_title')} helper={t('widgets.setup.saved_data_helper')}>
            <ActionButton title={t('widgets.setup.reset_data')} tone="secondary" onPress={reset} loading={resetting} />
        </Section>
    );
}
