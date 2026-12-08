import React from 'react';
import {
  View,
  Image,
  TouchableOpacity,
  NativeEventEmitter,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { DrawerNavigationProp } from '@react-navigation/drawer';
import { List } from 'phosphor-react-native';
import useDevShortcut from './useDevShortcut';
import NewThreadIcon from '@/assets/new-thread.svg';
import WorkspaceThread from '@/database/models/WorkspaceThread';
import { PATHS } from '@/utils/paths';
import ModelChip from './ModelChip';
import ThreadMenuSheet, { ThreadMenuIcon } from './ThreadMenu';
import uiStore from '@/store/UIStore';
import useUnreadThreads from '@/hooks/useUnreadThreads';
import UnreadDot from '@/components/UnreadDot';
import useActiveChatTurns from '@/hooks/useActiveChatTurns';
import { ATTENTION_YELLOW } from '@/utils/theme';
import { useTranslation } from 'react-i18next';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import useWideLayout from '@/hooks/useWideLayout';

/** Left and right clusters share a width so the logo stays centered regardless of how many actions are shown */
const SIDE_WIDTH = 72;

export default function TopBar({
  workspace,
  thread,
}: {
  workspace?: any;
  thread?: any;
}) {
  const navigation = useNavigation<DrawerNavigationProp<any>>();
  const { registerPress, showDebug } = useDevShortcut({ workspace, thread });
  const canMakeThread = !!workspace && !!thread;
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  // The wide layout keeps the workspace sidebar on screen, so there is no drawer to open.
  const { isWide } = useWideLayout();
  const unreadThreads = useUnreadThreads();
  // The open thread is marked read as it mounts - don't flash the dot for it meanwhile.
  const hasUnreadElsewhere = Array.from(unreadThreads.threads).some((slug) => slug !== thread?.slug);
  // A reply in another thread is stopped until the user answers its tool approval - that outranks an unread reply.
  const needsApprovalElsewhere = useActiveChatTurns().some((turn) => turn.awaitingApproval && turn.threadSlug !== thread?.slug);

  function handleNewThread() {
    const eventEmitter = new NativeEventEmitter();
    WorkspaceThread.create({ workspaceSlug: workspace.slug }).then(thread => {
      eventEmitter.emit('workspaceUpdate', {
        type: 'add-thread',
        details: {
          workspaceSlug: workspace.slug,
          thread,
        },
      });
      uiStore.emitter.emit(uiStore.globalEvents.REDIRECT, {
        path: PATHS.workspace_chat,
        params: { wsSlug: workspace.slug, threadSlug: thread.slug },
      });
      navigation.reset({
        index: 0,
        // @ts-ignore
        routes: [
          {
            name: PATHS.workspace_chat,
            params: { wsSlug: workspace.slug, threadSlug: thread.slug },
          },
        ],
      });
    });
  }

  return (
    <View className="flex flex-row items-center justify-between h-fit min-h-[50px] pb-2">
      <View style={{ width: SIDE_WIDTH }} className="flex flex-row items-center justify-start">
        {!isWide && <TouchableOpacity
          onPress={() => navigation.openDrawer()}
          accessibilityLabel={needsApprovalElsewhere ? t('drawer.open_needs_approval') : hasUnreadElsewhere ? t('drawer.open_unread') : t('drawer.open')}>
          <List size={34} color={palette.icon} />
          {(hasUnreadElsewhere || needsApprovalElsewhere) && (
            // Something in a thread the user left needs them - same accents as the drawer's markers
            <View style={{ position: 'absolute', top: 0, right: -2 }}>
              <UnreadDot size={10} ringColor={isLight ? '#FFFFFF' : '#000'} color={needsApprovalElsewhere ? ATTENTION_YELLOW : undefined} />
            </View>
          )}
        </TouchableOpacity>}
      </View>
      <View className="flex flex-col items-center gap-y-0">
        <TouchableOpacity
          onLongPress={showDebug}
          onPress={registerPress}
          className="flex flex-col items-center gap-y-0">
          <Image
            source={require('@/assets/logo/anything-llm.png')}
            style={{
              width: 150,
              height: 50,
              // The wordmark is white artwork
              tintColor: isLight ? palette.text : undefined,
            }}
            resizeMode="center"
          />
        </TouchableOpacity>
        <ModelChip workspace={workspace} />
      </View>
      <View style={{ width: SIDE_WIDTH, gap: 4 }} className="flex flex-row items-center justify-end">
        {canMakeThread && (
          <>
            <TouchableOpacity onPress={handleNewThread}>
              <NewThreadIcon width={32} height={32} fill={palette.icon} />
            </TouchableOpacity>
            <ThreadMenuIcon />
          </>
        )}
      </View>
      {canMakeThread && <ThreadMenuSheet workspace={workspace} thread={thread} />}
    </View>
  );
}
