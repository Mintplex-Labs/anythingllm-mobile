import {
  Image,
  Text,
  TouchableOpacity,
  View,
  TextInput,
} from 'react-native';
import { useState, useRef, useCallback, useMemo } from 'react';
import { ISelection } from '@/screens/Onboarding/ModelSelection';
import { X, MagnifyingGlass, CaretDown, Circle, CheckCircle } from 'phosphor-react-native';
import { AVAILABLE_LLM_PROVIDERS, groupProvidersForPicker } from '@/utils/llmproviders';
import {
  BottomSheetModal,
  BottomSheetBackdrop,
  BottomSheetScrollView,
} from '@gorhom/bottom-sheet';
import { useTranslation } from 'react-i18next';
import ExperimentalBadge from '@/components/LLMSelection/ExperimentalBadge';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import { useSheetFrame } from '@/hooks/useWideLayout';

export default function ProviderSelection({
  selection,
  onChange,
  excludeProviders = [],
  cachedProviders = [],
}: {
  selection: ISelection;
  onChange: (provider: string) => void;
  /** Provider values to hide from the picker (eg: 'native' during external-provider onboarding) */
  excludeProviders?: string[];
  /** Provider values that have a saved config in the cache */
  cachedProviders?: string[];
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const sheetFrame = useSheetFrame();
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef(null);
  const bottomSheetRef = useRef<BottomSheetModal>(null);

  // Providers matching the search, grouped into "Local Providers" / "Cloud Providers" sections.
  const providerSections = useMemo(
    () =>
      groupProvidersForPicker(
        AVAILABLE_LLM_PROVIDERS.filter(
          provider =>
            !excludeProviders.includes(provider.value) &&
            (provider.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
              t(provider.description)
                .toLowerCase()
                .includes(searchQuery.toLowerCase())),
        ),
      ),
    [searchQuery, excludeProviders, t],
  );
  const hasResults = providerSections.length > 0;
  const selectedProviderObject =
    AVAILABLE_LLM_PROVIDERS.find(p => p.value === selection.provider) ??
    AVAILABLE_LLM_PROVIDERS[0];


  const updateProviderChoice = (value: string) => {
    onChange(value);
    bottomSheetRef.current?.dismiss();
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

  return (
    <View>
      <View className="relative">
        <TouchableOpacity
          style={{ height: 68, width: '100%' }}
          className="flex-row items-center justify-between px-4 py-[14px] rounded-lg bg-white/10 light:bg-black/10"
          onPress={() => bottomSheetRef.current?.present()}>
          <View className="flex-row items-center flex-1" style={{ gap: 8 }}>
            <Image
              source={selectedProviderObject.logo}
              style={{ width: 38, height: 38 }}
              className="rounded-lg mr-1"
            />
            <Text className="text-white light:text-[#0E0F0F] text-lg flex-shrink" numberOfLines={1}>
              {selectedProviderObject.name}
            </Text>
            {selectedProviderObject.experimental && <ExperimentalBadge />}
          </View>
          <CaretDown size={18} color={palette.icon} weight="bold" />
        </TouchableOpacity>

        <BottomSheetModal
          ref={bottomSheetRef}
          index={0}
          snapPoints={['60%', '95%']}
          enableDynamicSizing={false}
          style={sheetFrame}
          backdropComponent={renderBackdrop}
          backgroundStyle={{ backgroundColor: palette.surface }}
          handleIndicatorStyle={{
            backgroundColor: palette.iconSecondary,
            width: 45,
            margin: 10,
          }}>
          {/* BottomSheetScrollView (not a plain ScrollView) so the list scrolls instead of dragging the sheet */}
          <BottomSheetScrollView
            className="flex-1 bg-[#1B1B1E] light:bg-[#EDF2FA]"
            contentContainerStyle={{ paddingBottom: 100 }}
            keyboardShouldPersistTaps="handled">
            <Text className="text-white light:text-[#0E0F0F] text-lg font-semibold py-4 text-center">
              {t('llm_selection.choose_provider')}
            </Text>
            <View className="flex flex-row items-center mx-4 bg-[#27282A] light:bg-[#E2E7EE] rounded-lg px-4">
              <MagnifyingGlass size={20} weight="bold" color={palette.icon} />
              <TextInput
                ref={searchInputRef}
                value={searchQuery}
                onChangeText={setSearchQuery}
                // Open fully so the results are not hidden behind the keyboard
                onFocus={() => bottomSheetRef.current?.snapToIndex(1)}
                placeholder={t('common.search')}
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
            <View className="px-4 py-2" style={{ gap: 10 }}>
              {!hasResults && (
                <Text className="text-white light:text-[#0E0F0F] text-center pt-4">
                  {t('llm_selection.no_providers_found', { query: searchQuery })}
                </Text>
              )}
              {providerSections.map(section => (
                <View key={section.title} style={{ gap: 10 }}>
                  <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs uppercase font-semibold px-2 pt-2">
                    {t(section.title)}
                  </Text>
                  {section.providers.map(provider => (
                    <TouchableOpacity
                      key={provider.value}
                      className="flex flex-row items-center justify-between w-full p-2 rounded-lg"
                      onPress={() => updateProviderChoice(provider.value)}>
                      <View className="flex flex-row items-center flex-1">
                        <Image
                          source={provider.logo}
                          style={{ width: 40, height: 40 }}
                          className="rounded-lg"
                          resizeMode="contain"
                        />
                        <View className="ml-4 flex-1">
                          <View className="flex flex-row items-center" style={{ gap: 6 }}>
                            <Text className="text-white light:text-[#0E0F0F] text-lg">
                              {provider.name}
                            </Text>
                            {provider.experimental && <ExperimentalBadge />}
                            {cachedProviders.includes(provider.value) && (
                              <CheckCircle size={16} color={isLight ? '#039855' : '#22C55E'} />
                            )}
                          </View>
                          {provider.description && (
                            <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-sm">
                              {t(provider.description)}
                            </Text>
                          )}
                        </View>
                      </View>
                      <View className="flex flex-row items-center justify-center">
                        {selection.provider === provider.value ? (
                          <View className="relative">
                            <Circle size={24} color={palette.icon} />
                            <Circle
                              size={16}
                              color={isLight ? '#0284C7' : '#36bffa'}
                              weight="fill"
                              style={{
                                position: 'absolute',
                                top: (24 - 16) / 2,
                                left: (24 - 16) / 2,
                              }}
                            />
                          </View>
                        ) : (
                          <Circle size={24} color={isLight ? '#6F6F71' : '#888'} />
                        )}
                      </View>
                    </TouchableOpacity>
                  ))}
                </View>
              ))}
            </View>
          </BottomSheetScrollView>
        </BottomSheetModal>
      </View>
    </View>
  );
}
