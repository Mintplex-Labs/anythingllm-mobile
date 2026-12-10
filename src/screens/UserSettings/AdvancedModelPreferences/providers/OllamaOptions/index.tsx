import { View, Text, KeyboardAvoidingView, Platform, TextInput, TouchableOpacity, ScrollView, useWindowDimensions } from 'react-native';
import { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import useKeyboardHeight from '@/hooks/useKeyboardHeight';
import { useSheetFrame } from '@/hooks/useWideLayout';
import { BottomSheetModal, BottomSheetBackdrop, BottomSheetView } from '@gorhom/bottom-sheet';
import { X, MagnifyingGlass, CaretDown, Warning } from 'phosphor-react-native';
import getLLM from '@/utils/AiProviders';
import OllamaProvider, { OllamaModel } from '@/utils/AiProviders/OllamaProvider';
import debounce from 'lodash/debounce';
import { Trans, useTranslation } from 'react-i18next';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';

export default function OllamaOptions({
  provider,
  baseUrl,
  model,
  onBaseUrlChange,
  onModelChange,
}: {
  provider: 'ollama';
  baseUrl: string;
  model: string;
  onBaseUrlChange?: (provider: string, settings: { baseUrl?: string }) => Promise<void>;
  onModelChange?: (provider: string, settings: { model?: string; baseUrl?: string }) => Promise<void>;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const { height: windowHeight } = useWindowDimensions();
  const sheetFrame = useSheetFrame();
  const [currentBaseUrl, setCurrentBaseUrl] = useState(baseUrl || '');
  const [currentModelId, setCurrentModelId] = useState(model || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [noToolCalls, setNoToolCalls] = useState(false);
  const [availableModels, setAvailableModels] = useState<OllamaModel[]>([]);
  const bottomSheetRef = useRef<BottomSheetModal>(null);
  // Refs so the debounced fetch (created once) always sees the latest selection and handler.
  const currentModelIdRef = useRef(currentModelId);
  const onModelChangeRef = useRef(onModelChange);
  currentModelIdRef.current = currentModelId;
  onModelChangeRef.current = onModelChange;

  const filteredModels = useMemo(() => {
    return availableModels.filter(model => model.id.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [searchQuery, availableModels]);

  const renderBackdrop = useCallback(
    (props: any) => (
      <BottomSheetBackdrop
        {...props}
        disappearsOnIndex={-1}
        appearsOnIndex={0}
        opacity={0.7}
      />
    ),
    [],
  );

  const debouncedFetchModels = useRef(
    debounce(async (url: string) => {
      if (url) {
        try {
          const models = await (getLLM('ollama', { baseUrl: url }) as OllamaProvider).availableModels();
          setAvailableModels(models.map((model: OllamaModel) => model));
          // Keep the user's existing selection; only default to the first model when nothing is selected yet.
          // The default must be persisted too, otherwise the picker shows a model that was never saved.
          const firstModelId = models[0]?.id;
          if (!currentModelIdRef.current && firstModelId) {
            setCurrentModelId(firstModelId);
            await onModelChangeRef.current?.(provider, { model: firstModelId, baseUrl: url });
          }
        } catch (error) {
          console.log(`Error fetching models: (${url})`, error);
          setAvailableModels([]);
        }
      } else {
        setAvailableModels([]);
      }
    }, 500)
  ).current;

  const debouncedSaveBaseUrl = useRef(
    debounce(async (url: string) => {
      await onBaseUrlChange?.(provider, { baseUrl: url });
    }, 500)
  ).current;

  useEffect(() => {
    debouncedFetchModels(currentBaseUrl);
  }, [currentBaseUrl, debouncedFetchModels]);

  useEffect(() => {
    return () => {
      debouncedFetchModels.cancel();
      debouncedSaveBaseUrl.cancel();
    };
  }, [debouncedFetchModels, debouncedSaveBaseUrl]);

  useEffect(() => {
    async function checkModelCapability() {
      try {
        if (!currentBaseUrl || !currentModelId) return;
        let provider = new OllamaProvider({ provider: 'ollama', config: { baseURL: currentBaseUrl, model: currentModelId } });
        const details = await provider.getModelDetails({ baseUrl: currentBaseUrl, modelTag: currentModelId });
        if (!details) return;
        const supportsToolCalls = details?.capabilities?.includes('tools') || false
        setNoToolCalls(supportsToolCalls === false)
      } catch { return; }
    }
    checkModelCapability()
  }, [currentModelId, currentBaseUrl])

  return (
    <View className="flex flex-col">
      <KeyboardAvoidingView style={{ gap: 8 }} behavior={Platform.OS === "ios" ? "padding" : "height"} className="flex-1 flex flex-col">

        <View className="w-full flex flex-col" style={{ gap: 12 }}>
          <View className="flex flex-row items-center justify-between">
            <Text style={{ color: palette.textSecondary }} className="text-lg uppercase">{t('settings.provider_options.base_url')}</Text>
          </View>
          <TextInput
            key="baseUrl"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            multiline={false}
            numberOfLines={1}
            style={{
              maxHeight: windowHeight - keyboardHeight - insets.top - insets.bottom - 200,
              backgroundColor: isLight ? '#E2E7EE' : '#000',
              textAlignVertical: 'center',
              padding: 16
            }}
            className="rounded-lg text-white light:text-[#0E0F0F] placeholder:text-white/50 light:placeholder:text-[#9CA3AF] text-left"
            value={currentBaseUrl}
            onChangeText={(value) => {
              const cleanedValue = value.toLowerCase().trim();
              setCurrentBaseUrl(cleanedValue);
              debouncedSaveBaseUrl(cleanedValue);
            }}
            placeholder={t('settings.provider_options.base_url_placeholder', { example: 'http://192.168.86.238:1234' })}
          />
        </View>

        <View className="w-full flex flex-col" style={{ gap: 12 }}>
          {noToolCalls === true && (
            <View className="flex flex-row items-start w-full justify-start">
              <View className="rounded-lg flex flex-row items-center w-full" style={[{
                paddingHorizontal: 14,
                paddingVertical: 10,
                gap: 4,
                borderWidth: 1,
                borderColor: palette.danger,
                maxWidth: '100%',
                backgroundColor: palette.dangerSurface
              }]}>
                <Warning size={18} color={palette.danger} />
                <Text style={{ color: palette.danger }} className="text-xs">
                  <Trans
                    i18nKey="settings.provider_options.no_tool_calls"
                    components={{ bold: <Text style={{ fontWeight: 800, textDecorationLine: 'underline' }} /> }}
                  />
                </Text>
              </View>
            </View>
          )}

          <View className="flex flex-row items-center justify-between">
            <Text style={{ color: palette.textSecondary }} className="text-lg uppercase">{t('settings.provider_options.model_selection')}</Text>
          </View>
          <TouchableOpacity
            onPress={() => bottomSheetRef.current?.present()}
            style={{
              backgroundColor: isLight ? '#E2E7EE' : '#000',
              padding: 16,
              borderRadius: 8,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: currentModelId ? palette.text : palette.textSecondary, fontSize: 16 }}>
                {currentModelId ? currentModelId : t('settings.provider_options.select_model')}
              </Text>
            </View>
            <CaretDown size={20} color={palette.iconSecondary} />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      <BottomSheetModal
        ref={bottomSheetRef}
        index={0}
        snapPoints={['60%', '95%']}
        enableDynamicSizing={false}
        style={sheetFrame}
        backdropComponent={renderBackdrop}
        backgroundStyle={{ backgroundColor: palette.surface }}
        handleIndicatorStyle={{
          backgroundColor: palette.textSecondary,
          width: 45,
          margin: 10,
        }}>
        <BottomSheetView className="flex-1 bg-[#1B1B1E] light:bg-[#EDF2FA]">
          <Text className="text-white light:text-[#0E0F0F] text-lg font-semibold py-4 text-center">
            {t('settings.provider_options.choose_model')}
          </Text>
          <View className="flex flex-row items-center mx-4 bg-[#27282A] light:bg-[#E2E7EE] rounded-lg px-4 mb-4">
            <MagnifyingGlass size={20} weight="bold" color={palette.icon} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              // Open fully so the results are not hidden behind the keyboard
              onFocus={() => bottomSheetRef.current?.snapToIndex(1)}
              placeholder={t('settings.provider_options.search_models')}
              autoCapitalize="none"
              autoCorrect={false}
              placeholderTextColor={palette.placeholder}
              className="flex-1 h-[38px] ml-2 text-white light:text-[#0E0F0F]"
              scrollEnabled={false}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <X size={20} color={palette.icon} />
              </TouchableOpacity>
            )}
          </View>

          <ScrollView className="flex-1 px-4" keyboardShouldPersistTaps="handled">
            {filteredModels.map((model) => (
              <TouchableOpacity
                key={model.id}
                onPress={() => {
                  setCurrentModelId(model.id);
                  onModelChange?.(provider, { model: model.id });
                  bottomSheetRef.current?.dismiss();
                }}
                style={{
                  backgroundColor: currentModelId === model.id ? palette.accentSurface : 'transparent',
                  padding: 16,
                  borderRadius: 8,
                  marginBottom: 8,
                  borderWidth: 1,
                  borderColor: currentModelId === model.id ? palette.accent : isLight ? '#D3D4D4' : '#27282A'
                }}>
                <Text style={{
                  color: palette.text,
                  fontSize: 16,
                  fontWeight: '600'
                }}>
                  {model.id}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </BottomSheetView>
      </BottomSheetModal>
    </View>
  );
}
