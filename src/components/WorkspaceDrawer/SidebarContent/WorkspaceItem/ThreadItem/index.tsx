import React, { useRef, useCallback } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import { BottomSheetModal } from '@/components/BottomSheetModal';
import { useTranslation } from 'react-i18next';
import UnreadDot from '@/components/UnreadDot';
import { ATTENTION_YELLOW, CTA_BLUE } from '@/utils/theme';
import { HandPalm } from 'phosphor-react-native';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import useWideLayout, { useSheetFrame } from '@/hooks/useWideLayout';

export default function ThreadItem({
  isActive,
  thread,
  isUnread = false,
  isReplying = false,
  needsApproval = false,
  onPress,
  onDelete,
  onRename,
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const sheetFrame = useSheetFrame();
  // The wide layout's sidebar gives the name the whole row; the slide-over drawer keeps its fixed width.
  const { isWide } = useWideLayout();
  const bottomSheetRef = useRef<BottomSheetModal>(null);
  const renderBackdrop = useCallback(
    (props) => (
      <BottomSheetBackdrop
        {...props}
        disappearsOnIndex={-1}
        appearsOnIndex={0}
        opacity={0.7}
      />
    ),
    []
  );

  const handleLongPress = () => {
    bottomSheetRef.current?.present();
  };

  const handleDelete = () => {
    bottomSheetRef.current?.dismiss();
    onDelete?.(thread);
  };

  const handleRename = () => {
    bottomSheetRef.current?.dismiss();
    onRename?.(thread);
  };

  return (
    <View className="w-full relative flex rounded-lg">
      <TouchableOpacity
        onPress={onPress}
        onLongPress={handleLongPress}
        accessibilityLabel={needsApproval ? t('drawer.thread_needs_approval', { name: thread.name }) : isReplying ? t('drawer.thread_replying', { name: thread.name }) : isUnread ? t('drawer.thread_unread', { name: thread.name }) : thread.name}
        className="w-full pl-2 py-1"
      >
        {/*
          Replies keep generating after the thread is left - say which one is still going, which is stopped
          until the user answers a tool approval, and which finished unseen. Sits in the indent to the left of the name so names stay aligned whether or not it shows.
        */}
        {(isReplying || isUnread) && (
          <View style={{ position: 'absolute', left: -14, top: 0, bottom: 0, width: 16, alignItems: 'center', justifyContent: 'center' }}>
            {needsApproval ? (
              <HandPalm size={14} color={isLight ? palette.warning : ATTENTION_YELLOW} weight="bold" />
            ) : isReplying ? (
              <ActivityIndicator size="small" color={isLight ? palette.accent : CTA_BLUE} style={{ transform: [{ scale: 0.7 }] }} />
            ) : (
              <UnreadDot />
            )}
          </View>
        )}
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          className={`text-left text-lg ${isWide ? 'w-full pr-2' : 'w-[150px]'} ${isActive || isUnread || needsApproval ? "font-medium text-[--primary-text]" : "text-[--secondary-text]"}`}
        >
          {thread.name}
        </Text>
      </TouchableOpacity>
      <BottomSheetModal
        ref={bottomSheetRef}
        style={sheetFrame}
        index={0}
        snapPoints={['25%']}
        enableDynamicSizing={false}
        backdropComponent={renderBackdrop}
        backgroundStyle={{ backgroundColor: palette.surface }}
        handleIndicatorStyle={{ backgroundColor: palette.iconSecondary, width: 45, margin: 10 }}
      >
        <View className="flex-1 p-4">
          <TouchableOpacity
            onPress={handleRename}
            className="flex-row items-center py-3 px-2"
          >
            <Text className="text-[--primary-text] text-lg">{t('common.rename')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleDelete}
            className="flex-row items-center py-3 px-2"
          >
            <Text className="text-red-500 light:text-[#D92D20] text-lg">{t('common.delete')}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal >
    </View >
  );
}