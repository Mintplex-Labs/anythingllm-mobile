import { useContext, useMemo } from 'react';
import { useWindowDimensions, ViewStyle } from 'react-native';
import { DrawerStatusContext } from '@react-navigation/drawer';
import { NavigationRouteContext } from '@react-navigation/native';
import { PATHS } from '@/utils/paths';

/**
 * Window width (dp) from which the app uses its wide layout: the workspace sidebar stays on screen
 * and content sits in a centered column. Tablets in landscape, Chromebooks and desktop windows reach
 * it; phones and narrow windows keep the phone layout. Same threshold as Material's "expanded" class.
 */
export const WIDE_LAYOUT_MIN_WIDTH = 840;
/** Width of the always-visible workspace sidebar in the wide layout. */
export const SIDEBAR_WIDTH = 320;
/** Widest the chat column (messages and prompt input) gets in the wide layout. */
export const CHAT_MAX_WIDTH = 820;
/** Widest a settings or form page gets in the wide layout. */
export const PAGE_MAX_WIDTH = 720;
/** Widest a bottom sheet gets in the wide layout. */
export const SHEET_MAX_WIDTH = 640;

const ONBOARDING_ROUTES: string[] = Object.values(PATHS.onboarding);

export interface WideLayout {
  /** True when the window is wide enough for the sidebar + centered column layout. */
  isWide: boolean;
  windowWidth: number;
  windowHeight: number;
  /** Width the permanent sidebar takes from the window - 0 in the phone layout. */
  sidebarWidth: number;
  /** Width left for a screen, next to the sidebar. */
  contentWidth: number;
}

/**
 * The layout for the current window size. Follows rotation, split screen and desktop window resizing,
 * so read sizes from here (or useWindowDimensions) and never from a value captured at launch.
 */
export default function useWideLayout(): WideLayout {
  const { width, height } = useWindowDimensions();
  return useMemo(() => {
    const isWide = width >= WIDE_LAYOUT_MIN_WIDTH;
    const sidebarWidth = isWide ? SIDEBAR_WIDTH : 0;
    return { isWide, windowWidth: width, windowHeight: height, sidebarWidth, contentWidth: width - sidebarWidth };
  }, [width, height]);
}

/**
 * `style` for a BottomSheetModal. Sheets are drawn over the whole window, so in the wide layout this
 * centers the sheet at up to `maxWidth` in the area the screen occupies: next to the sidebar in the main
 * app, the whole window where there is no sidebar (onboarding, the assistant and quick action overlays).
 * Undefined in the phone layout, where sheets span the window.
 */
export function useSheetFrame(maxWidth: number = SHEET_MAX_WIDTH): ViewStyle | undefined {
  const { isWide, sidebarWidth, windowWidth } = useWideLayout();
  // Only screens of the drawer navigator sit beside the sidebar, and onboarding hides it.
  const insideDrawer = useContext(DrawerStatusContext) !== undefined;
  const route = useContext(NavigationRouteContext);
  const besideSidebar = insideDrawer && !(route && ONBOARDING_ROUTES.includes(route.name));
  return useMemo(() => {
    if (!isWide) return undefined;
    const left = besideSidebar ? sidebarWidth : 0;
    const gutter = Math.max(0, (windowWidth - left - maxWidth) / 2);
    return { marginLeft: left + gutter, marginRight: gutter };
  }, [isWide, sidebarWidth, windowWidth, maxWidth, besideSidebar]);
}
