import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, NativeEventEmitter, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { DrawerNavigationProp } from '@react-navigation/drawer';
import { BottomSheetBackdrop, BottomSheetBackdropProps, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { BottomSheetModal } from '@/components/BottomSheetModal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Brain, CheckCircle, DotsThreeVertical, Export, FileCode, FileMd, FilePdf, FileText, FolderOpen, ShareNetwork } from 'phosphor-react-native';
import useKeyboardHeight from '@/hooks/useKeyboardHeight';
import useWideLayout, { useSheetFrame } from '@/hooks/useWideLayout';
import MemoriesPage from './MemoriesPage';
import { MenuRow, SheetHeader, useSheetColors } from '@/components/SheetMenu';
import { useBottomSheet, BOTTOM_SHEET_NAMES } from '@/contexts/BottomSheetContext';
import useLlmPreference from '@/hooks/useLLMPreference';
import usePalette from '@/hooks/usePalette';
import { type WorkspaceType } from '@/database/models/Workspace';
import WorkspaceThread, { type WorkspaceThreadType } from '@/database/models/WorkspaceThread';
import NewThreadIcon from '@/assets/new-thread.svg';
import uiStore from '@/store/UIStore';
import { PATHS } from '@/utils/paths';
import { showToast } from '@/utils/Notification';
import Telemetry from '@/utils/Telemetry';
import { useTranslation } from 'react-i18next';
import {
  EXPORT_FORMATS,
  openLocationLabel,
  buildThreadExportContext,
  openThreadExportLocation,
  resolveThreadModelName,
  saveThreadExport,
  shareThreadExport,
  type ExportFormat,
  type SavedThreadExport,
} from '@/utils/chat/export';

type MenuPage = 'menu' | 'memories' | 'export' | 'saved';

const EXPORT_ICONS: Record<ExportFormat, typeof FileText> = {
  txt: FileText,
  md: FileMd,
  json: FileCode,
  pdf: FilePdf,
};

/** The 3-dot trigger at the right end of the top bar, after the context window ring when it is shown */
export function ThreadMenuIcon() {
  const { t } = useTranslation();
  const { presentSheet } = useBottomSheet();
  const palette = usePalette();
  return (
    <TouchableOpacity
      onPress={() => presentSheet(BOTTOM_SHEET_NAMES.THREAD_MENU)}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
      accessibilityLabel={t('top_bar.thread_menu.options')}>
      <DotsThreeVertical size={30} color={palette.icon} weight="bold" />
    </TouchableOpacity>
  );
}

/**
 * Bottom sheet with per-thread actions. Four "pages" live inside the one sheet:
 * the option list, the memory manager, the export format picker, and a confirmation
 * once the file is saved to the device with an optional share step. The user can go
 * back from any sub-page or pull the sheet down at any time.
 */
export default function ThreadMenuSheet({ workspace, thread }: { workspace: WorkspaceType; thread: WorkspaceThreadType }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // Dynamic-sized sheets do not grow for the keyboard on their own: pad the content by its height so
  // the sheet extends and the memory input stays above it (see PromptInput for the same trick).
  const keyboardHeight = useKeyboardHeight();
  const { windowHeight } = useWideLayout();
  const sheetFrame = useSheetFrame();
  const sheetRef = useRef<BottomSheetModal>(null);
  const { registerSheet, dismissSheet, dismissAllSheets } = useBottomSheet();
  const { llmPreferences } = useLlmPreference();
  const [page, setPage] = useState<MenuPage>('menu');
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [saved, setSaved] = useState<SavedThreadExport | null>(null);
  const [sharing, setSharing] = useState(false);
  const { sheetBackground, mutedText } = useSheetColors();
  const navigation = useNavigation<DrawerNavigationProp<any>>();

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.7} />,
    [],
  );

  useEffect(() => {
    registerSheet(BOTTOM_SHEET_NAMES.THREAD_MENU, sheetRef);
  }, [registerSheet]);

  const handleDismiss = () => {
    setPage('menu');
    setExporting(null);
    setSaved(null);
    setSharing(false);
    dismissSheet(BOTTOM_SHEET_NAMES.THREAD_MENU);
  };

  const handleNewThread = () => {
    // Close the sheet first so it is not left open over the new thread.
    dismissAllSheets();
    const eventEmitter = new NativeEventEmitter();
    WorkspaceThread.create({ workspaceSlug: workspace.slug }).then(newThread => {
      eventEmitter.emit('workspaceUpdate', {
        type: 'add-thread',
        details: {
          workspaceSlug: workspace.slug,
          thread: newThread,
        },
      });
      uiStore.emitter.emit(uiStore.globalEvents.REDIRECT, {
        path: PATHS.workspace_chat,
        params: { wsSlug: workspace.slug, threadSlug: newThread.slug },
      });
      navigation.reset({
        index: 0,
        // @ts-ignore
        routes: [
          {
            name: PATHS.workspace_chat,
            params: { wsSlug: workspace.slug, threadSlug: newThread.slug },
          },
        ],
      });
    });
  };

  const handleExport = async (format: ExportFormat) => {
    if (exporting) return;
    setExporting(format);
    try {
      const modelName = await resolveThreadModelName(workspace, llmPreferences);
      const ctx = await buildThreadExportContext({ workspace, thread, modelName });
      const result = await saveThreadExport(format, ctx);
      Telemetry.logEvent(Telemetry.CUSTOM_EVENTS.ACTIONS.THREAD_EXPORTED, {
        format,
        isRemote: !!(workspace.isRemote || thread.isRemote),
        messageCount: ctx.chats.length,
      });
      setSaved(result);
      setPage('saved');
    } catch (error: any) {
      console.error('[ThreadMenu] export failed', error);
      showToast(t('top_bar.thread_menu.export_failed', { error: error?.message ?? t('top_bar.thread_menu.unknown_error') }), 'long');
    } finally {
      setExporting(null);
    }
  };

  const handleShare = async () => {
    if (!saved || sharing) return;
    setSharing(true);
    try {
      await shareThreadExport(saved);
      dismissAllSheets();
    } catch (error: any) {
      console.error('[ThreadMenu] share failed', error);
      showToast(t('top_bar.thread_menu.share_failed', { error: error?.message ?? t('top_bar.thread_menu.unknown_error') }), 'long');
    } finally {
      setSharing(false);
    }
  };

  const handleOpenLocation = async () => {
    if (!saved) return;
    try {
      await openThreadExportLocation(saved);
      dismissAllSheets();
    } catch (error: any) {
      console.error('[ThreadMenu] open location failed', error);
      showToast(t('top_bar.thread_menu.open_location_failed', { location: saved.locationLabel }), 'long');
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
      onDismiss={handleDismiss}>
      <BottomSheetScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16) + 8 + keyboardHeight }}>
        {page === 'menu' && (
          <MenuPageContent onNewThread={handleNewThread} onMemories={() => setPage('memories')} onExport={() => setPage('export')} />
        )}
        {page === 'memories' && <MemoriesPage workspace={workspace} onBack={() => setPage('menu')} />}
        {page === 'export' && (
          <ExportPageContent exporting={exporting} onBack={() => setPage('menu')} onSelect={handleExport} />
        )}
        {page === 'saved' && saved && (
          <SavedPageContent saved={saved} sharing={sharing} onShare={handleShare} onOpenLocation={handleOpenLocation} onDone={dismissAllSheets} />
        )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

function MenuPageContent({ onNewThread, onMemories, onExport }: { onNewThread: () => void; onMemories: () => void; onExport: () => void }) {
  const { t } = useTranslation();
  const palette = usePalette();
  return (
    <View style={{ paddingTop: 8 }}>
      {/* An action rather than a sub-page, so no caret */}
      <MenuRow
        icon={<NewThreadIcon width={24} height={24} fill={palette.icon} />}
        title={t('top_bar.thread_menu.new_thread')}
        onPress={onNewThread}
        trailing={null}
      />
      <MenuRow
        icon={<Brain size={22} color={palette.icon} />}
        title={t('top_bar.thread_menu.memories')}
        description={t('top_bar.thread_menu.memories_description')}
        onPress={onMemories}
      />
      <MenuRow icon={<Export size={22} color={palette.icon} />} title={t('top_bar.thread_menu.export_thread')} onPress={onExport} />
    </View>
  );
}

function ExportPageContent({
  exporting,
  onBack,
  onSelect,
}: {
  exporting: ExportFormat | null;
  onBack: () => void;
  onSelect: (format: ExportFormat) => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  return (
    <View>
      <SheetHeader title={t('top_bar.thread_menu.export_thread')} onBack={onBack} />
      {Object.values(EXPORT_FORMATS).map(definition => {
        const Icon = EXPORT_ICONS[definition.format];
        return (
          <MenuRow
            key={definition.format}
            icon={<Icon size={22} color={palette.icon} />}
            title={`${definition.label} (.${definition.extension})`}
            description={definition.description}
            disabled={!!exporting && exporting !== definition.format}
            onPress={() => onSelect(definition.format)}
            trailing={exporting === definition.format ? <ActivityIndicator color={palette.icon} /> : undefined}
          />
        );
      })}
    </View>
  );
}

function SavedPageContent({
  saved,
  sharing,
  onShare,
  onOpenLocation,
  onDone,
}: {
  saved: SavedThreadExport;
  sharing: boolean;
  onShare: () => void;
  onOpenLocation: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const { rowIconBackground, mutedText, success } = useSheetColors();
  return (
    <View>
      <View style={{ gap: 10, marginBottom: 22 }} className="flex flex-col items-center">
        <CheckCircle size={48} color={success} weight="fill" />
        <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('top_bar.thread_menu.saved_to_device')}</Text>
        <Text numberOfLines={1} ellipsizeMode="middle" className="text-white light:text-[#0E0F0F] text-base" style={{ maxWidth: '90%' }}>
          {saved.filename}
        </Text>
        <Text style={{ color: mutedText, textAlign: 'center' }} className="text-sm">
          {saved.locationLabel}
        </Text>
      </View>

      <View style={{ gap: 10 }} className="flex flex-col">
        <TouchableOpacity
          onPress={onShare}
          disabled={sharing}
          style={{ gap: 8, paddingVertical: 14, backgroundColor: palette.inverse, opacity: sharing ? 0.6 : 1 }}
          className="flex flex-row items-center justify-center rounded-xl">
          {sharing ? <ActivityIndicator color={palette.onInverse} /> : <ShareNetwork size={20} color={palette.onInverse} />}
          <Text className="text-black light:text-white text-base font-semibold">{t('common.share')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onOpenLocation}
          style={{ gap: 8, paddingVertical: 14, backgroundColor: rowIconBackground }}
          className="flex flex-row items-center justify-center rounded-xl">
          <FolderOpen size={20} color={palette.icon} />
          <Text className="text-white light:text-[#0E0F0F] text-base font-semibold">{openLocationLabel()}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onDone} style={{ paddingVertical: 8 }} className="flex flex-row items-center justify-center">
          <Text style={{ color: mutedText }} className="text-base">{t('common.done')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
