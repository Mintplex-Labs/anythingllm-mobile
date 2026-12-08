import { Fragment } from "react";
import { ArrowClockwise } from "phosphor-react-native";
import { View, Text, TouchableOpacity } from "react-native";
import { useBottomSheet } from "@/contexts/BottomSheetContext";
import { showToast } from "@/utils/Notification";
import uiStore from "@/store/UIStore";
import { CHAT_HANDLER_EVENTS } from "@/hooks/useChatHandler";
import { useTranslation } from "react-i18next";
import usePalette from "@/hooks/usePalette";

export default function ResetChatActionButton() {
    const { t } = useTranslation();
    const palette = usePalette();
    const { dismissAllSheets } = useBottomSheet();
    const handleReset = () => {
        dismissAllSheets();
        uiStore.emitter.emit(CHAT_HANDLER_EVENTS.RESET_CHAT);
        showToast(t('chat.history_cleared'));
    }

    return (
        <Fragment>
            <TouchableOpacity onPress={handleReset} style={{ gap: 11 }} className='flex flex-col items-center justify-center'>
                <View style={{ width: 52, height: 52 }} className='flex flex-col items-center justify-center rounded-full bg-[#3f3f42] light:bg-[#D3D9E2]'>
                    <ArrowClockwise size={32} color={palette.icon} />
                </View>
                <Text className='text-white light:text-[#0E0F0F] text-lg font-medium'>{t('common.reset')}</Text>
            </TouchableOpacity>
        </Fragment>
    );
}