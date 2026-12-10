import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from "react-native";
import SafeView from "@/components/SafeView";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, Cloud, Laptop } from "phosphor-react-native";
import { PATHS } from "@/utils/paths";
import useHighjackBackButtonPress from "@/hooks/useHighjackBackButtonPress";
import { useEffect, useState } from "react";
import { useNavigation } from "@react-navigation/native";
import { Camera, CameraDevice, useCameraPermission, getCameraDevice, useCodeScanner } from "react-native-vision-camera";
import uiStore from "@/store/UIStore";
import { IExternalConnection, unregisterConnection } from "../index";
import { useTranslation } from "react-i18next";
import usePalette, { useIsLightMode } from "@/hooks/usePalette";
import { PAGE_MAX_WIDTH } from "@/hooks/useWideLayout";

export function MainView() {
    const { t } = useTranslation();
    const [existingConnections, setExistingConnections] = useState<IExternalConnection[]>([]);
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const palette = usePalette();
    const isLight = useIsLightMode();
    function goHome() {
        navigation.reset({
            index: 0,
            // @ts-ignore
            routes: [{ name: PATHS.home }],
        });
        return true;
    }

    function onQRCodeScanned(connectionUrlFromQRCode: string) {
        try {
            if (!connectionUrlFromQRCode) throw new Error('Invalid connection URL');
            const connectionUrl = new URL(connectionUrlFromQRCode);
            if (connectionUrl.protocol !== 'http:' && connectionUrl.protocol !== 'https:') throw new Error('Invalid connection URL');
            if (connectionUrl.pathname !== '/api/mobile') throw new Error('Invalid connection URL');
            const regToken = connectionUrl.searchParams.get('t');
            if (!regToken) throw new Error('No valid registration token found');
            connectionUrl.searchParams.delete('t'); // strip the temporary registration token

            navigation.reset({
                index: 0,
                // @ts-ignore
                routes: [{ name: PATHS.connect_to_instance, params: { page: 'verify', connectionUrl: connectionUrl.toString(), registrationToken: regToken } }],
            });
            return true
        } catch { return false }
    }
    useEffect(() => {
        uiStore
            .getFromStorage('anythingllm_external_connections', [])
            .then((connections) => setExistingConnections(connections));
    }, []);
    useHighjackBackButtonPress(goHome);

    return (
        <SafeView
            scrollable={false}
            safeAreaClassNames="pt-[21px]"
            containerClassNames="flex-1 flex flex-col"
            maxContentWidth={PAGE_MAX_WIDTH}
            safeAreaStyle={{ backgroundColor: isLight ? '#FFFFFF' : '#1B1B1E' }}
        >
            {/* Header */}
            <View style={{ paddingHorizontal: 30, paddingTop: insets.top, paddingBottom: 76 }} className="w-full flex flex-row items-center justify-center relative">
                <TouchableOpacity onPress={goHome} style={{ top: insets.top + 2 }} className="absolute left-0 flex flex-row items-center gap-2">
                    <ArrowLeft size={24} color={palette.icon} weight="bold" />
                </TouchableOpacity>
                <Text style={{ maxWidth: '80%' }} numberOfLines={1} ellipsizeMode="middle" className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('connect.title')}</Text>
            </View>

            <View style={{ gap: 20 }} className="w-full flex flex-col items-center justify-center">
                <CameraView onScanReceived={onQRCodeScanned} />
                <Text style={{ textAlign: 'center', fontSize: 14, width: '80%' }} className="text-white/80 light:text-[#6F6F71]">
                    {t('connect.scan_description')}
                </Text>
            </View>

            {existingConnections.length > 0 && (
                <View className="w-full flex flex-col items-center justify-center" style={{ paddingTop: 33 }}>
                    <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('connect.previous_connections')}</Text>
                    <ScrollView
                        style={{ maxHeight: 150 }}
                        contentContainerStyle={{ gap: 8, paddingTop: 8 }}
                        contentContainerClassName="w-full flex flex-col items-center justify-center"
                    >
                        {existingConnections.map((connection, index) => (
                            <TouchableOpacity
                                key={index}
                                style={{ gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: palette.overlay }}
                                className="flex flex-row items-center justify-center rounded-lg"
                                onLongPress={() => unregisterConnection(connection)
                                    .then((newConnections) => setExistingConnections(newConnections))
                                    .catch((error) => console.error(error))
                                }
                                onPress={() => {
                                    uiStore.setToStorage('current_anythingllm_external_connection', connection);
                                    navigation.reset({
                                        index: 0,
                                        // @ts-ignore
                                        routes: [{ name: PATHS.connect_to_instance, params: { page: 'import' } }],
                                    });
                                }}
                            >
                                {connection.platform === 'desktop' && <Laptop size={16} color={palette.accent} weight="bold" />}
                                {connection.platform === 'server' && <Cloud size={16} color={palette.accent} weight="bold" />}
                                <Text className="text-white light:text-[#0E0F0F] text-lg">{new URL(connection.connectionUrl).hostname}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                </View>
            )}
        </SafeView >
    );
}

interface CameraViewProps {
    onScanReceived: (qrCode: any) => void;
}

function CameraView({ onScanReceived }: CameraViewProps) {
    const palette = usePalette();
    const [loading, setLoading] = useState(true);
    const [device, setDevice] = useState<CameraDevice | null>(null);
    const { hasPermission, requestPermission } = useCameraPermission();
    const codeScanner = useCodeScanner({
        codeTypes: ['qr'],
        onCodeScanned: (codes) => {
            onScanReceived(codes[0].value);
        }
    })

    useEffect(() => {
        if (hasPermission) {
            const device = getCameraDevice(Camera.getAvailableCameraDevices(), 'back');
            if (device) setDevice(device);
            setLoading(false);
            return;
        }
        requestPermission().then((granted) => {
            if (granted) {
                const device = getCameraDevice(Camera.getAvailableCameraDevices(), 'back');
                if (device) setDevice(device);
                setLoading(false);
            }
        });
    }, []);

    if (loading || !device) return <ActivityIndicator size="large" color={palette.icon} />;
    return (
        <View style={{ height: 320, width: 320, borderWidth: 1, overflow: 'hidden' }} className="w-full flex flex-col items-center justify-center mx-auto border-white/40 light:border-[#D3D4D4] rounded-lg">
            <Camera
                style={{ flex: 1, width: '100%', height: '100%' }}
                device={device}
                isActive={true}
                codeScanner={codeScanner}
            />
        </View>
    );
}