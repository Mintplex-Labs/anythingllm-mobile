import { useEffect, useMemo, useState } from 'react';
import { FlatList, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, CheckCircle, MagnifyingGlass, X } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import SafeView, { usePageColumn } from '@/components/SafeView';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import { showToast } from '@/utils/Notification';
import {
  SPEECH_LANGUAGES,
  deviceSpeechLanguage,
  findSpeechLanguage,
  getSavedSpeechLanguage,
  setSpeechLanguage,
  type SpeechLanguage,
} from '@/utils/speechLanguage';
import { IWorkspacePageKey } from '../index';

interface VoiceInputLanguageProps {
  goToPage: (page: IWorkspacePageKey) => void;
}

// Fixed row height so the list can open scrolled to the current language (getItemLayout).
const ROW_HEIGHT = 64;

/** List row for "follow the device" - not a language of its own. */
const DEVICE_ROW = 'device';
type Row = SpeechLanguage | typeof DEVICE_ROW;

function matchesQuery(lang: SpeechLanguage, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [lang.nativeName, lang.englishName, lang.code].some(value =>
    value.toLowerCase().includes(q),
  );
}

/**
 * Settings > Voice input language: the language the speech recognizer listens for, independent of
 * the app language. "Device language" (the default) follows the phone's locale; picking a language
 * pins dictation to it. Saved immediately, used from the next time the mic is tapped.
 */
export default function VoiceInputLanguage({ goToPage }: VoiceInputLanguageProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const selectedAccent = isLight ? '#0284C7' : '#36bffa';
  const insets = useSafeAreaInsets();
  const column = usePageColumn();
  const [query, setQuery] = useState('');
  // undefined while loading, null when following the device
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  const deviceLanguage = useMemo(() => deviceSpeechLanguage(), []);
  const goBack = () => {
    goToPage('main');
    return true;
  };
  useHighjackBackButtonPress(goBack);

  useEffect(() => {
    getSavedSpeechLanguage().then(setSaved);
  }, []);

  const rows = useMemo<Row[]>(() => {
    const languages = SPEECH_LANGUAGES.filter(lang => matchesQuery(lang, query));
    return query.trim() ? languages : [DEVICE_ROW, ...languages];
  }, [query]);

  async function choose(row: Row) {
    const code = row === DEVICE_ROW ? null : row.code;
    if (code !== saved) {
      await setSpeechLanguage(code);
      showToast(
        t('voice_input_language.changed', {
          language: row === DEVICE_ROW ? t('voice_input_language.device_default') : row.nativeName,
        }),
      );
    }
    goBack();
  }

  if (saved === undefined) return null;
  const activeIndex = rows.findIndex(row =>
    row === DEVICE_ROW ? saved === null : row.code === saved,
  );
  const deviceLanguageName = findSpeechLanguage(deviceLanguage)?.nativeName ?? deviceLanguage;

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
        <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('voice_input_language.title')}</Text>
      </View>

      <View style={column}>
        <Text className="text-sm mx-2 mb-4" style={{ color: palette.textSecondary }}>
          {t('voice_input_language.description')}
        </Text>

        <View className="flex flex-row items-center mx-2 mb-4 bg-[#27282A] light:bg-[#E2E7EE] rounded-lg px-4">
          <MagnifyingGlass size={20} weight="bold" color={palette.icon} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t('language.search_placeholder')}
            placeholderTextColor={palette.placeholder}
            className="flex-1 h-[44px] ml-2 text-white light:text-[#0E0F0F]"
            autoCorrect={false}
            autoCapitalize="none"
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery('')}>
              <X size={20} color={palette.icon} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <FlatList
        data={rows}
        keyExtractor={row => (row === DEVICE_ROW ? DEVICE_ROW : row.code)}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20 }, column]}
        getItemLayout={(_, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index })}
        // Only on mount - searching resets to the top of the filtered list.
        initialScrollIndex={!query && activeIndex > 2 ? activeIndex - 2 : undefined}
        ListEmptyComponent={
          <Text className="text-center pt-4" style={{ color: palette.textSecondary }}>
            {t('language.no_results', { query })}
          </Text>
        }
        renderItem={({ item }) => {
          const isDevice = item === DEVICE_ROW;
          const selected = isDevice ? saved === null : item.code === saved;
          const title = isDevice ? t('voice_input_language.device_default') : item.nativeName;
          const subtitle = isDevice ? deviceLanguageName : item.englishName !== item.nativeName ? item.englishName : null;
          return (
            <View style={{ height: ROW_HEIGHT, paddingBottom: 8 }}>
              <TouchableOpacity
                onPress={() => choose(item)}
                className="flex-1 flex flex-row items-center justify-between rounded-lg px-4"
                style={{
                  backgroundColor: selected ? palette.surfaceRaised : palette.surface,
                  borderWidth: 1,
                  borderColor: selected ? selectedAccent : 'transparent',
                }}>
                <View className="flex-1">
                  <Text className="text-white light:text-[#0E0F0F] text-lg" numberOfLines={1}>
                    {title}
                  </Text>
                  {subtitle && (
                    <Text className="text-sm" style={{ color: palette.textSecondary }} numberOfLines={1}>
                      {subtitle}
                    </Text>
                  )}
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
