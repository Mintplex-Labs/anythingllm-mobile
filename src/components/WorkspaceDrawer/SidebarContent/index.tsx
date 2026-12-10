import React, { useEffect, useState } from 'react';
import { View, TouchableOpacity, Text, RefreshControl, ActivityIndicator } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  DrawerContentScrollView,
} from '@react-navigation/drawer';
import { ClockCountdown, Gear, QrCode } from 'phosphor-react-native';
import useUnreadScheduledJobRuns from '@/hooks/useUnreadScheduledJobRuns';
import useUnreadThreads from '@/hooks/useUnreadThreads';
import UnreadDot from '@/components/UnreadDot';
import useActiveChatTurns from '@/hooks/useActiveChatTurns';
import WorkspaceItem from './WorkspaceItem';
import useWorkspaces from '@/hooks/useWorkspaces';
import NewWorkspaceModal, { useNewWorkspaceModal } from '@/components/NewWorkspaceModal';
import SafeView from '@/components/SafeView';
import { useDrawerStatus } from '@react-navigation/drawer';
import { BOTTOM_SHEET_NAMES, useBottomSheet } from '@/contexts/BottomSheetContext';
import { PATHS } from '@/utils/paths';
import uiStore from '@/store/UIStore';
import { useTranslation } from 'react-i18next';
import usePalette from '@/hooks/usePalette';
import useWideLayout from '@/hooks/useWideLayout';
import { Edge, useSafeAreaInsets } from 'react-native-safe-area-context';

export default function SidebarContent({ navigation }: { navigation: any }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const { isWide } = useWideLayout();
  // The wide layout shows this as a permanent sidebar next to the screen, so it never covers the chat.
  const insets = useSafeAreaInsets();
  // As a sidebar the footer sits at the window's bottom edge: the gesture pill is centered in the window and
  // never over the sidebar, so only a taller inset (a button navigation bar) is kept clear.
  const edges: Edge[] = isWide && insets.bottom <= 32 ? ['top'] : ['top', 'bottom'];
  const slideOverStatus = useDrawerStatus();
  const drawerStatus = isWide ? 'closed' : slideOverStatus;
  const { presentSheet, dismissAllSheets } = useBottomSheet();
  const { loadingWorkspaces, workspaces, activeWorkspaceSlug, activeThreadSlug, fetchWorkspaces } = useWorkspaces(true);
  const { showNewWorkspaceModal, openNewWorkspaceModal, closeNewWorkspaceModal } = useNewWorkspaceModal();
  const [refreshing, setRefreshing] = useState(false);
  const unseenJobRuns = useUnreadScheduledJobRuns();
  const unreadThreads = useUnreadThreads();
  const activeTurns = useActiveChatTurns();
  const replyingThreads = React.useMemo(() => new Set(activeTurns.map((turn) => turn.threadSlug)), [activeTurns]);
  // Replies paused on a tool approval - they wait for the user, so they get their own marker
  const approvalThreads = React.useMemo(() => new Set(activeTurns.filter((turn) => turn.awaitingApproval).map((turn) => turn.threadSlug)), [activeTurns]);
  const approvalWorkspaces = React.useMemo(() => new Set(activeTurns.filter((turn) => turn.awaitingApproval).map((turn) => turn.workspaceSlug)), [activeTurns]);

  const goToScheduledJobs = () => {
    uiStore.emitter.emit(uiStore.globalEvents.REDIRECT, {
      path: PATHS.scheduled_jobs,
    });
    navigation.reset({
      index: 0,
      // @ts-ignore
      routes: [{ name: PATHS.scheduled_jobs }],
    });
  }

  const goToUserSettings = () => {
    uiStore.emitter.emit(uiStore.globalEvents.REDIRECT, {
      path: PATHS.user_settings,
    });
    navigation.reset({
      index: 0,
      // @ts-ignore
      routes: [{ name: PATHS.user_settings }],
    });
  }

  const goToWorkspaceImportStart = () => {
    uiStore.emitter.emit(uiStore.globalEvents.REDIRECT, {
      path: PATHS.connect_to_instance,
    });
    navigation.reset({
      index: 0,
      // @ts-ignore
      routes: [{ name: PATHS.connect_to_instance }],
    });
  }

  const onRefresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchWorkspaces(true);
    } finally {
      setRefreshing(false);
    }
  }, [fetchWorkspaces]);

  useEffect(() => {
    if (drawerStatus === 'open') return dismissAllSheets();
    if (drawerStatus === 'closed') return presentSheet(BOTTOM_SHEET_NAMES.PRIMARY_PROMPT_INPUT, true);
  }, [drawerStatus]);

  // A drawer left open when the window turns wide (rotation, resize) would reopen over the screen on the way back.
  useEffect(() => {
    if (isWide) navigation.closeDrawer();
  }, [isWide]);

  useEffect(() => {
    uiStore.emitter.addListener(uiStore.globalEvents.REFRESH_WORKSPACES, onRefresh);
    return () => { uiStore.emitter.removeAllListeners(uiStore.globalEvents.REFRESH_WORKSPACES) };
  }, []);

  return (
    <SafeView applyInsets={false} safeAreaClassNames='bg-[--hex-gray-10]' containerClassNames='flex-1 flex-col flex px-2 pt-4' edges={edges}>
      <GestureHandlerRootView>
        <View className='flex-1 justify-between'>
          {/* Topbar */}
          <View className='flex flex-row items-center justify-between pt-[20px] w-full p-[16px] border-b border-[--hex-gray-8] shrink-0'>
            <Text className='text-2xl font-semibold text-white light:text-[#0E0F0F]'>{t('drawer.workspaces')}</Text>
            <View className='flex flex-row items-center' style={{ gap: 18 }}>
              <TouchableOpacity activeOpacity={0.6} onPress={goToScheduledJobs} accessibilityLabel={unseenJobRuns > 0 ? t('drawer.scheduled_jobs_unseen', { count: unseenJobRuns }) : t('drawer.scheduled_jobs')}>
                <ClockCountdown size={30} color={palette.icon} />
                {unseenJobRuns > 0 && (
                  // Unseen job results - same accent as the dots on the job and run rows
                  <View style={{ position: 'absolute', top: -2, right: -2 }}>
                    <UnreadDot size={10} ringColor={palette.surface} />
                  </View>
                )}
              </TouchableOpacity>
              <TouchableOpacity activeOpacity={0.6} onPress={goToUserSettings}>
                <Gear size={30} color={palette.icon} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Workspaces List */}
          {loadingWorkspaces ? (
            <View className='flex-1 justify-center items-center'>
              <ActivityIndicator size='large' color={palette.icon} />
            </View>
          ) : (
            <DrawerContentScrollView
              contentContainerStyle={{
                paddingTop: 21,
                flexDirection: 'column',
                gap: 32,
                paddingStart: 16,
                paddingEnd: 16,
              }}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  colors={['#000']}
                  tintColor={palette.icon}
                />
              }>
              {workspaces.map((ws) => (
                <WorkspaceItem
                  key={ws.slug}
                  workspace={ws}
                  isActive={ws.slug === activeWorkspaceSlug}
                  currentThreadSlug={activeThreadSlug}
                  unreadThreads={unreadThreads.threads}
                  hasUnread={unreadThreads.workspaces.has(ws.slug)}
                  replyingThreads={replyingThreads}
                  approvalThreads={approvalThreads}
                  needsApproval={approvalWorkspaces.has(ws.slug)}
                />
              ))}
            </DrawerContentScrollView>
          )}

          {/* Sticky Bottom Icons */}
          <View style={{ paddingVertical: 16, height: 80, paddingHorizontal: 8, gap: 16 }} className='flex flex-row justify-between items-center border-t border-[--hex-gray-8]'>
            <TouchableOpacity activeOpacity={0.8} onPress={openNewWorkspaceModal} className='flex flex-1 flex-row items-center justify-center bg-white/10 light:bg-black/10 rounded-lg py-[11px]'>
              <Text className='text-lg text-white light:text-[#0E0F0F]'>{t('drawer.new_workspace')}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={goToWorkspaceImportStart} activeOpacity={0.8} style={{ height: '100%', width: 42 }} className='flex items-center justify-center bg-white/10 light:bg-black/10 rounded-lg p-[11px]'>
              <QrCode size={30} color={palette.icon} />
            </TouchableOpacity>
          </View>
        </View>
      </GestureHandlerRootView>
      <NewWorkspaceModal showing={showNewWorkspaceModal} close={closeNewWorkspaceModal} />
    </SafeView>
  );
}