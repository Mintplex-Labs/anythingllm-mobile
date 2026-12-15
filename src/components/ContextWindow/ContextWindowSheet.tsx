import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BottomSheetBackdrop, BottomSheetBackdropProps, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { BottomSheetModal } from '@/components/BottomSheetModal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { SheetHeader, useSheetColors } from '@/components/SheetMenu';
import { useBottomSheet, BOTTOM_SHEET_NAMES } from '@/contexts/BottomSheetContext';
import useWideLayout, { useSheetFrame } from '@/hooks/useWideLayout';
import useActiveChatTurns from '@/hooks/useActiveChatTurns';
import useActiveCompaction from '@/hooks/useActiveCompaction';
import { CHAT_HANDLER_EVENTS } from '@/hooks/useChatHandler';
import { type ContextUsageState } from '@/hooks/useContextUsage';
import { type WorkspaceType } from '@/database/models/Workspace';
import { type WorkspaceThreadType } from '@/database/models/WorkspaceThread';
import { type ChatSummaryType } from '@/database/models/WorkspaceChatSummary';
import { type LLMProvider } from '@/utils/AiProviders';
import uiStore from '@/store/UIStore';
import ContextBreakdown from './ContextBreakdown';
import CompactionDetails from './CompactionDetails';

type SheetPage = 'breakdown' | 'summary';

/**
 * Bottom sheet behind the context window ring: how full the window is and what fills it, with the action
 * to summarize the chat (page 'breakdown'), and one summary in full (page 'summary'). A compaction marker in
 * the chat opens it straight on that marker's summary (`CHAT_SUMMARY_FOCUSED`).
 *
 * It sits outside the chat handler, so Compact and Stop are sent to the handler as events.
 */
export default function ContextWindowSheet({
  workspace,
  thread,
  provider,
  contextUsage,
}: {
  workspace: WorkspaceType;
  thread: WorkspaceThreadType;
  provider: LLMProvider | null;
  contextUsage: ContextUsageState;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { windowHeight } = useWideLayout();
  const sheetFrame = useSheetFrame();
  const sheetRef = useRef<BottomSheetModal>(null);
  const { registerSheet, presentSheet, dismissSheet } = useBottomSheet();
  const { sheetBackground, mutedText } = useSheetColors();
  const [page, setPage] = useState<SheetPage>('breakdown');
  /** The summary shown on the 'summary' page - a marker's, or the newest from the breakdown page */
  const [summary, setSummary] = useState<ChatSummaryType | null>(null);

  const isRemote = !!(workspace?.isRemote || thread?.isRemote);
  const compaction = useActiveCompaction(isRemote ? null : thread?.slug);
  const replying = useActiveChatTurns().some((turn) => turn.threadSlug === thread?.slug);
  const { usage, contextWindow, latestSummary, refresh } = contextUsage;
  const canCompact = !isRemote && !!provider && !replying && !compaction && (usage?.breakdown.chat ?? 0) > 0;

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.7} />,
    [],
  );

  useEffect(() => {
    registerSheet(BOTTOM_SHEET_NAMES.CONTEXT_WINDOW, sheetRef);
  }, [registerSheet]);

  useEffect(() => {
    const subscription = uiStore.emitter.addListener(uiStore.globalEvents.CHAT_SUMMARY_FOCUSED, (event?: { summary?: ChatSummaryType }) => {
      if (!event?.summary || event.summary.threadSlug !== thread?.slug) return;
      setSummary(event.summary);
      setPage('summary');
      presentSheet(BOTTOM_SHEET_NAMES.CONTEXT_WINDOW);
    });
    return () => subscription.remove();
  }, [thread?.slug, presentSheet]);

  const handleDismiss = () => {
    setPage('breakdown');
    setSummary(null);
    dismissSheet(BOTTOM_SHEET_NAMES.CONTEXT_WINDOW);
  };

  const handleCompact = () => {
    if (!canCompact) return;
    uiStore.emitter.emit(CHAT_HANDLER_EVENTS.COMPACT_CHAT, { threadSlug: thread.slug });
  };

  const handleStopCompaction = () => {
    uiStore.emitter.emit(CHAT_HANDLER_EVENTS.STOP_COMPACTION, { threadSlug: thread.slug });
  };

  const handleViewSummary = () => {
    if (!latestSummary) return;
    setSummary(latestSummary);
    setPage('summary');
  };

  // The estimate may be a while old (a compaction or a model switch since): bring it up to date on open.
  const handleChange = (index: number) => {
    if (index >= 0) refresh();
  };

  return (
    <BottomSheetModal
      ref={sheetRef}
      style={sheetFrame}
      index={0}
      enableDynamicSizing
      maxDynamicContentSize={windowHeight * 0.85}
      enablePanDownToClose
      backdropComponent={renderBackdrop}
      backgroundStyle={{ backgroundColor: sheetBackground }}
      handleIndicatorStyle={{ backgroundColor: mutedText, width: 45, margin: 10 }}
      onChange={handleChange}
      onDismiss={handleDismiss}>
      <BottomSheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 16) + 8 }}>
        {page === 'summary' && summary ? (
          <>
            <SheetHeader title={t('compaction.title')} onBack={() => setPage('breakdown')} />
            <CompactionDetails summary={summary} />
          </>
        ) : (
          <ContextBreakdown
            usage={usage}
            contextWindow={contextWindow}
            compaction={compaction ? { step: compaction.step, steps: compaction.steps } : null}
            canCompact={canCompact}
            onCompact={handleCompact}
            onStopCompaction={handleStopCompaction}
            latestSummary={latestSummary}
            onViewSummary={handleViewSummary}
          />
        )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}
