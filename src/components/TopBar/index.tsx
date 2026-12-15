import React from 'react';
import {
  View,
  Image,
  TouchableOpacity,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { DrawerNavigationProp } from '@react-navigation/drawer';
import { List } from 'phosphor-react-native';
import useDevShortcut from './useDevShortcut';
import ModelChip from './ModelChip';
import ThreadMenuSheet, { ThreadMenuIcon } from './ThreadMenu';
import useUnreadThreads from '@/hooks/useUnreadThreads';
import UnreadDot from '@/components/UnreadDot';
import useActiveChatTurns from '@/hooks/useActiveChatTurns';
import { ATTENTION_YELLOW } from '@/utils/theme';
import { useTranslation } from 'react-i18next';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import useWideLayout from '@/hooks/useWideLayout';
import ContextUsageRing from '@/components/ContextWindow/ContextUsageRing';
import { toPercentString } from '@/utils/formatters';

/** Left and right clusters share a width so the logo stays centered regardless of how many actions are shown */
const SIDE_WIDTH = 72;

/**
 * The context window ring in the top bar. Tapping it opens the context window details.
 */
export function ContextUsageButton({ ratio, known, onPress }: { ratio: number; known: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <TouchableOpacity
      onPress={onPress}
      hitSlop={{ top: 10, bottom: 10, left: 8, right: 4 }}
      accessibilityRole="button"
      accessibilityLabel={known ? t('context_window.button_label', { percent: toPercentString(ratio) }) : t('context_window.title')}>
      <ContextUsageRing ratio={ratio} known={known} size={28} />
    </TouchableOpacity>
  );
}

export default function TopBar({
  workspace,
  thread,
  contextUsage,
}: {
  workspace?: any;
  thread?: any;
  /** Shows the context window ring left of the thread menu */
  contextUsage?: { ratio: number; known: boolean; onPress: () => void };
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
            {contextUsage && <ContextUsageButton ratio={contextUsage.ratio} known={contextUsage.known} onPress={contextUsage.onPress} />}
            <ThreadMenuIcon />
          </>
        )}
      </View>
      {canMakeThread && <ThreadMenuSheet workspace={workspace} thread={thread} />}
    </View>
  );
}
