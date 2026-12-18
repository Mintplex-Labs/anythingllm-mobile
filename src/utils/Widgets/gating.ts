import { useEffect, useState } from 'react';
import uiStore from '@/store/UIStore';
import { isOnDeviceProviderName } from '@/utils/ToolsManager/providerGuards';
import { widgetsPlatformSupported } from './native';

export type WidgetsBlockedReason = null | 'unsupported' | 'no_provider' | 'on_device_provider';

/**
 * Widget scripts are written by the model, and the on-device model is too small to write and fix
 * them reliably, so widgets need an external (cloud or self-hosted) provider. The home screen side
 * needs Android 14+.
 */
function blockedReasonFor(provider?: string | null): WidgetsBlockedReason {
    if (!widgetsPlatformSupported) return 'unsupported';
    if (!provider || provider === 'unknown') return 'no_provider';
    if (isOnDeviceProviderName(provider)) return 'on_device_provider';
    return null;
}

/** Why widgets cannot be built right now with the saved LLM preference, or null when they can. */
export async function getWidgetsBlockedReason(): Promise<WidgetsBlockedReason> {
    if (!widgetsPlatformSupported) return 'unsupported';
    const preferences = await uiStore.getFromStorage('llmPreference', { provider: 'unknown', config: {} });
    return blockedReasonFor(preferences?.provider);
}

/** `getWidgetsBlockedReason`, kept in sync with provider changes made in settings. */
export function useWidgetsBlockedReason(): WidgetsBlockedReason {
    const [blocked, setBlocked] = useState<WidgetsBlockedReason>(widgetsPlatformSupported ? null : 'unsupported');

    useEffect(() => {
        if (!widgetsPlatformSupported) return;
        let cancelled = false;
        const evaluate = (provider?: string) => {
            if (!cancelled) setBlocked(blockedReasonFor(provider));
        };
        uiStore.getFromStorage('llmPreference', { provider: 'unknown', config: {} }).then((preferences) => evaluate(preferences?.provider));
        const listener = uiStore.emitter.addListener('llmPreference', (event: { details?: { provider?: string } }) => evaluate(event?.details?.provider));
        return () => {
            cancelled = true;
            listener.remove();
        };
    }, []);

    return blocked;
}
