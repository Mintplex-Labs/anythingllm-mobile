import React, { useState } from "react";
import { ActivityIndicator, Image, ImageBackground, Text, TouchableOpacity, View } from "react-native";
import SafeView from "@/components/SafeView";
import ProgressBars from "@/components/Onboarding/ProgressBars";
import uiStore from "@/store/UIStore";
import { PATHS } from "@/utils/paths";
import { useNavigation } from "@react-navigation/native";
import useLlmPreference from "@/hooks/useLLMPreference";
import { FileDashed, Sparkle } from "phosphor-react-native";
import Workspace from "@/database/models/Workspace";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Telemetry from "@/utils/Telemetry";
import ToolReranker from "@/utils/ToolsManager/toolReranker";
import { useTranslation } from "react-i18next";
import usePalette, { useIsLightMode } from "@/hooks/usePalette";
import useWideLayout from "@/hooks/useWideLayout";
import useOnboardingColumn from "@/components/Onboarding/useOnboardingColumn";

export default function DataHandling() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const { isLoading } = useLlmPreference();
  const [isOnboarding, setIsOnboarding] = useState(false);
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const { isWide } = useWideLayout();
  const column = useOnboardingColumn();

  const onContinue = async () => {
    setIsOnboarding(true);
    async function onboardingTasks() {
      const workspace = await Workspace.create({ name: t('onboarding.data_handling.default_workspace_name') });
      return workspace;
    }
    async function waitAtLeast(ms: number) {
      return new Promise(resolve => setTimeout(resolve, ms));
    }

    // Pre-download the reranker model in the background (fire-and-forget, ~22.6 MB on WiFi)
    new ToolReranker().downloadModel({ silent: true }).catch(() => {});

    // Wait at least 3 seconds on this page just for the user to see the progress
    const [workspace] = await Promise.all([
      onboardingTasks(),
      waitAtLeast(3000),
    ]);

    uiStore.setToStorage('onboarding_data_handling_completed', true);
    uiStore.emitGlobalEvent(uiStore.globalEvents.ONBOARDING_COMPLETED);
    Telemetry.logEvent(Telemetry.CUSTOM_EVENTS.ONBOARDING.COMPLETED);
    console.log(`Navigating to workspace chat: ${workspace.slug} / ${workspace.threads[0].slug}`);
    // @ts-ignore-next-line
    navigation.navigate(PATHS.workspace_chat, { wsSlug: workspace.slug, threadSlug: workspace.threads[0].slug });
  }

  if (isLoading) {
    return (
      <SafeView scrollable={false} containerClassNames='flex h-[100vh] justify-center items-center'>
        <ActivityIndicator size="large" animating={true} color={palette.icon} />
      </SafeView>
    )
  }

  if (isOnboarding) {
    return (
      <React.Fragment>
        <ImageBackground
          source={require("@/assets/onboarding/bg-blobs.png")}
          style={{ backgroundColor: palette.bg, position: "absolute", top: 0, left: 0, width: "100%", height: "100%", zIndex: 0 }}
        />

        <SafeView scrollable={false} safeAreaClassNames="bg-transparent" containerClassNames="h-full z-[1]" containerStyle={{ paddingTop: insets.top + 20 }}>
          <View className="flex flex-col gap-y-1 items-center my-auto">
            {/* A fixed width on wide windows, where 70vw would blow the logo up to several times its phone size */}
            <Image source={require('@/assets/logo/anything-llm.png')} resizeMode="contain" className={isWide ? "w-[280px]" : "w-[70vw]"} style={{ tintColor: isLight ? palette.icon : undefined }} />
            <View className="flex flex-row gap-x-2 items-center -mt-8">
              <ActivityIndicator size="small" animating={true} color={palette.icon} />
              <Text className="text-white light:text-[#0E0F0F] text-xl text-center animate-pulse">{t('onboarding.data_handling.setting_up')}</Text>
            </View>
          </View>
        </SafeView >
      </React.Fragment>
    )
  }

  return (
    <React.Fragment>
      <ImageBackground
        source={require("@/assets/onboarding/bg-blobs.png")}
        style={{ backgroundColor: palette.bg, position: "absolute", top: 0, left: 0, width: "100%", height: "100%", zIndex: 0 }}
      />

      <SafeView safeAreaClassNames="bg-transparent" containerClassNames="grow z-[1]" containerStyle={{ paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20, ...column }}>
        <View className="flex flex-col grow justify-between gap-y-8">
          <ProgressBars numberOfBars={3} activeBar={3} />

          <React.Fragment>
            <View className="flex flex-col gap-y-4 justify-center items-center">
              <Text className="text-white light:text-[#0E0F0F] text-4xl font-bold text-center">{t('onboarding.data_handling.title')}</Text>
              <Text className="text-white/60 light:text-[#6F6F71] text-xl text-center">
                {t('onboarding.data_handling.description')}
              </Text>
            </View>

            <View className="flex flex-col gap-y-4 items-center">
              <PrivacyItem
                name={t('onboarding.data_handling.local_chats_title')}
                description={t('onboarding.data_handling.local_chats_description')}
                image={<Image source={require('@/assets/logo/anything-llm-infinity.png')} className="w-[34px] h-[34px]" style={{ tintColor: isLight ? palette.icon : undefined }} resizeMode="contain" />}
              />
              <PrivacyItem
                name={t('onboarding.data_handling.embedding_title')}
                description={t('onboarding.data_handling.embedding_description')}
                Icon={<FileDashed size={34} color={palette.icon} />}
              />
              <PrivacyItem
                name={t('onboarding.data_handling.agents_title')}
                description={t('onboarding.data_handling.agents_description')}
                Icon={<Sparkle size={34} color={palette.icon} />}
              />
            </View>

            <View className="flex flex-row gap-x-4 items-center justify-between">
              <TouchableOpacity onPress={onContinue} className="w-full bg-[--cta-light-blue] rounded-lg px-4 py-2 flex flex-row items-center justify-center">
                <Text className="text-black text-xl">{t('onboarding.data_handling.experience')}</Text>
              </TouchableOpacity>
            </View>
          </React.Fragment>
        </View>
      </SafeView>
    </React.Fragment >
  );
};

function PrivacyItem({ name, description, image, Icon }: { name: string, description: string, image?: any, Icon?: React.ReactNode }) {
  return (
    <TouchableOpacity
      activeOpacity={0.8}
      style={{ width: '90%', maxWidth: 380, maxHeight: 82, padding: 10, }}
      className={`flex flex-row rounded-lg gap-x-4 items-center`}
      disabled={true}
    >
      <View style={{ width: 48, height: 48 }} className="shrink-0 grow-0 rounded-lg flex items-center justify-center">
        {image && image}
        {Icon && Icon}
      </View>
      <View className="flex flex-col gap-y-1 max-w-[80%] word-break-all">
        <Text className="text-white light:text-[#0E0F0F] text-xl font-bold word-break-all">{name}</Text>
        <Text className="text-white/60 light:text-[#6F6F71] text-sm">{description}</Text>
      </View>
    </TouchableOpacity>
  )
}
