import { useCallback, useEffect, useState } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { ArrowLeft, ShieldCheck, Trash } from 'phosphor-react-native';
import moment from 'moment';
import { useTranslation } from 'react-i18next';
import SafeView, { usePageColumn } from '@/components/SafeView';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import { showToast } from '@/utils/Notification';
import ToolsManager from '@/utils/ToolsManager';
import { listAutoApprovals, removeAutoApproval, type ToolAutoApproval } from '@/utils/ToolsManager/toolAutoApprovals';
import { IWorkspacePageKey } from '../index';

interface ToolAutoApprovalsProps {
  goToPage: (page: IWorkspacePageKey) => void;
}

/**
 * Settings > Tool calling > Tool auto-approvals: every tool the user ticked "always approve" for on the
 * chat approval card. Those tools run without asking; swiping a row away (or tapping its trash
 * button) removes it so the tool asks for approval again next time.
 */
export default function ToolAutoApprovals({ goToPage }: ToolAutoApprovalsProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const column = usePageColumn();
  const [approvals, setApprovals] = useState<ToolAutoApproval[] | null>(null);
  const goBack = () => {
    goToPage('main');
    return true;
  };
  useHighjackBackButtonPress(goBack);

  useEffect(() => {
    listAutoApprovals()
      .then(setApprovals)
      .catch(() => setApprovals([]));
  }, []);

  const remove = useCallback(async (item: ToolAutoApproval) => {
    const name = ToolsManager.displayNameFor(item.skillName);
    setApprovals(current => (current ?? []).filter(a => a.skillName !== item.skillName));
    try {
      await removeAutoApproval(item.skillName);
      showToast(t('settings.tool_auto_approvals.removed_toast', { tool: name }));
    } catch (e) {
      console.error('[ToolAutoApprovals] could not remove auto-approval', e);
      showToast(t('settings.update_failed'));
      listAutoApprovals().then(setApprovals).catch(() => {});
    }
  }, [t]);

  return (
    <SafeView
      scrollable={false}
      safeAreaClassNames="pt-[21px]"
      containerClassNames="flex flex-col flex-1"
      safeAreaStyle={{ backgroundColor: palette.bgElevated }}>
      {/* Header */}
      <View
        style={[{ paddingTop: insets.top, paddingBottom: 20 }, column]}
        className="w-full flex flex-row items-center justify-center relative">
        <TouchableOpacity onPress={goBack} style={{ top: insets.top + 2 }} className="absolute left-0 flex flex-row items-center gap-2">
          <ArrowLeft size={24} color={palette.icon} weight="bold" />
        </TouchableOpacity>
        <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('settings.utility.tool_auto_approvals')}</Text>
      </View>

      <FlatList
        data={approvals ?? []}
        keyExtractor={item => item.skillName}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 8 }, column]}
        ListHeaderComponent={
          <Text style={{ color: palette.textSecondary }} className="text-sm mb-2">
            {t('settings.tool_auto_approvals.description')}
          </Text>
        }
        ListEmptyComponent={
          approvals === null ? null : (
            <View className="flex flex-col items-center rounded-lg" style={{ backgroundColor: palette.surface, padding: 24, gap: 8 }}>
              <ShieldCheck size={28} color={palette.iconSecondary} />
              <Text className="text-white light:text-[#0E0F0F] text-base font-medium text-center">{t('settings.tool_auto_approvals.empty_title')}</Text>
              <Text style={{ color: palette.textSecondary }} className="text-sm text-center">{t('settings.tool_auto_approvals.empty_description')}</Text>
            </View>
          )
        }
        renderItem={({ item }) => <AutoApprovalRow item={item} onRemove={remove} />}
      />
    </SafeView>
  );
}

function AutoApprovalRow({ item, onRemove }: { item: ToolAutoApproval; onRemove: (item: ToolAutoApproval) => void }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const name = ToolsManager.displayNameFor(item.skillName);

  return (
    <ReanimatedSwipeable
      friction={2}
      rightThreshold={60}
      overshootRight={false}
      // Swiping all the way open removes it - the revealed red area is just the affordance
      onSwipeableOpen={() => onRemove(item)}
      renderRightActions={() => (
        <View className="flex flex-row items-center justify-end rounded-lg" style={{ backgroundColor: isLight ? '#FEE4E2' : '#7A271A', width: 96, marginLeft: 8 }}>
          <View className="flex flex-col items-center" style={{ width: 96, gap: 2 }}>
            <Trash size={20} color={palette.danger} />
            <Text style={{ color: palette.danger }} className="text-xs font-medium">{t('settings.tool_auto_approvals.remove')}</Text>
          </View>
        </View>
      )}>
      <View className="flex flex-row items-center rounded-lg" style={{ backgroundColor: palette.surface, padding: 14, gap: 12 }}>
        <ShieldCheck size={20} color={palette.icon} />
        <View className="flex-1 flex flex-col" style={{ gap: 2 }}>
          <Text numberOfLines={1} className="text-white light:text-[#0E0F0F] text-lg">{name}</Text>
          <Text numberOfLines={1} style={{ color: palette.textSecondary }} className="text-sm">
            {t('settings.tool_auto_approvals.approved_since', { when: moment(item.approvedAt).fromNow() })}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => onRemove(item)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('settings.tool_auto_approvals.remove_label', { tool: name })}
          className="flex items-center justify-center rounded-lg"
          style={{ width: 36, height: 36, backgroundColor: palette.dangerSurface }}>
          <Trash size={18} color={palette.danger} />
        </TouchableOpacity>
      </View>
    </ReanimatedSwipeable>
  );
}
