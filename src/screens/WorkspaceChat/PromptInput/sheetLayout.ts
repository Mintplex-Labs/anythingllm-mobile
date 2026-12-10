import { Animated } from "react-native";
import { ACTION_MENU_HEIGHT } from "./Actions";

/**
 * How the prompt input sheet lays itself out for a snap point. Android draws edge to edge, so the
 * full-screen snap only needs a fixed gap at the top.
 * @see sheetLayout.ios.ts
 */

const defaultPadding = [0, 0, 32]; // top padding for snap points
/** Wide layout: space kept under the action row where the system reserves none (a desktop window has no gesture bar). */
const WIDE_MIN_BOTTOM_GAP = 5;

/** Lay out once a snap has settled */
export const layoutOnSnapStart = false;

export function snapTopPadding(index: number, _lastIndex: number, _insetTop: number): number {
  return defaultPadding[index] ?? defaultPadding[0];
}

export function applyTopPadding(paddingAnim: Animated.Value, value: number) {
  Animated.timing(paddingAnim, {
    toValue: value,
    duration: 150,
    delay: 0,
    useNativeDriver: false,
  }).start();
}

export function promptInputHeight({
  windowHeight,
  snapPoint,
  isFullScreen,
  isWide,
  keyboardHeight,
  insetBottom,
  noticeHeight,
}: {
  windowHeight: number;
  snapPoint: number;
  topPadding: number;
  isFullScreen: boolean;
  isWide: boolean;
  keyboardHeight: number;
  insetBottom: number;
  /** Height of anything shown between the input and the action menu */
  noticeHeight: number;
}): number {
  const actionMenuHeight = isFullScreen
    ? ACTION_MENU_HEIGHT * 2
    : ACTION_MENU_HEIGHT;
  return (
    windowHeight * snapPoint -
    (isWide ? Math.max(insetBottom, WIDE_MIN_BOTTOM_GAP) : insetBottom) -
    actionMenuHeight -
    noticeHeight -
    // The wide layout's sheet rides above the keyboard at its own size; only a sheet that grew
    // into the keyboard's space (phones, or full screen) gives that space up.
    (isWide && !isFullScreen ? 0 : keyboardHeight)
  );
}

/**
 * The text stays uncontrolled - the native input owns it and reports changes. `inputText` only
 * changes when the prompt is set from outside the keyboard.
 */
export function promptTextProps(_prompt: string, inputText: string) {
  return { defaultValue: inputText };
}
