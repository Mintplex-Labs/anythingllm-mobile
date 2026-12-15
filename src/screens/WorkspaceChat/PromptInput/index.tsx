import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  TouchableOpacity,
  Animated,
  BackHandler,
  Keyboard,
  Text,
  View,
} from "react-native";
import { BottomSheetModal, BottomSheetTextInput } from "@gorhom/bottom-sheet";
import { ArrowsInSimple, ArrowsOutSimple } from "phosphor-react-native";
import useWideLayout, { CHAT_MAX_WIDTH, useSheetFrame } from "@/hooks/useWideLayout";
import ActionMenu, { ACTION_MENU_HEIGHT } from "./Actions";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AttachmentInterface,
  ChatWindowAttachmentsContainer,
} from "@/hooks/useAttachments";
import {
  useBottomSheet,
  BOTTOM_SHEET_NAMES,
} from "@/contexts/BottomSheetContext";
import { useDrawerStatus } from "@react-navigation/drawer";
import useKeyboardHeight from "@/hooks/useKeyboardHeight";
import { PATHS } from "@/utils/paths";
import useRouteObserver from "@/hooks/useRouteObserver";
import { useChatHandlerContext } from "@/hooks/useChatHandler/index";
import useLlmPreference from "@/hooks/useLLMPreference";
import useSpeechToText from "@/hooks/useSpeechToText";
import { useTranslation } from "react-i18next";
import { useNavigation } from "@react-navigation/native";
import { ATTENTION_YELLOW, CTA_BLUE } from "@/utils/theme";
import usePalette, { useIsLightMode } from "@/hooks/usePalette";

/** Height of the "another chat is replying" notice between the input and the action menu */
const REPLYING_ELSEWHERE_HEIGHT = 28;
/** Wide layout: space kept under the action row where the system reserves none (a desktop window has no gesture bar). */
const WIDE_MIN_BOTTOM_GAP = 5;
const defaultPadding = [0, 0, 32]; // top padding for snap points
export const snapPointsDefault = ["22%", "60%", "100%"];

interface PromptInputProps {
  attachmentHandler: AttachmentInterface;
}

export default function PromptInput({ attachmentHandler }: PromptInputProps) {
  const { t } = useTranslation();
  const chatHandler = useChatHandlerContext();
  const { llmPreferences } = useLlmPreference();
  const insets = useSafeAreaInsets();
  const { currentRoute } = useRouteObserver();
  const keyboardHeight = useKeyboardHeight();
  const { isWide, windowHeight } = useWideLayout();
  // In the wide layout the sheet is a composer under the chat column, clear of the sidebar.
  const sheetFrame = useSheetFrame(CHAT_MAX_WIDTH);
  // The wide layout's sidebar is a permanent drawer that never covers the chat, so it counts as closed.
  const slideOverStatus = useDrawerStatus();
  const drawerStatus = isWide ? "closed" : slideOverStatus;
  const bottomSheetRef = useRef<BottomSheetModal>(null);
  const { registerSheet, presentSheet, activeSheet } = useBottomSheet();
  const paddingAnim = useRef(new Animated.Value(defaultPadding[0])).current;
  const snapPoints = useMemo(() => snapPointsDefault, []);
  const inputRef = useRef<View>(null);
  const navigation = useNavigation();
  const replyingElsewhere = chatHandler.replyingElsewhere;
  const isReplyingElsewhere = !!replyingElsewhere;
  const palette = usePalette();
  const isLight = useIsLightMode();
  const replyingElsewhereColor = replyingElsewhere?.awaitingApproval
    ? (isLight ? palette.warning : ATTENTION_YELLOW)
    : (isLight ? palette.accent : CTA_BLUE);

  /** Open the thread whose reply is holding the send button, the way the drawer switches threads */
  const goToReplyingThread = useCallback(() => {
    if (!replyingElsewhere) return;
    navigation.reset({
      index: 0,
      // @ts-ignore
      routes: [{ name: PATHS.workspace_chat, params: { wsSlug: replyingElsewhere.workspaceSlug, threadSlug: replyingElsewhere.threadSlug } }],
    });
  }, [navigation, replyingElsewhere]);

  const [sheetIndex, setSheetIndex] = useState(0);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  // The wide layout's composer keeps its size while typing and sits on top of a docked keyboard instead.
  // A hardware or floating keyboard reports no height, which leaves it at the bottom of the window.
  const sheetStyle = useMemo(
    () => (sheetFrame && keyboardHeight > 0 && !isFullScreen ? { ...sheetFrame, marginTop: -keyboardHeight } : sheetFrame),
    [sheetFrame, keyboardHeight, isFullScreen],
  );

  const speechToText = useSpeechToText(
    useCallback((text: string) => chatHandler.setPrompt(text), [chatHandler]),
  );

  const hasModelSelected = useMemo(() => {
    return !!llmPreferences?.config?.model;
  }, [llmPreferences]);

  const handleSheetChanges = useCallback(
    (index: number) => {
      switch (index) {
        case -1:
          bottomSheetRef.current?.snapToIndex(0);
          setIsFullScreen(false);
          break;
        case 2:
          bottomSheetRef.current?.snapToIndex(snapPoints.length - 1);
          setIsFullScreen(true);
          break;
        default:
          setIsFullScreen(false);
          break;
      }

      setSheetIndex(index);
      Animated.timing(paddingAnim, {
        toValue: defaultPadding[index] ?? defaultPadding[0],
        duration: 150,
        delay: 0,
        useNativeDriver: false,
      }).start();
    },
    [presentSheet],
  );

  const HandleComponent = () => {
    function handleExpand() {
      const nextState = !isFullScreen;
      setIsFullScreen(nextState);
      // if we are going to the full screen, then we need to snap to the last index
      // Otherwise, change nothing about the behavior and lay the keyboard out
      if (nextState) bottomSheetRef.current?.snapToIndex(snapPoints.length - 1);
      else bottomSheetRef.current?.snapToIndex(0);

      // if we are going to the closed state, then we need to dismiss the keyboard
      if (!nextState) Keyboard.dismiss();
    }

    const icon = !isFullScreen ? (
      <ArrowsOutSimple size={20} color={palette.icon} />
    ) : (
      <ArrowsInSimple size={20} color={palette.icon} />
    );
    return (
      <Animated.View
        style={{
          top: paddingAnim,
          width: 40,
          position: "absolute",
          right: 10,
        }}
        className="p-4">
        <TouchableOpacity onPress={handleExpand}>{icon}</TouchableOpacity>
      </Animated.View>
    );
  };

  const inputHeight = useMemo(() => {
    let currentSnapPoint = parseInt(snapPoints[sheetIndex]) / 100;
    if (isNaN(currentSnapPoint))
      currentSnapPoint = parseInt(snapPoints[0]) / 100;

    const actionMenuHeight = isFullScreen
      ? ACTION_MENU_HEIGHT * 2
      : ACTION_MENU_HEIGHT;
    return (
      windowHeight * currentSnapPoint -
      (isWide ? Math.max(insets.bottom, WIDE_MIN_BOTTOM_GAP) : insets.bottom) -
      actionMenuHeight -
      (isReplyingElsewhere ? REPLYING_ELSEWHERE_HEIGHT : 0) -
      // The wide layout's sheet rides above the keyboard at its own size; only a sheet that grew
      // into the keyboard's space (phones, or full screen) gives that space up.
      (isWide && !isFullScreen ? 0 : keyboardHeight)
    );
  }, [sheetIndex, keyboardHeight, isReplyingElsewhere, windowHeight, isWide, isFullScreen, insets.bottom]);

  // Leave the text and cursor to the native input while the user types.
  // IME keyboards (Japanese, Korean, Chinese, etc.) edit a composing region in
  // place. JS must not set the selection (GH #30), and it must not hand typed
  // text back either: on Android every change to the input's text prop
  // rewrites the whole field, which breaks Hangul composition and throws the
  // caret left (GH #166). So `inputText` changes only when the prompt changes
  // from outside the keyboard: sending clears it, dictation fills it.
  const textInputRef =
    useRef<React.ComponentRef<typeof BottomSheetTextInput>>(null);
  const [inputText, setInputText] = useState(chatHandler.prompt);
  const typedText = useRef(chatHandler.prompt);
  const pendingInputText = useRef<string | null>(null);

  // Switching to or from italics makes Android redraw the field from `inputText`, which does not follow
  // typing: text the user had deleted came back. Catch it up in the same render as the style change.
  const { isListening } = speechToText;
  const [wasListening, setWasListening] = useState(isListening);
  if (isListening !== wasListening) {
    setWasListening(isListening);
    setInputText(typedText.current);
  }

  const handleTextInputChange = useCallback(
    (text: string) => {
      typedText.current = text;
      chatHandler.setPrompt(text);
    },
    [chatHandler],
  );

  useEffect(() => {
    const next = chatHandler.prompt;
    if (next === typedText.current) return;
    typedText.current = next;
    if (next !== inputText) {
      setInputText(next);
    } else if (next === "") {
      // The prop is already "" (the user typed since), so it would not reach
      // native again. Clear the field directly.
      textInputRef.current?.clear();
    } else {
      // Same, with text: blank the prop for one render, then set it.
      pendingInputText.current = next;
      setInputText("");
    }
  }, [chatHandler.prompt]);

  useEffect(() => {
    if (pendingInputText.current === null) return;
    setInputText(pendingInputText.current);
    pendingInputText.current = null;
  }, [inputText]);

  useEffect(() => {
    registerSheet(BOTTOM_SHEET_NAMES.PRIMARY_PROMPT_INPUT, bottomSheetRef);
  }, [registerSheet]);

  // Always present the prompt input on mount when:
  // - the drawer is closed
  // - the active sheet is null
  // - the bottom sheet ref exists
  // - the current route is the workspace chat route
  // then watch for changes to the active sheet
  useEffect(() => {
    if (
      drawerStatus === "closed" &&
      (activeSheet === null ||
        activeSheet === BOTTOM_SHEET_NAMES.PRIMARY_PROMPT_INPUT) &&
      !!bottomSheetRef.current &&
      currentRoute === PATHS.workspace_chat
    )
      presentSheet(BOTTOM_SHEET_NAMES.PRIMARY_PROMPT_INPUT, true);
  }, [activeSheet, currentRoute]);

  // The prompt input is never closed, so the back button shrinks it from full screen instead. It also
  // does nothing while the input is focused, to prevent page navigation.
  useEffect(() => {
    const backHandler = BackHandler.addEventListener("hardwareBackPress", () => {
      if (isFullScreen) {
        bottomSheetRef.current?.snapToIndex(0);
        Keyboard.dismiss();
        return true;
      }
      return isInputFocused;
    });
    return () => backHandler.remove();
  }, [isInputFocused, isFullScreen]);

  // Handle the keyboard dismissing while in the half-open state
  useEffect(() => {
    // If the keyboard is in the half-open state, then we need to snap to the closed state
    // when the keyboard is dismissed by the user
    const keyboardDidHideListener = Keyboard.addListener(
      "keyboardDidHide",
      () => {
        if (sheetIndex === 1) bottomSheetRef.current?.snapToIndex(0);
      },
    );
    return () => keyboardDidHideListener.remove();
  }, [sheetIndex]);

  return (
    <>
      {sheetIndex === 0 && (
        <ChatWindowAttachmentsContainer attachmentHandler={attachmentHandler} />
      )}
      <BottomSheetModal
        ref={bottomSheetRef}
        style={sheetStyle}
        index={0}
        snapPoints={snapPoints}
        // Phones grow the sheet to its tallest size while a keyboard is up. The wide layout keeps the composer
        // as it is: with these two the library leaves the sheet alone, and its style lifts it above the keyboard.
        keyboardBehavior={isWide ? "interactive" : "extend"}
        android_keyboardInputMode={isWide ? "adjustResize" : "adjustPan"}
        enableDynamicSizing={false}
        enablePanDownToClose={false}
        onChange={handleSheetChanges}
        handleComponent={HandleComponent}
        backgroundStyle={{
          backgroundColor: palette.surface,
          borderTopLeftRadius: 30,
          borderTopRightRadius: 30,
          // The light surface is close to the white screen, so it needs an edge
          borderWidth: isLight ? 1 : 0,
          borderColor: palette.border,
        }}>
        <Animated.View
          key="primaryPromptInputContainer"
          ref={inputRef}
          style={{ paddingTop: paddingAnim }}
          className={"flex flex-col justify-between"}>
          <BottomSheetTextInput
            key="primaryPromptInput"
            ref={textInputRef}
            keyboardType="default"
            multiline={true}
            placeholder={
              hasModelSelected
                ? t("chat.prompt_input.placeholder")
                : t("chat.prompt_input.select_model_first")
            }
            placeholderTextColor={palette.placeholder}
            className="text-white light:text-[#0E0F0F] text-lg"
            editable={hasModelSelected}
            onFocus={() => {
              if (!hasModelSelected) {
                presentSheet(BOTTOM_SHEET_NAMES.MODEL_CHIP_SELECTION);
                return;
              }
              // Phones grow the sheet for typing. The wide layout keeps a compact composer: a hardware
              // keyboard needs no room made for it, and a soft one lifts the sheet as it is.
              if (sheetIndex === 0 && !isWide) bottomSheetRef.current?.snapToIndex(1);
              setIsInputFocused(true);
            }}
            onBlur={() => {
              setIsInputFocused(false);
              bottomSheetRef.current?.snapToIndex(0);
              Keyboard.dismiss();
            }}
            defaultValue={inputText}
            onChangeText={handleTextInputChange}
            scrollEnabled={true}
            style={{
              textAlignVertical: "top",
              height: inputHeight,
              borderRadius: 16,
              paddingTop: 16,
              paddingHorizontal: 20,
              opacity: hasModelSelected ? 1 : 0.5,
              // Italicize while voice typing so the user can tell the text is
              // still being transcribed; revert once listening stops.
              fontStyle: speechToText.isListening ? "italic" : "normal",
            }}
          />
          {replyingElsewhere && (
            <TouchableOpacity
              onPress={goToReplyingThread}
              accessibilityRole="button"
              style={{ height: REPLYING_ELSEWHERE_HEIGHT, paddingHorizontal: 20 }}
              className="flex justify-center">
              <Text numberOfLines={1} className="text-sm" style={{ color: replyingElsewhereColor }}>
                {replyingElsewhere.awaitingApproval ? t("chat.prompt_input.approval_elsewhere") : t("chat.prompt_input.replying_elsewhere")}
              </Text>
            </TouchableOpacity>
          )}
          <ActionMenu
            isFullScreen={isFullScreen}
            sheetIndex={sheetIndex}
            attachmentHandler={attachmentHandler}
            chatHandler={chatHandler}
            speechToText={speechToText}
          />
        </Animated.View>
      </BottomSheetModal>
    </>
  );
}
