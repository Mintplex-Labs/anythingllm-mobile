import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Keyboard,
  Linking,
  FlatList,
} from 'react-native';
import { BottomSheetFlatList } from '@gorhom/bottom-sheet';
import Clipboard from '@react-native-clipboard/clipboard';
import {
  ArrowLeft,
  ArrowSquareOut,
  ClipboardText,
  DownloadSimple,
  Lock,
  MagnifyingGlass,
  Warning,
  X,
} from 'phosphor-react-native';
import {
  fetchGGUFRepo,
  HfGGUFError,
  HfGGUFQuant,
  HfGGUFRepo,
  HfGGUFSearchResult,
  hfRepoWebUrl,
  looksLikeHfRepoId,
  searchGGUFRepos,
} from '@/utils/api/hfGguf';
import { buildImportedModel, ImportedModel, importedModelId } from '@/utils/models/imported';
import { formatBytes, formatNumber } from '@/utils/formatters';
import { findIconByModelName } from '@/components/MonoProviderIcon';
import { MemoryFitBadge } from '@/components/ModelCard/FitBadges';
import { MemoryFit, memoryFitForSize } from '@/utils/models/memoryFit';
import { getDeviceMemory } from '@/utils/models/deviceMemory';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';

/**
 * Lets the user paste a Hugging Face repo id / url (or search the hub) and pick
 * one of the repo's GGUF quants to download and run on-device.
 *
 * Rendering is done with `FlatList` so it can live inside the model picker bottom sheet.
 */

type Props = {
  /** Prefill the input, eg. with the text the user typed in the model search box. */
  initialQuery?: string;
  /**
   * GGUF file to call out in the quant list, eg. the one a Hugging Face "Use this model" deep link asked
   * for. Matched by filename (case-insensitive). The row is highlighted and scrolled into view; the user
   * still taps it to confirm the download.
   */
  highlightFilename?: string;
  /** Called when the user picks a quant. Should kick off the download and return whether it started. */
  onDownload: (model: ImportedModel) => Promise<boolean> | boolean;
  /** Ids (`org/repo/file.gguf`) that are already installed or already in the list. */
  installedModelIds?: string[];
  /** Download currently in progress (url) so we can disable other rows */
  activeDownloadUrl?: string | null;
  downloadProgress?: number;
  onBack: () => void;
  onInputFocus?: () => void;
  /** Use a regular FlatList instead of BottomSheetFlatList (for rendering outside a BottomSheet). */
  useStandardFlatList?: boolean;
};

type Status =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'repo'; data: HfGGUFRepo }
  | { kind: 'search'; query: string; results: HfGGUFSearchResult[] };

export default function HuggingFaceImport({
  initialQuery = '',
  highlightFilename,
  onDownload,
  installedModelIds = [],
  activeDownloadUrl,
  downloadProgress = 0,
  onBack,
  onInputFocus,
  useStandardFlatList = false,
}: Props) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const requestId = useRef(0);
  const listRef = useRef<FlatList<any> | null>(null);
  // Same verdict the catalog and onboarding cards show (see `utils/models/memoryFit`).
  const memory = useMemo(getDeviceMemory, []);
  const installed = useMemo(() => new Set(installedModelIds), [installedModelIds]);

  const lookup = useCallback(async (input: string) => {
    const value = input.trim();
    if (!value) return;
    Keyboard.dismiss();
    const id = ++requestId.current;
    setStatus({ kind: 'loading' });

    try {
      if (looksLikeHfRepoId(value)) {
        const data = await fetchGGUFRepo(value);
        if (requestId.current !== id) return;
        setStatus({ kind: 'repo', data });
      } else {
        const results = await searchGGUFRepos(value);
        if (requestId.current !== id) return;
        setStatus({ kind: 'search', query: value, results });
      }
    } catch (error: any) {
      if (requestId.current !== id) return;
      const message = error instanceof HfGGUFError ? error.message : i18n.t('hf_import.generic_error');
      setStatus({ kind: 'error', message });
    }
  }, []);

  // Auto-run when opened with a query already typed in the model search box.
  useEffect(() => {
    if (initialQuery.trim()) lookup(initialQuery);
  }, []);

  // Which quant a deep link asked for (if any) and where it sits in the list, so we can scroll to it.
  const highlightIndex = useMemo(() => {
    if (!highlightFilename || status.kind !== 'repo') return -1;
    // Accept the full path, the filename with or without ".gguf", or just the quant label ("Q4_K_M").
    const wanted = highlightFilename.trim().toLowerCase().replace(/\.gguf$/, '');
    const { quants } = status.data;
    const exact = quants.findIndex(quant =>
      quant.path.toLowerCase() === wanted ||
      quant.filename.toLowerCase().replace(/\.gguf$/, '') === wanted,
    );
    if (exact >= 0) return exact;
    return quants.findIndex(quant => quant.quant?.toLowerCase() === wanted);
  }, [highlightFilename, status]);
  const highlightedPath = highlightIndex >= 0 && status.kind === 'repo' ? status.data.quants[highlightIndex].path : null;
  const highlightMissing = !!highlightFilename && status.kind === 'repo' && highlightIndex < 0;

  useEffect(() => {
    if (highlightIndex < 0) return;
    // Let the header and rows lay out first; scrollToIndex needs the list to have measured them.
    const timer = setTimeout(() => {
      try {
        listRef.current?.scrollToIndex({ index: highlightIndex, viewPosition: 0.3, animated: true });
      } catch { /* list not measured yet - the highlight alone still shows the file */ }
    }, 350);
    return () => clearTimeout(timer);
  }, [highlightIndex]);

  const pasteFromClipboard = async () => {
    const text = (await Clipboard.getString())?.trim();
    if (!text) return;
    setQuery(text);
    lookup(text);
  };

  const openRepo = (repoId: string) => {
    setQuery(repoId);
    lookup(repoId);
  };

  const header = (
    <View className="w-full" style={{ gap: 12 }}>
      <View className="flex flex-row items-center" style={{ gap: 8 }}>
        <TouchableOpacity onPress={onBack} hitSlop={10} className="p-1">
          <ArrowLeft size={22} color={palette.icon} weight="bold" />
        </TouchableOpacity>
        <View className="flex-1">
          <Text className="text-white light:text-[#0E0F0F] text-base font-semibold">{t('hf_import.title')}</Text>
          <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs">
            {t('hf_import.description')}
          </Text>
        </View>
      </View>

      <View className="flex flex-row items-center bg-[#27282A] light:bg-[#E2E7EE] rounded-lg px-3">
        <MagnifyingGlass size={18} weight="bold" color={palette.icon} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => lookup(query)}
          onFocus={onInputFocus}
          placeholder="unsloth/Qwen3.5-2B-GGUF"
          placeholderTextColor={palette.placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          className="flex-1 h-[40px] ml-2 text-white light:text-[#0E0F0F]"
        />
        {query.length > 0 ? (
          <TouchableOpacity onPress={() => { setQuery(''); setStatus({ kind: 'idle' }); }} hitSlop={8}>
            <X size={18} color={palette.icon} />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity onPress={pasteFromClipboard} hitSlop={8}>
            <ClipboardText size={18} color={palette.icon} />
          </TouchableOpacity>
        )}
      </View>

      <TouchableOpacity
        onPress={() => lookup(query)}
        disabled={!query.trim() || status.kind === 'loading'}
        className={`rounded-lg py-2.5 items-center ${!query.trim() ? 'bg-white/10 light:bg-black/10' : 'bg-white light:bg-[#0E0F0F]'}`}>
        <Text className={`text-sm font-medium ${!query.trim() ? 'text-[#9F9FA0] light:text-[#6F6F71]' : 'text-black light:text-white'}`}>
          {looksLikeHfRepoId(query) ? t('hf_import.show_files') : t('hf_import.search_hf')}
        </Text>
      </TouchableOpacity>

      {status.kind === 'loading' && <ActivityIndicator color={palette.text} style={{ marginTop: 16 }} />}

      {status.kind === 'error' && (
        <View className="flex flex-row items-start bg-red-500/15 rounded-lg p-3" style={{ gap: 8 }}>
          <Warning size={18} color={isLight ? '#D92D20' : '#fca5a5'} weight="bold" />
          <Text className="text-red-200 light:text-[#D92D20] text-sm flex-1">{status.message}</Text>
        </View>
      )}

      {status.kind === 'repo' && (
        <>
          <RepoHeader repo={status.data.repo} />
          {status.data.quants.length > 0 && (
            <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs font-medium mt-1">
              {t('hf_import.files_available', { count: status.data.quants.length })}
            </Text>
          )}
          {highlightedPath && (
            <Text className="text-[#6ce9a6] light:text-[#039855] text-xs">
              {t('hf_import.highlighted_file')}
            </Text>
          )}
          {highlightMissing && (
            <View className="flex flex-row items-start bg-yellow-500/15 rounded-lg p-3" style={{ gap: 8 }}>
              <Warning size={18} color={palette.warning} weight="bold" />
              <Text className="text-yellow-200 light:text-[#B54708] text-xs flex-1">
                {t('hf_import.highlight_missing', { filename: highlightFilename })}
              </Text>
            </View>
          )}
        </>
      )}

      {status.kind === 'search' && (
        <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs">
          {status.results.length
            ? t('hf_import.search_results', { query: status.query })
            : t('hf_import.no_search_results', { query: status.query })}
        </Text>
      )}

      {status.kind === 'idle' && (
        <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs leading-5">
          {t('hf_import.tip')}
        </Text>
      )}
    </View>
  );

  const items: Array<{ key: string; kind: 'quant'; quant: HfGGUFQuant } | { key: string; kind: 'result'; result: HfGGUFSearchResult }> =
    status.kind === 'repo'
      ? status.data.quants.map(quant => ({ key: quant.path, kind: 'quant' as const, quant }))
      : status.kind === 'search'
        ? status.results.map(result => ({ key: result.id, kind: 'result' as const, result }))
        : [];

  const ListComponent = useStandardFlatList ? FlatList : BottomSheetFlatList;

  return (
    <ListComponent
      ref={listRef as any}
      data={items}
      keyExtractor={item => item.key}
      className="w-full"
      keyboardShouldPersistTaps="handled"
      onScrollToIndexFailed={() => { /* row is off-screen and unmeasured; the highlight still marks it */ }}
      ListHeaderComponent={header}
      contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 100, gap: 10 }}
      renderItem={({ item }) => {
        if (item.kind === 'result') return <SearchResultRow result={item.result} onPress={() => openRepo(item.result.id)} />;
        if (status.kind !== 'repo') return null;

        const { repo } = status.data;
        const modelId = importedModelId(repo.id, item.quant.filename);
        const fit = memoryFitForSize(item.quant.size, memory);
        return (
          <QuantRow
            quant={item.quant}
            isHighlighted={item.quant.path === highlightedPath}
            isInstalled={installed.has(modelId)}
            isDownloading={activeDownloadUrl === item.quant.downloadUrl}
            downloadProgress={downloadProgress}
            disabled={!!activeDownloadUrl && activeDownloadUrl !== item.quant.downloadUrl}
            memoryFit={fit}
            gated={repo.gated}
            onPress={() => onDownload(buildImportedModel(repo, item.quant))}
          />
        );
      }}
    />
  );
}

function RepoHeader({ repo }: { repo: HfGGUFRepo['repo'] }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const MonoIcon = findIconByModelName(repo.id);
  const facts = [
    repo.architecture,
    repo.params ? t('hf_import.params', { value: formatNumber(repo.params, 1, true, false) }) : null,
    repo.contextLength ? t('hf_import.context', { value: Math.round(repo.contextLength / 1024) }) : null,
    t('hf_import.downloads', { value: formatNumber(repo.downloads, 1, true, false) }),
  ].filter(Boolean);

  return (
    <TouchableOpacity
      onPress={() => Linking.openURL(hfRepoWebUrl(repo.id))}
      activeOpacity={0.7}
      className="bg-[#2A2A2E] light:bg-[#E2E7EE] rounded-xl p-4"
      style={{ gap: 6 }}>
      <View className="flex flex-row items-center" style={{ gap: 10 }}>
        {MonoIcon && (
          <View className="w-[34px] h-[34px] rounded-lg justify-center items-center bg-white">
            <MonoIcon width={22} height={22} color="#000" style={{}} />
          </View>
        )}
        <View className="flex-1">
          <Text className="text-white light:text-[#0E0F0F] text-base font-medium" numberOfLines={1}>{repo.title}</Text>
          <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs" numberOfLines={1}>{repo.id}</Text>
        </View>
        <ArrowSquareOut size={18} color={palette.iconSecondary} />
      </View>
      {facts.length > 0 && <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs">{facts.join(' · ')}</Text>}
      {repo.gated && (
        <View className="flex flex-row items-center" style={{ gap: 6 }}>
          <Lock size={14} color={palette.warning} weight="bold" />
          <Text className="text-yellow-200 light:text-[#B54708] text-xs flex-1">
            {t('hf_import.gated')}
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

function SearchResultRow({ result, onPress }: { result: HfGGUFSearchResult; onPress: () => void }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const MonoIcon = findIconByModelName(result.id);
  return (
    <TouchableOpacity onPress={onPress} className="w-full p-4 rounded-xl bg-[#2A2A2E] light:bg-[#E2E7EE] flex-row items-center" style={{ gap: 10 }}>
      <View className="w-[38px] h-[38px] rounded-lg justify-center items-center bg-white">
        {MonoIcon
          ? <MonoIcon width={24} height={24} color="#000" style={{}} />
          : <Text className="text-black text-base font-semibold">{result.title.charAt(0)}</Text>}
      </View>
      <View className="flex-1">
        <Text className="text-white light:text-[#0E0F0F] text-base font-medium" numberOfLines={1}>{result.title}</Text>
        <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs" numberOfLines={1}>
          {result.id} · {t('hf_import.downloads', { value: formatNumber(result.downloads, 1, true, false) })}
        </Text>
      </View>
      {result.gated && <Lock size={16} color={palette.warning} weight="bold" />}
    </TouchableOpacity>
  );
}

function QuantRow({
  quant,
  isHighlighted = false,
  isInstalled,
  isDownloading,
  downloadProgress,
  disabled,
  memoryFit,
  gated,
  onPress,
}: {
  quant: HfGGUFQuant;
  /** The file a deep link asked for - drawn with an accent border and a "Requested" pill. */
  isHighlighted?: boolean;
  isInstalled: boolean;
  isDownloading: boolean;
  downloadProgress: number;
  disabled: boolean;
  memoryFit: MemoryFit | null;
  gated: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || gated}
      style={{
        opacity: disabled || gated ? 0.5 : 1,
        borderWidth: 1,
        borderColor: isHighlighted ? palette.success : isLight ? '#D3D4D4' : '#2A2A2E',
        backgroundColor: isHighlighted ? 'rgba(108, 233, 166, 0.08)' : undefined,
      }}
      className="w-full p-3 rounded-xl flex-row items-center justify-between">
      <View className="flex-1" style={{ gap: 2 }}>
        <View className="flex flex-row items-center" style={{ gap: 8 }}>
          <Text className="text-white light:text-[#0E0F0F] text-base font-medium">{quant.quant ?? 'GGUF'}</Text>
          {isHighlighted && !isInstalled && (
            <View className="rounded-full px-2 py-0.5 bg-[#6ce9a6]/20">
              <Text className="text-[#6ce9a6] light:text-[#039855] text-[10px] font-medium">{t('hf_import.requested')}</Text>
            </View>
          )}
          {isInstalled && (
            <View className="rounded-full px-2 py-0.5 bg-[#6ce9a6]/20">
              <Text className="text-[#6ce9a6] light:text-[#039855] text-[10px] font-medium">{t('common.installed')}</Text>
            </View>
          )}
          {!isInstalled && <MemoryFitBadge fit={memoryFit} />}
        </View>
        <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs" numberOfLines={1}>{quant.path}</Text>
        <Text className="text-[#9F9FA0] light:text-[#6F6F71] text-xs">{formatBytes(quant.size)}</Text>
      </View>
      {isDownloading ? (
        <View className="flex-row items-center gap-2 ml-4">
          <View className="w-[80px] h-[4px] bg-[#323235] light:bg-[#D3D9E2] rounded-full overflow-hidden">
            <View className="h-full bg-[#6ce9a6] rounded-full" style={{ width: `${downloadProgress}%` }} />
          </View>
          <Text className="text-xs text-white light:text-[#0E0F0F] min-w-[32px]">{downloadProgress}%</Text>
        </View>
      ) : (
        <View className="w-[24px] h-[24px] justify-center items-center ml-4">
          <DownloadSimple size={24} color={palette.icon} weight="bold" />
        </View>
      )}
    </TouchableOpacity>
  );
}
