import { ActivityIndicator, Text, TouchableOpacity, View, ScrollView } from "react-native";
import SafeView, { usePageColumn } from "@/components/SafeView";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, Binary, CaretRight, ChatCentered, Cube, Note, Thermometer, Wrench } from "phosphor-react-native";
import Workspace, { WorkspaceType } from "@/database/models/Workspace";
import { IWorkspacePageKey } from "../index";
import uiStore from "@/store/UIStore";
import { PATHS } from "@/utils/paths";
import useHighjackBackButtonPress from "@/hooks/useHighjackBackButtonPress";
import useVectorCount from "@/hooks/useVectorCount";
import AwaitableAlert from "@/components/AwaitableAlert";
import { useEffect, useRef } from "react";
import { useNavigation } from "@react-navigation/native";
import { useTranslation } from "react-i18next";
import useLLMProvider from "@/hooks/useLLMPreference";
import { isOnDeviceProviderName } from "@/utils/ToolsManager/providerGuards";
import usePalette from "@/hooks/usePalette";

interface MainViewProps {
    workspace: WorkspaceType;
    goToPage: (page: IWorkspacePageKey) => void;
    initialThreadSlug?: string | null;
}

export function MainView({ workspace, goToPage, initialThreadSlug }: MainViewProps) {
    const { t } = useTranslation();
    const palette = usePalette();
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const scrollViewRef = useRef<ScrollView>(null);
    const column = usePageColumn();
    const { vectorCount, askToResetVectorsForWorkspace, getVectorCount } = useVectorCount(workspace.slug);
    // Only the on-device runtime sizes its window from this - external providers manage their own
    const { llmPreferences } = useLLMProvider();
    const contextLengthApplies = isOnDeviceProviderName(llmPreferences?.provider);
    function goBackToWorkspaceChat() {
        navigation.reset({
            index: 0,
            // @ts-ignore
            routes: [{ name: PATHS.workspace_chat, params: { wsSlug: workspace.slug, threadSlug: initialThreadSlug ?? workspace.threads![0].slug } }],
        });
        return true;
    }

    async function askToDeleteWorkspace() {
        const confirmDelete = await AwaitableAlert(
            t('workspace_settings.delete.confirm_title'),
            workspace.isRemote ? t('workspace_settings.delete.confirm_message_remote') : t('workspace_settings.delete.confirm_message'),
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('common.delete'), style: 'destructive' }
        );
        if (!confirmDelete) return;
        await Workspace.delete([{ field: 'slug', value: workspace.slug }])
        const workspaces = await Workspace.find([], true);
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

    useHighjackBackButtonPress(goBackToWorkspaceChat);
    useEffect(() => {
        uiStore.emitter.addListener(uiStore.globalEvents.REDIRECT, (event) => {
            if (event.path === PATHS.workspace_settings) {
                getVectorCount();
                scrollViewRef.current?.scrollTo({ y: 0, animated: true });
            }
        });
        return () => uiStore.emitter.removeAllListeners(uiStore.globalEvents.REDIRECT);
    }, []);

    useEffect(() => {
        getVectorCount();
    }, [workspace.slug]);

    return (
        <SafeView
            scrollable={false}
            safeAreaClassNames="pt-[21px] bg-[#1B1B1E] light:bg-white"
            containerClassNames="flex-1 flex flex-col"
        >
            {/* Header */}
            <View style={[{ paddingHorizontal: 30, paddingTop: insets.top, paddingBottom: 20 }, column]} className="w-full flex flex-row items-center justify-center relative">
                <TouchableOpacity onPress={goBackToWorkspaceChat} style={{ top: insets.top + 2 }} className="absolute left-0 flex flex-row items-center gap-2">
                    <ArrowLeft size={24} color={palette.icon} weight="bold" />
                </TouchableOpacity>
                <Text style={{ maxWidth: '80%' }} numberOfLines={1} ellipsizeMode="middle" className="text-white light:text-[#0E0F0F] text-lg font-medium">{workspace.name}</Text>
            </View>

            <ScrollView ref={scrollViewRef} showsVerticalScrollIndicator={false} contentContainerClassName="flex flex-col bg-[#1B1B1E] light:bg-white" contentContainerStyle={[{ paddingHorizontal: 18, paddingBottom: 200, gap: 24 }, column]}>
                {/* Name */}
                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">{t('workspace_settings.name.section')}</Text>
                    <TouchableOpacity style={{ padding: 14, gap: 20 }} className="w-full flex flex-row items-center rounded-lg bg-[#27282A] light:bg-[#EDF2FA]" onPress={() => goToPage('name')}>
                        <View className="flex flex-row gap-2 items-center">
                            <Cube size={18} color={palette.icon} />
                            <Text className="text-white light:text-[#0E0F0F] text-lg">{t('workspace_settings.name.title')}</Text>
                        </View>
                        <View className="flex flex-1 flex-row gap-2 items-center justify-between">
                            <Text numberOfLines={1} ellipsizeMode="tail" style={{ color: palette.textSecondary }} className="text-lg flex-1 text-right">
                                {workspace?.name || Workspace.defaultName}
                            </Text>
                            <CaretRight size={18} color={palette.icon} />
                        </View>
                    </TouchableOpacity>
                </View>

                {/* System Prompt */}
                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">{t('workspace_settings.system_prompt.title')}</Text>
                    <TouchableOpacity style={{ padding: 14, gap: 20 }} className="w-full flex flex-row items-center rounded-lg bg-[#27282A] light:bg-[#EDF2FA]" onPress={() => goToPage('system_prompt')}>
                        <View className="flex flex-row gap-2 items-center">
                            <ChatCentered size={18} color={palette.icon} />
                            <Text className="text-white light:text-[#0E0F0F] text-lg">{t('workspace_settings.system_prompt.label')}</Text>
                        </View>
                        <View className="flex flex-1 flex-row gap-2 items-center justify-between">
                            <Text numberOfLines={1} ellipsizeMode="tail" style={{ color: palette.textSecondary }} className="text-lg flex-1">
                                {workspace?.systemPrompt || Workspace.defaultSystemPrompt}
                            </Text>
                            <CaretRight size={18} color={palette.icon} />
                        </View>
                    </TouchableOpacity>
                    <Text style={{ color: palette.textSecondary }} className="text-xs">
                        {t('workspace_settings.system_prompt.description')}
                    </Text>
                </View>

                {/* Temperature */}
                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">{t('workspace_settings.temperature.title')}</Text>
                    <TouchableOpacity style={{ padding: 14, gap: 20 }} className="w-full flex flex-row items-center rounded-lg bg-[#27282A] light:bg-[#EDF2FA]" onPress={() => goToPage('temperature')}>
                        <View className="flex flex-row gap-2 items-center">
                            <Thermometer size={18} color={palette.icon} />
                            <Text className="text-white light:text-[#0E0F0F] text-lg">{t('workspace_settings.temperature.title')}</Text>
                        </View>
                        <View className="flex flex-1 flex-row gap-2 items-center justify-between">
                            <Text numberOfLines={1} ellipsizeMode="tail" style={{ color: palette.textSecondary }} className="text-lg flex-1 text-right">
                                {workspace?.temperature ?? t('common.default')}
                            </Text>
                            <CaretRight size={18} color={palette.icon} />
                        </View>
                    </TouchableOpacity>
                    <Text style={{ color: palette.textSecondary }} className="text-xs">
                        {t('workspace_settings.temperature.description')}
                    </Text>
                </View>

                {/* Context Length */}
                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">{t('workspace_settings.context_length.title')}</Text>
                    <TouchableOpacity
                        disabled={!contextLengthApplies}
                        style={{ padding: 14, gap: 20, opacity: contextLengthApplies ? 1 : 0.5 }}
                        className="w-full flex flex-row items-center rounded-lg bg-[#27282A] light:bg-[#EDF2FA]"
                        onPress={() => goToPage('context_length')}
                    >
                        <View className="flex flex-row gap-2 items-center">
                            <Note size={18} color={palette.icon} />
                            <Text className="text-white light:text-[#0E0F0F] text-lg">{t('workspace_settings.context_length.title')}</Text>
                        </View>
                        <View className="flex flex-1 flex-row gap-2 items-center justify-between">
                            <Text numberOfLines={1} ellipsizeMode="tail" style={{ color: palette.textSecondary }} className="text-lg flex-1 text-right">
                                {contextLengthApplies
                                    ? workspace?.contextLength || Workspace.defaultContextLength
                                    : t('workspace_settings.context_length.provider_managed')}
                            </Text>
                            {contextLengthApplies && <CaretRight size={18} color={palette.icon} />}
                        </View>
                    </TouchableOpacity>
                    <Text style={{ color: palette.textSecondary }} className="text-xs">
                        {contextLengthApplies
                            ? t('workspace_settings.context_length.description')
                            : t('workspace_settings.context_length.disabled_description')}
                    </Text>
                </View>

                {/* Max Tool Calls */}
                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">{t('workspace_settings.max_tool_calls.title')}</Text>
                    <TouchableOpacity style={{ padding: 14, gap: 20 }} className="w-full flex flex-row items-center rounded-lg bg-[#27282A] light:bg-[#EDF2FA]" onPress={() => goToPage('max_tool_calls')}>
                        <View className="flex flex-row gap-2 items-center">
                            <Wrench size={18} color={palette.icon} />
                            <Text className="text-white light:text-[#0E0F0F] text-lg">{t('workspace_settings.max_tool_calls.label')}</Text>
                        </View>
                        <View className="flex flex-1 flex-row gap-2 items-center justify-between">
                            <Text numberOfLines={1} ellipsizeMode="tail" style={{ color: palette.textSecondary }} className="text-lg flex-1 text-right">
                                {workspace?.maxToolCalls === 0
                                    ? t('workspace_settings.max_tool_calls.no_limit')
                                    : workspace?.maxToolCalls ?? t('common.default')}
                            </Text>
                            <CaretRight size={18} color={palette.icon} />
                        </View>
                    </TouchableOpacity>
                    <Text style={{ color: palette.textSecondary }} className="text-xs">
                        {t('workspace_settings.max_tool_calls.description')}
                    </Text>
                </View>

                {/* Vector Count */}
                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">{t('workspace_settings.vectors.section')}</Text>
                    <TouchableOpacity style={{ padding: 14, gap: 20 }} className="w-full flex flex-row items-center rounded-lg bg-[#27282A] light:bg-[#EDF2FA]" onPress={askToResetVectorsForWorkspace}>
                        <View className="flex flex-row gap-2 items-center">
                            <Binary size={18} color={palette.icon} />
                            <Text className="text-white light:text-[#0E0F0F] text-lg">{t('workspace_settings.vectors.count')}</Text>
                        </View>
                        <View className="flex flex-1 flex-row gap-2 items-center justify-between">
                            <Text numberOfLines={1} ellipsizeMode="tail" style={{ color: palette.textSecondary }} className="text-lg flex-1 text-right">
                                {vectorCount}
                            </Text>
                        </View>
                    </TouchableOpacity>
                    <Text style={{ color: palette.textSecondary }} className="text-xs">
                        {t('workspace_settings.vectors.description')}
                    </Text>
                </View>


                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <TouchableOpacity
                        onPress={askToDeleteWorkspace}
                        style={{ backgroundColor: palette.dangerSurface, }} className='flex flex-row items-center justify-center rounded-lg p-4 mb-4'>
                        <Text style={{ color: palette.danger }} className='text-lg font-medium'>{t('workspace_settings.delete.button')}</Text>
                    </TouchableOpacity>
                </View>


            </ScrollView>
        </SafeView >
    );
}

export function LoadingView() {
    const { t } = useTranslation();
    const palette = usePalette();
    const insets = useSafeAreaInsets();
    return (
        <SafeView scrollable={false} safeAreaClassNames="pt-[21px] bg-[#1B1B1E] light:bg-white">
            <View style={{ paddingHorizontal: 30, paddingTop: insets.top, paddingBottom: 20 }} className="w-full flex items-center justify-center">
                <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('common.settings')}</Text>
            </View>
            <View className="flex h-[80vh] justify-center items-center">
                <ActivityIndicator size="large" color={palette.text} />
            </View>
        </SafeView>
    );
}

export function ErrorView({ title, error }: { title: string, error: any }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    return (
        <SafeView scrollable={false} safeAreaClassNames="pt-[21px] bg-[#1B1B1E] light:bg-white">
            <View style={{ paddingHorizontal: 30, paddingTop: insets.top, paddingBottom: 20 }} className="w-full flex items-center justify-center">
                <Text className="text-white light:text-[#0E0F0F] text-lg font-medium">{t('common.settings')}</Text>
            </View>
            <View className="flex h-[80vh] justify-center items-center">
                <Text className="text-red-500 light:text-[#D92D20]">{title}</Text>
                <Text className="text-red-500 light:text-[#D92D20]">{error?.message || t('common.unknown_error')}</Text>
            </View>
        </SafeView>
    );
}