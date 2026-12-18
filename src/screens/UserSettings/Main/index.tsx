import { Linking, Platform, Text, TouchableOpacity, View, ScrollView } from 'react-native';
import SafeView, { usePageColumn } from '@/components/SafeView';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  CaretRight,
  File,
  RedditLogo,
  FileText,
  FileLock,
  ChartBar,
  GithubLogo,
  Microphone,
  Scroll,
  ShieldCheck,
  Sparkle,
  TextAa,
  Translate,
  Waveform,
  Wrench,
  type Icon,
  CircleHalf,
  SquaresFour,
} from 'phosphor-react-native';
import { WidgetsNative, widgetsPlatformSupported } from '@/utils/Widgets/native';
import { currentThemePreference } from '@/utils/themePreference';
import { THEME_OPTIONS } from '../Appearance';
import { useTranslation } from 'react-i18next';
import i18n, { LANGUAGES, currentLanguage, tKey } from '@/i18n';
import { isQuickContextAvailable } from '@/quickContext';
import { isAssistantAvailable } from '@/assistant';
import { IWorkspacePageKey } from '../index';
import uiStore from '@/store/UIStore';
import { PATHS } from '@/utils/paths';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import AwaitableAlert from '@/components/AwaitableAlert';
import { useEffect, useRef, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import useLLMPreference from '@/hooks/useLLMPreference';
import { startCase } from 'lodash';
import Workspace from '@/database/models/Workspace';
import WorkspaceThread from '@/database/models/WorkspaceThread';
import Document from '@/database/models/Document';
import Memory from '@/database/models/Memory';
import ScheduledJob from '@/database/models/ScheduledJob';
import { syncNativeSchedule } from '@/utils/ScheduledJobs/scheduler';
import WorkspaceChat from '@/database/models/WorkspaceChat';
import uninstallAllModels from '@/utils/models/manager';
import { deleteAllAppFiles } from '@/utils/fs/cleanup';
import { findSpeechLanguage, getSavedSpeechLanguage } from '@/utils/speechLanguage';
import { getSavedSpeechRecognizer, listSpeechRecognizers, recognizerName } from '@/utils/speechRecognizer';
import { showToast } from '@/utils/Notification';
import MonoProviderIcon from '@/components/MonoProviderIcon';
import ApkVersion from './ApkVersion';
import DeviceInfo from 'react-native-device-info';
import { getChangelogForVersion } from '@/utils/changelog';
import ChangelogModal from '@/components/ChangelogModal';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';

interface MainViewProps {
  goToPage: (page: IWorkspacePageKey) => void;
}

type SupportLink = {
  /** Translation key - resolved with t() when rendered */
  title: string;
  link?: string;
  icon: Icon;
  onPress?: (() => void) | null;
  borderBottom?: boolean;
}

function parsedModelName(modelName: string) {
  if (!modelName) return null;
  return modelName
    .split('/')
    .pop()
    ?.replaceAll(new RegExp('(-?)(gguf|GGUF|Gguf)$', 'g'), '') // Remove -gguf suffix
    ?.replaceAll(new RegExp('-', 'g'), ' ') // Replace - with space
    ?.replace(/^./, str => startCase(str)); // Capitalize first letter
}

const ABOUT_LINKS: SupportLink[] = [
  {
    title: tKey('settings.about.star_github'),
    link: "https://github.com/Mintplex-Labs/Anything-LLM",
    icon: GithubLogo,
  },
  {
    title: tKey('settings.about.join_community'),
    link: 'https://www.reddit.com/r/anythingllm/',
    icon: RedditLogo,
  },
]

const UTILITY_LINKS: SupportLink[] = [
  {
    title: tKey('settings.utility.clear_temp_files'),
    icon: File,
    onPress: async () => {
      // Processed upload text, every file the assistant generated (download cards go to their "missing" state),
      // and any picker/upload scratch files
      await deleteAllAppFiles();
      showToast(i18n.t('settings.utility.temp_files_cleared'));
    },
  },
]

const LEGAL_LINKS: SupportLink[] = [
  {
    title: tKey('settings.legal.terms'),
    link: 'https://docs.anythingllm.com/mobile/terms',
    icon: FileText,
  },
  {
    title: tKey('settings.legal.privacy'),
    link: 'https://docs.anythingllm.com/mobile/privacy',
    icon: FileLock,
  },
]

const changelogEntry = getChangelogForVersion(DeviceInfo.getVersion());

export function MainView({ goToPage }: MainViewProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const column = usePageColumn();
  const activeLanguage = LANGUAGES.find(lang => lang.code === currentLanguage());
  // null follows the device, undefined while loading
  const [speechLanguage, setSpeechLanguage] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    getSavedSpeechLanguage().then(setSpeechLanguage);
  }, []);
  // Name of the picked recognizer, null when automatic (or the pick was uninstalled), undefined while loading
  const [speechEngine, setSpeechEngine] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    Promise.all([getSavedSpeechRecognizer(), listSpeechRecognizers()]).then(([saved, { recognizers }]) => {
      setSpeechEngine(recognizerName(recognizers.find(r => r.component === saved)) ?? null);
    });
  }, []);
  const { llmPreferences, providerToName } = useLLMPreference();
  const scrollViewRef = useRef<ScrollView>(null);
  const [changelogVisible, setChangelogVisible] = useState(false);
  function goBack() {
    navigation.reset({
      index: 0,
      // @ts-ignore
      routes: [{ name: PATHS.home }],
    });
    return true;
  }
  /**
   * Widgets live in a native database, so wiping the chat tables alone would leave them behind
   * pointing at edit threads that no longer exist.
   */
  async function removeAllWidgets() {
    if (!widgetsPlatformSupported) return;
    try {
      const widgets = await WidgetsNative.list();
      await Promise.all(widgets.map((widget) => WidgetsNative.remove(widget.id)));
    } catch (error) {
      console.log('Could not remove widgets during reset', error);
    }
  }
  async function resetAnythingLLM() {
    const confirm = await AwaitableAlert(
      t('settings.reset.title'),
      t('settings.reset.confirm_message'),
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('settings.reset.confirm_button'), style: 'destructive' },
    );
    if (!confirm) return;
    await Promise.all([
      Workspace.deleteAll(),
      WorkspaceChat.deleteAll(),
      WorkspaceThread.deleteAll(),
      Document.deleteAll(true),
      Memory.deleteAll(),
      ScheduledJob.deleteAll(),
      removeAllWidgets(),
      uninstallAllModels(),
      deleteAllAppFiles(),
    ]);
    await syncNativeSchedule();
    await uiStore.resetAllStorage();
    uiStore.emitter.emit(uiStore.globalEvents.ONBOARDING_RESET);
    // Defer navigation reset to the next frame so the component tree
    // re-renders with onboarding screens registered in the navigator.
    setTimeout(() => {
      navigation.reset({
        index: 0,
        // @ts-ignore
        routes: [{ name: PATHS.onboarding.welcome }],
      });
    }, 0);
    return true;
  }
  useHighjackBackButtonPress(goBack);

  return (
    <SafeView
      scrollable={false}
      safeAreaClassNames="pt-[21px]"
      containerClassNames="flex-1 flex flex-col"
      safeAreaStyle={{ backgroundColor: palette.bgElevated }}>
      {/* Header */}
      <View
        style={[{
          paddingHorizontal: 30,
          paddingTop: insets.top,
          paddingBottom: 20,
        }, column]}
        className="w-full flex flex-row items-center justify-center relative">
        <TouchableOpacity
          onPress={goBack}
          className="absolute left-0 flex flex-row items-center gap-2">
          <ArrowLeft size={24} color={palette.icon} weight="bold" />
        </TouchableOpacity>
        <Text
          style={{ maxWidth: '80%' }}
          numberOfLines={1}
          ellipsizeMode="middle"
          className="text-white light:text-[#0E0F0F] text-lg font-medium">
          {t('common.settings')}
        </Text>
      </View>

      <ScrollView
        ref={scrollViewRef}
        showsVerticalScrollIndicator={false}
        contentContainerClassName="flex flex-col justify-between"
        contentContainerStyle={[{
          paddingHorizontal: 8,
          paddingBottom: insets.bottom + 20,
          gap: 24,
          flexGrow: 1,
        }, column]}>
        <View className="w-full flex flex-col" style={{ gap: 24 }}>
          {/* Selected Provider and Model */}
          <View className="w-full flex flex-col" style={{ gap: 12 }}>
            <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">
              {t('settings.llm_preference.title')}
            </Text>
            <TouchableOpacity
              style={{ backgroundColor: palette.surfaceRaised, padding: 14, gap: 20 }}
              className="w-full flex flex-row items-center rounded-lg"
              onPress={() => goToPage('advanced_model_preferences')}>
              <View className="flex flex-row gap-2 items-center">
                <MonoProviderIcon
                  provider={llmPreferences.provider}
                  size={22}
                  color={palette.icon}
                />
                <Text className="text-white light:text-[#0E0F0F] text-lg">
                  {providerToName(llmPreferences.provider)}
                </Text>
              </View>
              <View className="flex flex-1 flex-row gap-2 items-center justify-between">
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={{ color: palette.textSecondary }}
                  className="text-lg flex-1 text-right">
                  {parsedModelName(llmPreferences.config.model)}
                </Text>
                <CaretRight size={18} color={palette.icon} />
              </View>
            </TouchableOpacity>
            <Text style={{ color: palette.textSecondary }} className="text-sm">
              {t('settings.llm_preference.description')}
            </Text>
          </View>

          {/* System-level integrations (Android only for now) - each can be switched off on its own page */}
          {(isQuickContextAvailable() || isAssistantAvailable() || widgetsPlatformSupported) && (
            <View className="w-full flex flex-col" style={{ gap: 12 }}>
              <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">
                {t('settings.special_tools.title')}
              </Text>
              <View
                className="flex flex-col"
                style={{
                  backgroundColor: palette.surface,
                  padding: 14,
                  gap: 12,
                  borderRadius: 8,
                }}>
                {isAssistantAvailable() && (
                  <SupportItem
                    title={t('settings.special_tools.assistant')}
                    icon={<Sparkle size={18} color={palette.icon} />}
                    onPress={() => goToPage('assistant')}
                    borderBottom={isQuickContextAvailable() || widgetsPlatformSupported}

                  />
                )}
                {isQuickContextAvailable() && (
                  <SupportItem
                    title={t('settings.special_tools.ask_with_anythingllm')}
                    icon={<TextAa size={18} color={palette.icon} />}
                    onPress={() => goToPage('special_tools')}
                    borderBottom={widgetsPlatformSupported}
                  />
                )}
                {widgetsPlatformSupported && (
                  <SupportItem
                    title={t('widgets.manager.title')}
                    icon={<SquaresFour size={18} color={palette.icon} />}
                    onPress={() => goToPage('widgets')}
                    borderBottom={false}
                  />
                )}
              </View>
            </View>
          )}

          {/* About AnythingLLM */}
          <View className="w-full flex flex-col" style={{ gap: 12 }}>
            <ApkVersion />
            <View
              className="flex flex-col"
              style={{
                backgroundColor: palette.surface,
                padding: 14,
                gap: 12,
                borderRadius: 8,
              }}>
              {changelogEntry && (
                <SupportItem
                  title={t('settings.about.release_notes', { version: changelogEntry.version })}
                  icon={<Scroll size={18} color={palette.icon} />}
                  onPress={() => setChangelogVisible(true)}
                  borderBottom={ABOUT_LINKS.length > 0}
                />
              )}
              {ABOUT_LINKS.map((link, index) => {
                return (
                  <SupportItem
                    key={index}
                    title={t(link.title)}
                    link={link.link}
                    icon={<link.icon size={18} color={palette.icon} />}
                    onPress={link.onPress}
                    borderBottom={index !== ABOUT_LINKS.length - 1}
                  />
                );
              })}
            </View>
          </View>

          <View className="w-full flex flex-col" style={{ gap: 12 }}>
            <View className="flex flex-row items-end justify-between">
              <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">
                {t('settings.voice.title')}
              </Text>
            </View>
            <View
              className="flex flex-col"
              style={{
                backgroundColor: palette.surface,
                padding: 14,
                gap: 12,
                borderRadius: 8,
              }}>
              {/* Dictation language - follows the device unless picked, independent of the UI language */}
              <SupportItem
                title={t('settings.language.voice_input_language')}
                icon={<Microphone size={18} color={palette.icon} />}
                value={
                  speechLanguage === undefined
                    ? undefined
                    : speechLanguage === null
                      ? t('voice_input_language.device_default')
                      : findSpeechLanguage(speechLanguage)?.nativeName ?? speechLanguage
                }
                onPress={() => goToPage('voice_input_language')}
                borderBottom={Platform.OS === 'android'}
              />
              {/* Speech recognizer - Android only, Google's unless picked */}
              {Platform.OS === 'android' && (
                <SupportItem
                  title={t('settings.language.voice_input_engine')}
                  icon={<Waveform size={18} color={palette.icon} />}
                  value={speechEngine === undefined ? undefined : speechEngine ?? t('voice_input_engine.automatic')}
                  onPress={() => goToPage('voice_input_engine')}
                  borderBottom={false}
                />
              )}
            </View>
          </View>

          <View className="w-full flex flex-col" style={{ gap: 12 }}>
            <View className="flex flex-row items-end justify-between">
              <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">
                {t('settings.tool_calling.title')}
              </Text>
            </View>
            <View
              className="flex flex-col"
              style={{
                backgroundColor: palette.surface,
                padding: 14,
                gap: 12,
                borderRadius: 8,
              }}>
              <SupportItem
                title={t('settings.utility.tool_limits')}
                icon={<Wrench size={18} color={palette.icon} />}
                onPress={() => goToPage('tool_limits')}
              />
              <SupportItem
                title={t('settings.utility.tool_auto_approvals')}
                icon={<ShieldCheck size={18} color={palette.icon} />}
                onPress={() => goToPage('tool_auto_approvals')}
                borderBottom={false}
              />
            </View>
          </View>

          <View className="w-full flex flex-col" style={{ gap: 12 }}>
            <View className="flex flex-row items-end justify-between">
              <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">
                {t('settings.utility.title')}
              </Text>
            </View>
            <View
              className="flex flex-col"
              style={{
                backgroundColor: palette.surface,
                padding: 14,
                gap: 12,
                borderRadius: 8,
              }}>
              <SupportItem
                title={t('appearance.title')}
                icon={<CircleHalf size={18} color={palette.icon} />}
                value={t(THEME_OPTIONS[currentThemePreference()].title)}
                onPress={() => goToPage('appearance')}
              />
              {/* UI language - detected from the device on first launch */}
              <SupportItem
                title={t('settings.language.app_language')}
                icon={<Translate size={18} color={palette.icon} />}
                value={activeLanguage?.nativeName}
                onPress={() => goToPage('language')}
              />
              <SupportItem
                title={t('settings.utility.anonymous_telemetry')}
                icon={<ChartBar size={18} color={palette.icon} />}
                onPress={() => goToPage('anonymous_telemetry')}
                borderBottom={UTILITY_LINKS.length > 0}
              />
              {UTILITY_LINKS.map((link, index) => {
                return (
                  <SupportItem
                    key={index}
                    title={t(link.title)}
                    link={link.link}
                    icon={<link.icon size={18} color={palette.icon} />}
                    onPress={link.onPress}
                    borderBottom={index !== UTILITY_LINKS.length - 1}
                  />
                );
              })}
            </View>
          </View>

          <View className="w-full flex flex-col" style={{ gap: 12 }}>
            <View className="flex flex-row items-end justify-between">
              <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">
                {t('settings.legal.title')}
              </Text>
            </View>
            <View
              className="flex flex-col"
              style={{
                backgroundColor: palette.surface,
                padding: 14,
                gap: 12,
                borderRadius: 8,
              }}>
              {LEGAL_LINKS.map((link, index) => {
                return (
                  <SupportItem
                    key={index}
                    title={t(link.title)}
                    link={link.link}
                    icon={<link.icon size={18} color={palette.icon} />}
                    onPress={link.onPress}
                    borderBottom={index !== LEGAL_LINKS.length - 1}
                  />
                );
              })}
            </View>
          </View>
        </View>

        <View className="w-full flex flex-col" style={{ gap: 12 }}>
          <TouchableOpacity
            onPress={resetAnythingLLM}
            style={{ backgroundColor: palette.dangerSurface }}
            className="flex flex-row items-center justify-center rounded-lg p-4 mb-4">
            <Text style={{ color: palette.danger }} className="text-lg font-medium">
              {t('settings.reset.title')}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
      {changelogEntry && (
        <ChangelogModal
          visible={changelogVisible}
          content={changelogEntry.content}
          onClose={() => setChangelogVisible(false)}
        />
      )}
    </SafeView>
  );
}

function SupportItem({
  title,
  link,
  icon,
  borderBottom = true,
  onPress = null,
  value,
}: {
  title: string;
  link?: string;
  icon: React.ReactNode;
  borderBottom?: boolean;
  onPress?: (() => void) | null;
  /** Current setting shown right-aligned, e.g. the active language */
  value?: string;
}) {
  const palette = usePalette();
  const isLight = useIsLightMode();
  return (
    <TouchableOpacity
      className="flex flex-row items-center gap-2"
      style={{
        borderBottomWidth: borderBottom ? 1 : 0,
        borderBottomColor: isLight ? '#D3D4D4' : '#27282A',
        paddingBottom: borderBottom ? 12 : 0,
      }}
      onPress={onPress ? onPress : () => Linking.openURL(link ?? '')}>
      {icon}
      {/*
        Every row stays one line tall. The title keeps its width (capped so a long translation still
        leaves room) and the value gets what is left, truncated - a long value such as a speech
        recognizer's name must never push the title onto more lines.
      */}
      <Text
        numberOfLines={1}
        className="text-white light:text-[#0E0F0F] text-lg"
        style={value ? { flexShrink: 0, maxWidth: '70%' } : { flex: 1 }}>
        {title}
      </Text>
      {value && (
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={{ color: palette.textSecondary, flex: 1, minWidth: 0, textAlign: 'right' }}
          className="text-lg">
          {value}
        </Text>
      )}
    </TouchableOpacity>
  );
}