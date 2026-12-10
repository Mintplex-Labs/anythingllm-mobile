import { View, Text, KeyboardAvoidingView, Platform, TextInput, TouchableOpacity, ActivityIndicator, useWindowDimensions } from 'react-native';
import { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import useKeyboardHeight from '@/hooks/useKeyboardHeight';
import { useSheetFrame } from '@/hooks/useWideLayout';
import { BottomSheetModal, BottomSheetBackdrop, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { X, MagnifyingGlass, CaretDown } from 'phosphor-react-native';
import getLLM from '@/utils/AiProviders';
import { IAvailableModel } from '@/utils/AiProviders/baseOpenAILikeProvider';
import { baseUrlCandidates, findProviderDefinition, type ProviderConfig } from '@/utils/llmproviders';
import { BEDROCK_REGIONS } from '@/utils/AiProviders/BedrockProvider';
import debounce from 'lodash/debounce';
import { useTranslation } from 'react-i18next';
import ChatGPTSignIn from '@/components/ChatGPTSignIn';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';

type ProviderSettings = ProviderConfig;

const inputStyle = (maxHeight: number, isLight: boolean) => ({
  maxHeight,
  backgroundColor: isLight ? '#E2E7EE' : '#000',
  textAlignVertical: 'center' as const,
  padding: 16,
});

/**
 * Connection form shared by every external provider that speaks an OpenAI-shaped API
 * (OpenAI, Anthropic, Gemini, OpenRouter, Bedrock, DeepSeek, ... and self-hosted servers).
 * Which inputs are shown (API key, base URL, AWS region) comes from the provider's
 * `fields` in `AVAILABLE_LLM_PROVIDERS` (OAuth providers get their sign-in button instead of a key);
 * the model is discovered from the provider's
 * model listing and falls back to a manual text input when listing fails.
 */
export default function GenericOpenAiOptions({
  provider,
  apiKey,
  baseUrl,
  region,
  model,
  account,
  onApiKeyChange,
  onBaseUrlChange,
  onRegionChange,
  onModelChange,
  onAccountChange,
}: {
  provider: string;
  apiKey: string;
  baseUrl: string;
  region?: string;
  model: string;
  /** Signed-in account for OAuth providers (`fields.oauth`). */
  account?: string;
  onApiKeyChange: (provider: string, settings: ProviderSettings) => Promise<void>;
  onBaseUrlChange: (provider: string, settings: ProviderSettings) => Promise<void>;
  onRegionChange?: (provider: string, settings: ProviderSettings) => Promise<void>;
  onModelChange: (provider: string, settings: ProviderSettings) => Promise<void>;
  onAccountChange?: (provider: string, settings: ProviderSettings) => Promise<void>;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const definition = findProviderDefinition(provider);
  const showApiKey = definition ? definition.fields.apiKey !== false : true;
  const requiresApiKey = definition?.fields.apiKey === 'required';
  const requiresBaseUrl = definition ? definition.fields.baseUrl : provider !== 'openai';
  const showRegion = !!definition?.fields.region;
  const isOAuth = !!definition?.fields.oauth;

  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const { height: windowHeight } = useWindowDimensions();
  const sheetFrame = useSheetFrame();
  const [currentApiKey, setCurrentApiKey] = useState(apiKey || '');
  const [currentBaseUrl, setCurrentBaseUrl] = useState(baseUrl || '');
  const [currentRegion, setCurrentRegion] = useState(region || definition?.defaultConfig.region || '');
  const [currentModel, setCurrentModel] = useState(model || '');
  const [currentAccount, setCurrentAccount] = useState(account || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [regionQuery, setRegionQuery] = useState('');
  const [availableModels, setAvailableModels] = useState<IAvailableModel[]>([]);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [hasAttemptedFetch, setHasAttemptedFetch] = useState(false);
  const bottomSheetRef = useRef<BottomSheetModal>(null);
  const regionSheetRef = useRef<BottomSheetModal>(null);
  const fetchRequestId = useRef(0);
  // Refs so the debounced fetch (created once) always sees the latest selection and handler.
  const currentModelRef = useRef(currentModel);
  const onModelChangeRef = useRef(onModelChange);
  currentModelRef.current = currentModel;
  onModelChangeRef.current = onModelChange;

  const maxInputHeight = windowHeight - keyboardHeight - insets.top - insets.bottom - 200;

  const filteredModels = useMemo(() => {
    return availableModels.filter(m => m.id.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [searchQuery, availableModels]);

  const filteredRegions = useMemo(() => {
    const q = regionQuery.trim().toLowerCase();
    return BEDROCK_REGIONS.filter(r => !q || r.code.includes(q) || r.name.toLowerCase().includes(q));
  }, [regionQuery]);

  const handleModelSelect = async (modelId: string) => {
    setCurrentModel(modelId);
    bottomSheetRef.current?.dismiss();
    await onModelChange?.(provider, { model: modelId });
  };

  const handleRegionSelect = async (code: string) => {
    const next = code.trim();
    if (!next) return;
    setCurrentRegion(next);
    setRegionQuery('');
    regionSheetRef.current?.dismiss();
    await onRegionChange?.(provider, { region: next });
  };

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

  /**
   * Attempt to discover the models available at the endpoint.
   * Any failure (network, auth, non-OpenAI shaped response) resolves to an
   * empty list, which makes the UI fall back to a plain text model input.
   */
  const debouncedFetchModels = useRef(
    debounce(async ({ baseUrl, apiKey, region, account }: { baseUrl: string, apiKey: string, region: string, account: string }) => {
      const requestId = ++fetchRequestId.current;
      const missingBaseUrl = requiresBaseUrl && !baseUrl;
      const missingApiKey = requiresApiKey && !apiKey;
      const missingRegion = showRegion && !region;
      const missingAccount = isOAuth && !account;
      if (missingBaseUrl || missingApiKey || missingRegion || missingAccount) {
        setAvailableModels([]);
        setHasAttemptedFetch(false);
        setIsFetchingModels(false);
        return;
      }

      setIsFetchingModels(true);
      let models: IAvailableModel[] = [];
      let resolvedBaseUrl = baseUrl;
      for (const candidateUrl of baseUrlCandidates(baseUrl, requiresBaseUrl)) {
        try {
          const llm = getLLM(provider, { baseUrl: candidateUrl, apiKey, region }) as { availableModels: () => Promise<IAvailableModel[]> };
          const result = await llm.availableModels();
          models = Array.isArray(result) ? result.filter((m) => !!m?.id) : [];
        } catch (error) {
          console.log(`Error fetching models: (${candidateUrl})`, error);
          models = [];
        }
        if (requestId !== fetchRequestId.current) return; // stale - user kept typing
        if (models.length > 0) {
          resolvedBaseUrl = candidateUrl;
          break;
        }
      }

      setAvailableModels(models);
      setHasAttemptedFetch(true);
      setIsFetchingModels(false);

      // The endpoint only answered once we appended /v1 - persist the corrected
      // base URL so chat requests hit the same working path.
      if (models.length > 0 && resolvedBaseUrl !== baseUrl) {
        setCurrentBaseUrl(resolvedBaseUrl);
        await onBaseUrlChange?.(provider, { baseUrl: resolvedBaseUrl });
      }

      // Nothing selected yet - default to the first discovered model and persist it so the
      // picker never shows a model that was not actually saved.
      const firstModelId = models[0]?.id;
      if (!currentModelRef.current && firstModelId) {
        setCurrentModel(firstModelId);
        await onModelChangeRef.current?.(provider, { model: firstModelId, baseUrl: resolvedBaseUrl, apiKey, ...(showRegion ? { region } : {}) });
      }
    }, 500)
  ).current;

  useEffect(() => {
    debouncedFetchModels({ baseUrl: currentBaseUrl, apiKey: currentApiKey, region: currentRegion, account: currentAccount });
  }, [currentBaseUrl, currentApiKey, currentRegion, currentAccount, debouncedFetchModels]);

  useEffect(() => {
    return () => {
      debouncedFetchModels.cancel();
    };
  }, [debouncedFetchModels]);

  const hasDiscoveredModels = availableModels.length > 0;
  const showFallbackHint = hasAttemptedFetch && !isFetchingModels && !hasDiscoveredModels;
  const selectedRegion = BEDROCK_REGIONS.find(r => r.code === currentRegion);

  return (
    <View className="flex flex-col">
      <KeyboardAvoidingView style={{ gap: 8 }} behavior={Platform.OS === "ios" ? "padding" : "height"} className="flex-1 flex flex-col">

        {requiresBaseUrl && (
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
              style={inputStyle(maxInputHeight, isLight)}
              className="rounded-lg text-white light:text-[#0E0F0F] placeholder:text-white/50 light:placeholder:text-[#9CA3AF] text-left"
              value={currentBaseUrl}
              onChangeText={(value) => setCurrentBaseUrl(value.toLowerCase().trim())}
              onBlur={() => onBaseUrlChange?.(provider, { baseUrl: currentBaseUrl })}
              placeholder={t('settings.provider_options.base_url_placeholder', { example: definition?.baseUrlPlaceholder ?? 'https://api.openai.com/v1/' })}
            />
          </View>
        )}

        {showApiKey && (
          <View className="w-full flex flex-col" style={{ gap: 12 }}>
            <View className="flex flex-row items-center justify-between">
              <Text style={{ color: palette.textSecondary }} className="text-lg uppercase">
                {requiresApiKey ? t('settings.provider_options.api_key') : t('settings.provider_options.api_key_optional')}
              </Text>
            </View>
            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              multiline={false}
              numberOfLines={1}
              style={inputStyle(maxInputHeight, isLight)}
              className="rounded-lg text-white light:text-[#0E0F0F] placeholder:text-white/50 light:placeholder:text-[#9CA3AF] text-left"
              value={currentApiKey}
              onChangeText={value => setCurrentApiKey(value)}
              onBlur={() => onApiKeyChange?.(provider, { apiKey: currentApiKey })}
              placeholder={t('settings.provider_options.api_key_placeholder')}
            />
          </View>
        )}

        {isOAuth && (
          <ChatGPTSignIn
            onSignedIn={async (email) => {
              setCurrentAccount(email);
              await onAccountChange?.(provider, { account: email });
            }}
            onSignedOut={async () => {
              setCurrentAccount('');
              setCurrentModel('');
              await onAccountChange?.(provider, { account: '', model: '' });
            }}
          />
        )}

        {showRegion && (
          <View className="w-full flex flex-col" style={{ gap: 12 }}>
            <View className="flex flex-row items-center justify-between">
              <Text style={{ color: palette.textSecondary }} className="text-lg uppercase">{t('settings.provider_options.aws_region')}</Text>
            </View>
            <TouchableOpacity
              onPress={() => regionSheetRef.current?.present()}
              style={{
                backgroundColor: isLight ? '#E2E7EE' : '#000',
                padding: 16,
                borderRadius: 8,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: currentRegion ? palette.text : palette.textSecondary, fontSize: 16 }}>
                  {currentRegion
                    ? `${currentRegion}${selectedRegion ? ` - ${selectedRegion.name}` : ''}`
                    : t('settings.provider_options.select_region')}
                </Text>
              </View>
              <CaretDown size={20} color={palette.iconSecondary} />
            </TouchableOpacity>
          </View>
        )}

        {/* OAuth providers list their models once signed in - nothing to pick or type before that. */}
        {(!isOAuth || !!currentAccount) && <View className="w-full flex flex-col" style={{ gap: 12 }}>
          <View className="flex flex-row items-center justify-between">
            <Text style={{ color: palette.textSecondary }} className="text-lg uppercase">{t('settings.provider_options.model_selection')}</Text>
            {isFetchingModels && (
              <View className="flex flex-row items-center" style={{ gap: 6 }}>
                <ActivityIndicator size="small" color={palette.textSecondary} />
                <Text style={{ color: palette.textSecondary }} className="text-sm">{t('settings.provider_options.fetching_models')}</Text>
              </View>
            )}
          </View>

          {hasDiscoveredModels ? (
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
                <Text style={{ color: currentModel ? palette.text : palette.textSecondary, fontSize: 16 }}>
                  {currentModel ? currentModel : t('settings.provider_options.select_model')}
                </Text>
              </View>
              <CaretDown size={20} color={palette.iconSecondary} />
            </TouchableOpacity>
          ) : (
            <TextInput
              key="model"
              keyboardType="default"
              autoCapitalize="none"
              autoCorrect={false}
              multiline={false}
              numberOfLines={1}
              style={inputStyle(maxInputHeight, isLight)}
              className="rounded-lg text-white light:text-[#0E0F0F] placeholder:text-white/50 light:placeholder:text-[#9CA3AF] text-left"
              value={currentModel}
              onChangeText={value => setCurrentModel(value)}
              onBlur={() => onModelChange?.(provider, { model: currentModel })}
              placeholder={t('settings.provider_options.model_placeholder', { example: definition?.modelPlaceholder ?? 'gpt-4o' })}
            />
          )}

          {showFallbackHint && (
            <Text style={{ color: palette.textSecondary }} className="text-sm">
              {t('settings.provider_options.models_load_failed')}
            </Text>
          )}
        </View>}
      </KeyboardAvoidingView>

      {/* Model picker */}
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
        <BottomSheetScrollView className="flex-1 bg-[#1B1B1E] light:bg-[#EDF2FA]" keyboardShouldPersistTaps="handled">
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

          <View className="flex-1 px-4" style={{ marginBottom: insets.bottom }}>
            {filteredModels.map((m: IAvailableModel) => (
              <TouchableOpacity
                key={m.id}
                onPress={() => handleModelSelect(m.id)}
                style={{
                  backgroundColor: currentModel === m.id ? palette.accentSurface : 'transparent',
                  padding: 16,
                  borderRadius: 8,
                  marginBottom: 8,
                  borderWidth: 1,
                  borderColor: currentModel === m.id ? palette.accent : isLight ? '#D3D4D4' : '#27282A'
                }}>
                <Text style={{
                  color: palette.text,
                  fontSize: 16,
                  fontWeight: '600'
                }}>
                  {m.id}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </BottomSheetScrollView>
      </BottomSheetModal>

      {/* AWS region picker (Bedrock only) */}
      {showRegion && (
        <BottomSheetModal
          ref={regionSheetRef}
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
          <BottomSheetScrollView className="flex-1 bg-[#1B1B1E] light:bg-[#EDF2FA]">
            <Text className="text-white light:text-[#0E0F0F] text-lg font-semibold py-4 text-center">
              {t('settings.provider_options.choose_region')}
            </Text>
            <View className="flex flex-row items-center mx-4 bg-[#27282A] light:bg-[#E2E7EE] rounded-lg px-4 mb-4">
              <MagnifyingGlass size={20} weight="bold" color={palette.icon} />
              <TextInput
                value={regionQuery}
                onChangeText={setRegionQuery}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={t('settings.provider_options.search_region')}
                placeholderTextColor={palette.placeholder}
                className="flex-1 h-[38px] ml-2 text-white light:text-[#0E0F0F]"
                scrollEnabled={false}
              />
              {regionQuery.length > 0 && (
                <TouchableOpacity onPress={() => setRegionQuery('')}>
                  <X size={20} color={palette.icon} />
                </TouchableOpacity>
              )}
            </View>

            <View className="flex-1 px-4" style={{ marginBottom: insets.bottom }}>
              {/* Regions we do not list (new launches, ISO partitions) can still be typed in. */}
              {regionQuery.trim().length > 0 && !BEDROCK_REGIONS.some(r => r.code === regionQuery.trim().toLowerCase()) && (
                <TouchableOpacity
                  onPress={() => handleRegionSelect(regionQuery.toLowerCase())}
                  style={{ padding: 16, borderRadius: 8, marginBottom: 8, borderWidth: 1, borderColor: palette.accent }}>
                  <Text style={{ color: palette.text, fontSize: 16, fontWeight: '600' }}>
                    {t('settings.provider_options.use_region', { region: regionQuery.trim().toLowerCase() })}
                  </Text>
                </TouchableOpacity>
              )}
              {filteredRegions.map((r) => (
                <TouchableOpacity
                  key={r.code}
                  onPress={() => handleRegionSelect(r.code)}
                  style={{
                    backgroundColor: currentRegion === r.code ? palette.accentSurface : 'transparent',
                    padding: 16,
                    borderRadius: 8,
                    marginBottom: 8,
                    borderWidth: 1,
                    borderColor: currentRegion === r.code ? palette.accent : isLight ? '#D3D4D4' : '#27282A'
                  }}>
                  <Text style={{ color: palette.text, fontSize: 16, fontWeight: '600' }}>{r.code}</Text>
                  <Text style={{ color: palette.textSecondary, fontSize: 13 }}>{r.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </BottomSheetScrollView>
        </BottomSheetModal>
      )}
    </View>
  );
}
