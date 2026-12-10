import { Image, ImageBackground, Text, TouchableOpacity, useWindowDimensions, View } from "react-native";
import SafeView from "@/components/SafeView";
import uiStore from "@/store/UIStore";
import { useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import useHighjackBackButtonPress from "@/hooks/useHighjackBackButtonPress";
import { PATHS } from "@/utils/paths";
import React from "react";
import { showToast } from "@/utils/Notification";
import { useTranslation } from "react-i18next";
import usePalette, { useIsLightMode } from "@/hooks/usePalette";
import useWideLayout from "@/hooks/useWideLayout";

const WELCOME_ART = require("@/assets/onboarding/welcome.png");
const WELCOME_ART_SIZE = Image.resolveAssetSource(WELCOME_ART);
const WELCOME_ART_RATIO = WELCOME_ART_SIZE.width / WELCOME_ART_SIZE.height;
/** Wide windows: the widest the two-column hero (text beside the art) gets. */
const HERO_MAX_WIDTH = 1040;

export default function OnboardingWelcome() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const isLight = useIsLightMode();
  const { width: screenWidth } = useWindowDimensions();
  const { isWide, windowHeight } = useWideLayout();
  const imageWidth = Math.min(screenWidth * 0.85, 350);
  // Wide windows are landscape and short: the art is sized from the window height and sits beside the text.
  const heroArtHeight = Math.min(windowHeight * 0.7, 560);
  const heroArtWidth = heroArtHeight * WELCOME_ART_RATIO;
  const handleGetStarted = () => {
    uiStore.setToStorage('onboarding_welcome_completed', true);
    navigation.navigate(PATHS.onboarding.model_selection as never);
  };
  useHighjackBackButtonPress(() => { showToast(t('onboarding.welcome.back_blocked'), 'short'); return true; });

  return (
    <React.Fragment>
      <ImageBackground
        source={require("@/assets/onboarding/bg-blobs.png")}
        style={{ backgroundColor: palette.bg, position: "absolute", top: 0, left: 0, width: "100%", height: "100%" }}
      />
      {isWide ? (
        // Two columns fill a landscape window: the wordmark, blurb and button on the left, the art on the right.
        // It scrolls, so a short window never cuts off the button.
        <SafeView
          safeAreaClassNames="bg-transparent"
          containerClassNames="grow justify-center"
          containerStyle={{ paddingBottom: insets.bottom, paddingTop: insets.top + 20, paddingHorizontal: 48 }}
        >
          <View className="flex flex-row items-center justify-between w-full self-center" style={{ maxWidth: HERO_MAX_WIDTH, gap: 48 }}>
            <View className="flex flex-col items-start flex-1" style={{ maxWidth: 460, gap: 28 }}>
              <View className="flex flex-col items-start gap-y-3">
                <Text className="text-[#B2DDFF] light:text-[#0284C7] text-2xl">{t('onboarding.welcome.title')}</Text>
                <Image source={require("@/assets/logo/anything-llm.png")} resizeMode="contain" style={{ width: 330, height: 48, tintColor: isLight ? palette.icon : undefined }} />
              </View>
              <Text className="text-white light:text-[#0E0F0F] text-xl" style={{ lineHeight: 30 }}>
                {t('onboarding.welcome.description')}
              </Text>
              <TouchableOpacity
                onPress={handleGetStarted}
                className="flex bg-[--cta-light-blue] rounded-md p-4"
                style={{ minWidth: 280 }}
              >
                <Text className="text-[--dark] light:text-[#0E0F0F] font-bold text-center text-lg">{t('onboarding.welcome.get_started')}</Text>
              </TouchableOpacity>
            </View>
            <Image
              source={WELCOME_ART}
              resizeMode="contain"
              style={{ width: heroArtWidth, height: heroArtHeight, tintColor: isLight ? palette.icon : undefined }}
            />
          </View>
        </SafeView>
      ) : (
      <SafeView
        scrollable={false}
        safeAreaClassNames="bg-transparent"
        containerClassNames="my-auto"
        containerStyle={{ paddingBottom: insets.bottom, paddingTop: insets.top + 20 }}
      >
        <View className="flex flex-col h-full justify-between py-4">
          <View className="flex flex-col justify-center items-center gap-y-2">
            <Text className="text-[#B2DDFF] light:text-[#0284C7] text-xl">{t('onboarding.welcome.title')}</Text>
            <Image source={require("@/assets/logo/anything-llm.png")} resizeMode="contain" style={{ width: 220, height: 32, tintColor: isLight ? palette.icon : undefined }} />
          </View>
          <Image
            source={WELCOME_ART}
            resizeMode="contain"
            style={{ width: imageWidth, maxHeight: '60%', alignSelf: 'center', marginVertical: 16, tintColor: isLight ? palette.icon : undefined }}
          />
          <View className="flex max-w-[75%] mx-auto">
            <Text className="text-white light:text-[#0E0F0F] text-regular text-center">
              {t('onboarding.welcome.description')}
            </Text>
          </View>

          <TouchableOpacity
            onPress={handleGetStarted}
            className="flex w-full bg-[--cta-light-blue] rounded-md p-4 text-center max-w-[85%] mx-auto"
          >
            <Text className="text-[--dark] light:text-[#0E0F0F] font-bold text-center">{t('onboarding.welcome.get_started')}</Text>
          </TouchableOpacity>
        </View>
      </SafeView>
      )}
    </React.Fragment>
  );
};