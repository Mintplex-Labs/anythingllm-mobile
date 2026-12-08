import { FolderSimple } from "phosphor-react-native";
import { View, Text } from "react-native";
import { useTranslation } from "react-i18next";
import usePalette from "@/hooks/usePalette";

export default function Empty() {
    const { t } = useTranslation();
    const palette = usePalette();
    return (
        <View className="flex justify-center items-center flex-col gap-[12px]">
            <FolderSimple size={52} color={palette.iconSecondary} />
            <Text style={{ color: palette.textSecondary }} className="text-lg">{t('chat.files.empty')}</Text>
        </View>
    );
}