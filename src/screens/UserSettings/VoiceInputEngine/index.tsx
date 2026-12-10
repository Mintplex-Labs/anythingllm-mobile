import { useEffect, useState } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, CheckCircle } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import SafeView, { usePageColumn } from '@/components/SafeView';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import { showToast } from '@/utils/Notification';
import {
  getSavedSpeechRecognizer,
  listSpeechRecognizers,
  recognizerName,
  setSpeechRecognizer,
  type SpeechRecognizerInfo,
  type SpeechRecognizers,
} from '@/utils/speechRecognizer';
import { IWorkspacePageKey } from '../index';

interface VoiceInputEngineProps {
  goToPage: (page: IWorkspacePageKey) => void;
}

/** List row for "use Google's, else the system default" - not a recognizer of its own. */
const AUTOMATIC_ROW = 'automatic';
type Row = SpeechRecognizerInfo | typeof AUTOMATIC_ROW;

/**
 * Settings > Voice input engine (Android): the installed speech recognizer that transcribes
 * dictation. "Automatic" (the default) uses Google's whenever it is installed; picking one pins
 * dictation to it. Saved immediately, used from the next time the mic is tapped.
 */
export default function VoiceInputEngine({ goToPage }: VoiceInputEngineProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const selectedAccent = isLight ? '#0284C7' : '#36bffa';
  const insets = useSafeAreaInsets();
  const column = usePageColumn();
  // undefined while loading, null when automatic
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  const [available, setAvailable] = useState<SpeechRecognizers | null>(null);
  const goBack = () => {
    goToPage('main');
    return true;
  };
  useHighjackBackButtonPress(goBack);

  useEffect(() => {
    getSavedSpeechRecognizer().then(setSaved);
    listSpeechRecognizers().then(setAvailable);
  }, []);

  async function choose(row: Row) {
    const component = row === AUTOMATIC_ROW ? null : row.component;
    if (component !== saved) {
      await setSpeechRecognizer(component);
      showToast(
        t('voice_input_engine.changed', {
          engine: row === AUTOMATIC_ROW ? t('voice_input_engine.automatic') : recognizerName(row),
        }),
      );
    }
    goBack();
  }

  if (saved === undefined || available === null) return null;
  const rows: Row[] = [AUTOMATIC_ROW, ...available.recognizers];
  const automaticName =
    recognizerName(available.recognizers.find(r => r.component === available.automatic)) ??
    t('voice_input_engine.system_default');

  return (
    <SafeView
      scrollable={false}
      safeAreaClassNames="pt-[21px]"
      containerClassNames="flex flex-col flex-1"
      safeAreaStyle={{ backgroundColor: palette.bgElevated }}>
      {/* Header */}
      <View
        style={[{ paddingTop: insets.top, paddingBottom: 20 }, column]}
        className="w-full flex flex-row items-center justify-center relative">
        <TouchableOpacity onPress={goBack} style={{ top: insets.top + 2 }} className="absolute left-0 flex flex-row items-center gap-2">
          <ArrowLeft size={24} color={palette.icon} weight="bold" />
        </TouchableOpacity>
        <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('voice_input_engine.title')}</Text>
      </View>

      <View style={column}>
        <Text className="text-sm mx-2 mb-4" style={{ color: palette.textSecondary }}>
          {t('voice_input_engine.description')}
        </Text>
      </View>

      <FlatList
        data={rows}
        keyExtractor={row => (row === AUTOMATIC_ROW ? AUTOMATIC_ROW : row.component)}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20 }, column]}
        ListFooterComponent={
          available.recognizers.length === 0 ? (
            <Text className="text-center pt-4" style={{ color: palette.textSecondary }}>
              {t('voice_input_engine.none_installed')}
            </Text>
          ) : null
        }
        renderItem={({ item }) => {
          const isAutomatic = item === AUTOMATIC_ROW;
          // A picked engine that was uninstalled falls back to automatic, so show it that way.
          const savedInstalled = available.recognizers.some(r => r.component === saved);
          const selected = isAutomatic ? !savedInstalled : item.component === saved;
          const title = isAutomatic ? t('voice_input_engine.automatic') : recognizerName(item);
          const subtitle = isAutomatic
            ? automaticName
            : item.serviceLabel && item.serviceLabel !== item.appLabel
              ? item.serviceLabel
              : item.packageName;
          return (
            <View style={{ paddingBottom: 8 }}>
              <TouchableOpacity
                onPress={() => choose(item)}
                className="flex flex-row items-center justify-between rounded-lg px-4 py-3"
                style={{
                  backgroundColor: selected ? palette.surfaceRaised : palette.surface,
                  borderWidth: 1,
                  borderColor: selected ? selectedAccent : 'transparent',
                }}>
                <View className="flex-1">
                  <Text className="text-white light:text-[#0E0F0F] text-lg" numberOfLines={1}>
                    {title}
                  </Text>
                  <Text className="text-sm" style={{ color: palette.textSecondary }} numberOfLines={1}>
                    {subtitle}
                  </Text>
                </View>
                {selected && <CheckCircle size={22} color={selectedAccent} weight="fill" />}
              </TouchableOpacity>
            </View>
          );
        }}
      />
    </SafeView>
  );
}
