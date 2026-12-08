import { ActivityIndicator, View } from "react-native";
import usePalette from "@/hooks/usePalette";

export default function Loading() {
    const palette = usePalette();
    return (
        <View className="flex h-[80vh] justify-center items-center">
            <ActivityIndicator size="large" color={palette.icon} />
        </View>
    );
}