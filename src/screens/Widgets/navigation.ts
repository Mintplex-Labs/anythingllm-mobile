import { useEffect } from 'react';
import { AppState, DeviceEventEmitter } from 'react-native';
import { PATHS } from '@/utils/paths';
import { navigateWhenReady, navigationRef } from '@/utils/navigationRef';
import { WidgetsNative, widgetsPlatformSupported } from '@/utils/Widgets/native';
import { WIDGETS_OPEN_EVENT } from '@/utils/Widgets/types';

/** Params of the widget edit route. `nonce` makes each "new widget" open a fresh page. */
export type WidgetEditRouteParams = { widgetId?: string; nonce?: number } | undefined;

type ReturnRoute = { name: string; params?: object };

// The drawer goes "back" to its first route, not the previous one, so the edit page remembers
// where it was opened from (a chat, the widget manager, home) and returns there.
let returnRoute: ReturnRoute | null = null;

function rememberReturnRoute() {
    const route = navigationRef.getCurrentRoute();
    if (route && route.name !== PATHS.widget_edit) returnRoute = { name: route.name, params: route.params as object | undefined };
}

export function openWidgetEditor(widgetId?: string) {
    rememberReturnRoute();
    navigateWhenReady(PATHS.widget_edit, widgetId ? { widgetId } : { nonce: Date.now() });
}

/** Leaves the edit page for the screen it was opened from, or home. */
export function leaveWidgetEditor() {
    const target = returnRoute ?? { name: PATHS.home };
    navigateWhenReady(target.name, target.params);
}

/**
 * Opens a widget's edit page when its home screen widget asks for it: on a cold start and on resume
 * (the request is parked natively), and while the app is running (event). Also keeps track of the
 * screen to return to when the edit page is opened by any other path.
 */
export function useWidgetOpenNavigation() {
    useEffect(() => {
        const unsubscribeReady = navigationRef.addListener('ready', rememberReturnRoute);
        const unsubscribeState = navigationRef.addListener('state', rememberReturnRoute);
        const unsubscribeNavigation = () => {
            unsubscribeReady();
            unsubscribeState();
        };
        if (!widgetsPlatformSupported) return unsubscribeNavigation;

        const open = (id: unknown) => {
            if (typeof id === 'string' && id) openWidgetEditor(id);
        };
        const consumePending = () => {
            WidgetsNative.consumePendingOpen()
                .then(open)
                .catch((error) => console.log('[Widgets] could not read the pending open request', error));
        };

        consumePending();
        const appState = AppState.addEventListener('change', (state) => {
            if (state === 'active') consumePending();
        });
        // Native stores the id as well as emitting this, so read it through the same consuming
        // call as the resume path: whichever runs first opens the page and the other finds nothing.
        const openRequest = DeviceEventEmitter.addListener(WIDGETS_OPEN_EVENT, consumePending);
        return () => {
            unsubscribeNavigation();
            appState.remove();
            openRequest.remove();
        };
    }, []);
}
