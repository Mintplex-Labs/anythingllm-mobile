import React from 'react';
import { View, TouchableOpacity, Text, Image } from 'react-native';
import { DownloadSimple, Cube, Question, Trash } from 'phosphor-react-native';
import MODEL_CARDS from '@/utils/models/defaults';
import { findMonoProviderIcon } from '@/components/MonoProviderIcon';
import { DownloadRing } from '@/components/DownloadSurface';
import { MemoryFitBadge, RecommendedBadge } from '@/components/ModelCard/FitBadges';
import type { MemoryFit } from '@/utils/models/memoryFit';
import { useTranslation } from 'react-i18next';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';

interface ModelCardProps {
  model: any;
  isSelected: boolean;
  isDownloaded: boolean;
  modelDownloadUrl: string | null;
  downloadProgress: number;
  onSelect: () => void;
  onUninstall: () => void;
  /** Tapping a card that is downloading cancels it (the handler confirms first). */
  onCancelDownload?: () => void;
  /** Device-memory verdict for this model's weights, see `useModelFit`. null/undefined shows no badge. */
  memoryFit?: MemoryFit | null;
  /** Marks the row as the best pick for this phone. */
  isRecommended?: boolean;
}

export default function ModelCard({
  model,
  isSelected,
  isDownloaded,
  modelDownloadUrl,
  downloadProgress,
  onSelect,
  onUninstall,
  onCancelDownload,
  memoryFit = null,
  isRecommended = false,
}: ModelCardProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const getModelIcon = () => {
    // Only the preset alias rows (Lightweight/Balanced/Powerful) use their phosphor icon.
    // The catalog entry for the same model keeps its provider mark, so match on the
    // preset id rather than the shared modelId.
    const defaultCard = model.isPreset
      ? MODEL_CARDS.find(card => card.id === model.id)
      : undefined;
    if (defaultCard?.Icon) {
      const Icon = defaultCard.Icon;
      return (
        <View className="w-[38px] h-[38px] rounded-lg justify-center items-center bg-white">
          <Icon size={32} color="#000" />
        </View>
      );
    }

    // Bundled mono brand mark, resolved from the model name/id or its provider.
    // No network fetch needed so new models get a logo as soon as they are added.
    const MonoIcon = findMonoProviderIcon({
      provider: model.provider,
      modelName: model.modelId || model.id || model.name,
    });
    if (MonoIcon) {
      return (
        <View className="w-[38px] h-[38px] rounded-lg justify-center items-center bg-white">
          <MonoIcon width={26} height={26} color="#000" style={{}} />
        </View>
      );
    }

    // Legacy remote avatar for anything we could not match to a bundled icon.
    if (model.imageUrl) {
      return (
        <Image
          source={{ uri: model.imageUrl }}
          style={{ width: '100%', height: '100%', borderRadius: 10 }}
          resizeMode="cover"
        />
      );
    }

    const Icon = model.isUnknown ? Question : Cube;
    return (
      <View className="w-[38px] h-[38px] rounded-lg justify-center items-center bg-white">
        <Icon size={32} color="#000" />
      </View>
    );
  };

  const isDownloading = modelDownloadUrl === model.downloadUrl;

  return (
    <TouchableOpacity
      disabled={!!modelDownloadUrl && modelDownloadUrl !== model.downloadUrl}
      onPress={isDownloading && onCancelDownload ? onCancelDownload : onSelect}
      style={{
        // Only the selected row is outlined. The recommended row has its badge.
        // The width stays the same so selecting a row does not resize it.
        borderWidth: 2,
        borderColor: isSelected ? palette.accent : 'transparent',
        backgroundColor: isSelected ? palette.accentSurface : isLight ? '#E2E7EE' : '#2A2A2E',
      }}
      className="w-full p-4 rounded-xl flex-row items-center justify-between">
      <View className="flex-1">
        <View className="flex-row items-center gap-2">
          <View className="w-[38px] h-[38px] rounded justify-center items-center">
            {getModelIcon()}
          </View>
          <View className="flex-1">
            <View className="flex-row items-center gap-2" style={{ flexWrap: 'wrap', rowGap: 4 }}>
              <Text className="text-white light:text-[#0E0F0F] text-base font-medium" numberOfLines={1} style={{ flexShrink: 1 }}>
                {model.name}
              </Text>
              {model.isUnknown && (
                <View className="rounded-full px-2 py-0.5 bg-yellow-500/30">
                  <Text className="text-yellow-200 light:text-[#B54708] text-[10px] font-medium">{t('common.unknown')}</Text>
                </View>
              )}
              {/* Recommended already implies a good fit, so only one of the two pills shows. */}
              {isRecommended ? <RecommendedBadge /> : <MemoryFitBadge fit={memoryFit} />}
            </View>
            {model.description && (
              <Text className="text-sm text-[#9F9FA0] light:text-[#6F6F71]" numberOfLines={3}>
                {model.description}
              </Text>
            )}
          </View>
          {isDownloading ? (
            <View className="flex-row items-center ml-4">
              <DownloadRing progress={downloadProgress} />
            </View>
          ) : isDownloaded ? (
            // An icon, not a label: a text button squeezes the description onto more lines than in other rows.
            <TouchableOpacity
              onPress={onUninstall}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={t('common.uninstall')}
              className="w-[24px] h-[24px] justify-center items-center ml-4">
              <Trash size={24} color={palette.danger} />
            </TouchableOpacity>
          ) : (
            <View className="w-[24px] h-[24px] justify-center items-center ml-4">
              <DownloadSimple size={24} color={palette.icon} weight="bold" />
            </View>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
}
