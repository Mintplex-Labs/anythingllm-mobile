import UnreadDot from '@/components/UnreadDot';
import { View, Text, Alert, TextInput, Modal, TouchableOpacity, KeyboardAvoidingView, Platform } from "react-native";
import { SquaresFour, CaretUp, Laptop, Cloud, HandPalm } from "phosphor-react-native";
import { ATTENTION_YELLOW } from "@/utils/theme";
import { Fragment, useEffect, useState } from "react";
import ThreadItem from "./ThreadItem";
import { NativeEventEmitter } from "react-native";
import Workspace from "@/database/models/Workspace";
import WorkspaceThread from "@/database/models/WorkspaceThread";
import { PATHS } from "@/utils/paths";
import { useNavigation } from "@react-navigation/native";
import { useTranslation } from "react-i18next";
import usePalette, { useIsLightMode } from "@/hooks/usePalette";
import useWideLayout from "@/hooks/useWideLayout";

interface IWorkspaceItem {
  workspace: any;
  isActive?: boolean;
  currentThreadSlug: string | null;
  /** Threads with a reply the user has not opened yet */
  unreadThreads: Set<string>;
  /** Whether any thread of this workspace is in `unreadThreads` */
  hasUnread: boolean;
  /** Threads generating a reply right now */
  replyingThreads: Set<string>;
  /** Threads whose reply is paused until the user answers a tool approval */
  approvalThreads: Set<string>;
  /** Whether any thread of this workspace is in `approvalThreads` */
  needsApproval: boolean;
}

const eventEmitter = new NativeEventEmitter();
function WorkspaceItem({ workspace, isActive = false, currentThreadSlug, unreadThreads, hasUnread, replyingThreads, approvalThreads, needsApproval }: IWorkspaceItem) {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const { isWide } = useWideLayout();
  const _activeThreadIdx = workspace.threads?.findIndex((t: any) => t.slug === currentThreadSlug);
  const [isRenameModalVisible, setIsRenameModalVisible] = useState(false);
  const [threadSlug, setThreadSlug] = useState('');
  const [activeThreadIdx, setActiveThreadIdx] = useState(_activeThreadIdx !== -1 ? _activeThreadIdx : 0);
  const [newThreadName, setNewThreadName] = useState(workspace.threads?.[_activeThreadIdx]?.name || '');
  const [isExpanded, setIsExpanded] = useState(isActive);

  // The active workspace/thread arrive as props after mount (and change as the user
  // navigates) - keep the expansion and highlighted thread in step with them.
  useEffect(() => {
    if (isActive) setIsExpanded(true);
  }, [isActive]);

  useEffect(() => {
    if (_activeThreadIdx === undefined || _activeThreadIdx === -1) return;
    setActiveThreadIdx(_activeThreadIdx);
  }, [_activeThreadIdx]);

  async function handleThreadDelete(threadSlug: string) {
    Alert.alert(t('drawer.delete_thread_title'), t('drawer.delete_thread_message'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'), onPress: async () => {
          await WorkspaceThread.delete([{ field: 'workspace_slug', value: workspace.slug }, { field: 'slug', value: threadSlug }]).then(() => {
            eventEmitter.emit('workspaceUpdate', {
              type: 'remove-thread',
              details: {
                workspaceSlug: workspace.slug,
                threadSlug: threadSlug,
              },
            });
          });

          const threads = await WorkspaceThread.find([{ field: 'workspace_slug', value: workspace.slug }]);
          if (threads.length === 0) {
            const newThread = await WorkspaceThread.create({ workspaceSlug: workspace.slug });
            eventEmitter.emit('workspaceUpdate', {
              type: 'add-thread',
              details: {
                workspaceSlug: newThread.workspaceSlug,
                thread: newThread,
              },
            });
            navigation.reset({
              index: 0,
              // @ts-ignore
              routes: [{ name: PATHS.workspace_chat, params: { wsSlug: workspace.slug, threadSlug: newThread.slug } }],
            });
          } else {
            const thread = threads[0];
            navigation.reset({
              index: 0,
              // @ts-ignore
              routes: [{ name: PATHS.workspace_chat, params: { wsSlug: workspace.slug, threadSlug: thread.slug } }],
            });
          }
        }
      },
    ]);
  }

  async function handleWorkspaceDelete() {
    Alert.alert(t('drawer.delete_workspace_title'), workspace.isRemote ? t('drawer.delete_workspace_message_remote') : t('drawer.delete_workspace_message'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          await Workspace.delete([{ field: 'slug', value: workspace.slug }]).then(() => {
            eventEmitter.emit('workspaceUpdate', {
              type: 'remove-workspace',
              details: { workspaceSlug: workspace.slug },
            });
          });

          const workspaces = await Workspace.find([], true);
          console.log('WorkspaceItem:handleWorkspaceDelete:workspaces', workspaces.length);
          if (workspaces.length === 0) {
            navigation.reset({
              index: 0,
              // @ts-ignore
              routes: [{ name: PATHS.home }],
            });
          } else {
            const workspace = workspaces[0];
            navigation.reset({
              index: 0,
              // @ts-ignore
              routes: [{ name: PATHS.workspace_chat, params: { wsSlug: workspace.slug, threadSlug: workspace.threads[0].slug } }],
            });
          }
        }
      },
    ]);
  }

  async function handleThreadRename(threadSlug: string, newName: string) {
    setThreadSlug(threadSlug);
    setIsRenameModalVisible(false);
    setNewThreadName('');
    if (!newName) return;
    WorkspaceThread.update([{ field: 'workspace_slug', value: workspace.slug }, { field: 'slug', value: threadSlug }], { name: newName }).then(() => {
      eventEmitter.emit('workspaceUpdate', {
        type: 'rename-thread',
        details: { workspaceSlug: workspace.slug, threadSlug: threadSlug, newName: newName },
      });
    });
  }

  return (
    <Fragment>
      <View className="flex flex-col gap-y-2">
        <WorkspaceHeader
          workspace={workspace}
          isActive={isActive}
          isExpanded={isExpanded}
          hasUnread={hasUnread}
          needsApproval={needsApproval}
          onClick={() => setIsExpanded(!isExpanded)}
          handleWorkspaceDelete={handleWorkspaceDelete}
        />
        {isExpanded && (
          <WorkspaceThreadsContainer
            workspace={{ ...workspace, isActive }}
            activeThreadIdx={activeThreadIdx}
            setActiveThreadIdx={setActiveThreadIdx}
            handleThreadDelete={handleThreadDelete}
            setThreadSlug={setThreadSlug}
            setIsRenameModalVisible={setIsRenameModalVisible}
            unreadThreads={unreadThreads}
            replyingThreads={replyingThreads}
            approvalThreads={approvalThreads}
          />
        )}
      </View>

      <Modal
        animationType="slide"
        transparent={true}
        visible={isRenameModalVisible}
        onRequestClose={() => setIsRenameModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          className="flex-1"
        >
          <View className="flex-1 justify-center items-center bg-black/50">
            <View className={`bg-[--primary-bg] rounded-lg p-6 w-4/5 max-h-[80%] ${isWide ? 'max-w-[480px]' : ''}`}>
              <Text className="text-xl font-bold mb-4 text-[--primary-text]">{t('drawer.rename_thread')}</Text>
              <TextInput
                className="border border-white/20 light:border-black/10 rounded-lg p-2 mb-4 text-[--secondary-bg] !text-white light:!text-[#0E0F0F] placeholder:text-white/50 light:placeholder:text-[#9CA3AF]"
                value={newThreadName}
                onChangeText={setNewThreadName}
                placeholder={t('drawer.rename_thread_placeholder')}
                placeholderTextColor={isLight ? palette.placeholder : undefined}
              />
              <View className="flex-row justify-between gap-x-2">
                <TouchableOpacity
                  className="px-4 py-2 rounded-lg bg-transparent"
                  onPress={() => setIsRenameModalVisible(false)}
                >
                  <Text className="text-white/50 light:text-[#6F6F71]">{t('common.cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  className="px-4 py-2 rounded-lg bg-transparent border border-white light:border-[#0E0F0F]"
                  onPress={() => handleThreadRename(threadSlug, newThreadName)}
                >
                  <Text className="text-white light:text-[#0E0F0F]">{t('common.rename')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Fragment>
  );
}

interface IWorkspaceHeader {
  workspace: any;
  isActive: boolean;
  isExpanded: boolean;
  hasUnread: boolean;
  needsApproval: boolean;
  onClick: () => void;
  handleWorkspaceDelete: () => void;
}

function WorkspaceHeader({ workspace, isActive, isExpanded, hasUnread, needsApproval, onClick, handleWorkspaceDelete }: IWorkspaceHeader) {
  const WorkspaceIcon = workspace.isRemote ? (workspace.remoteConfig.platform === 'desktop' ? Laptop : Cloud) : SquaresFour;
  const palette = usePalette();
  const isLight = useIsLightMode();
  // The wide layout's sidebar is narrower than the slide-over drawer, so there the name takes whatever
  // room is left beside the markers instead of a fixed width that would push them out of the row.
  const { isWide } = useWideLayout();
  return (
    <TouchableOpacity
      key={workspace.slug}
      onLongPress={handleWorkspaceDelete}
      onPress={onClick}
      activeOpacity={0.8}
      className={`flex flex-row items-center justify-between w-full pl-[16px] pr-2 rounded-lg py-[8px] ${isActive ? 'bg-white/5 light:bg-black/5' : 'bg-transparent'}`}
    >
      <View className={`flex flex-row items-center gap-x-[6px] ${isWide ? 'flex-1 mr-2' : ''}`}>
        <View className='w-[24px] h-[24px] flex items-center justify-center'>
          <WorkspaceIcon size={24} color={palette.icon} />
        </View>
        <Text className='text-lg text-white light:text-[#0E0F0F]' numberOfLines={1} ellipsizeMode="tail" style={isWide ? { flex: 1 } : { width: 200 }}>
          {workspace.name}
        </Text>
      </View>
      <View className='flex flex-row items-center' style={{ gap: 8 }}>
        {/* Collapsed workspaces still say one of their threads needs the user, or has a reply waiting */}
        {!isExpanded && (needsApproval ? <HandPalm size={14} color={isLight ? palette.warning : ATTENTION_YELLOW} weight="bold" /> : hasUnread ? <UnreadDot /> : null)}
        <View style={{ transform: [{ rotate: isExpanded ? '180deg' : '0deg' }] }} className={`flex items-center justify-center`}>
          <CaretUp size={14} color={palette.icon} weight="bold" />
        </View>
      </View>
    </TouchableOpacity >
  );
}

interface IWorkspaceThreadsContainer {
  workspace: any;
  activeThreadIdx: number;
  setActiveThreadIdx: (idx: number) => void;
  handleThreadDelete: (slug: string) => void;
  setThreadSlug: (slug: string) => void;
  setIsRenameModalVisible: (visible: boolean) => void;
  unreadThreads: Set<string>;
  replyingThreads: Set<string>;
  approvalThreads: Set<string>;
}
function WorkspaceThreadsContainer({ workspace, activeThreadIdx, setActiveThreadIdx, handleThreadDelete, setThreadSlug, setIsRenameModalVisible, unreadThreads, replyingThreads, approvalThreads }: IWorkspaceThreadsContainer) {
  const navigation = useNavigation();

  // Note: this used to subscribe to REDIRECT and call removeAllListeners on unmount,
  // which also tore down the app-wide navigation listener in useRedirect. The
  // highlighted thread now follows `currentThreadSlug` from the parent instead.
  if (!workspace.threads) return null;

  return (
    <View style={{ gap: 8 }} className='flex flex-col items-start justify-left ml-8'>
      {workspace.threads?.map((thread: any, idx: number) => {
        return (
          <ThreadItem
            key={thread.slug}
            isActive={workspace.isActive && idx === activeThreadIdx}
            thread={thread}
            isUnread={unreadThreads.has(thread.slug)}
            isReplying={replyingThreads.has(thread.slug)}
            needsApproval={approvalThreads.has(thread.slug)}
            onPress={() => {
              setActiveThreadIdx(idx)
              navigation.reset({
                index: 0,
                // @ts-ignore
                routes: [{ name: PATHS.workspace_chat, params: { wsSlug: workspace.slug, threadSlug: thread.slug } }],
              });
            }}
            onDelete={handleThreadDelete.bind(null, thread.slug)}
            onRename={() => {
              setThreadSlug(thread.slug);
              setIsRenameModalVisible(true);
            }}
          />
        )
      })}
    </View>
  )
}

export default WorkspaceItem;