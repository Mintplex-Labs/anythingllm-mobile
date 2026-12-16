import { useEffect, useRef } from 'react';
import { DeviceEventEmitter } from 'react-native';
import AwaitableAlert from '@/components/AwaitableAlert';
import i18n from '@/i18n';
import { showToast } from '@/utils/Notification';
import { WidgetsNative } from '@/utils/Widgets/native';
import { deleteWidgetThread } from '@/utils/Widgets/thread';
import { WIDGETS_CHANGED_EVENT, type WidgetRecord } from '@/utils/Widgets/types';

/**
 * Asks, then deletes the widget and its edit thread. Resolves true when it was deleted. Errors are
 * shown as a toast with native's message.
 */
export async function confirmAndDeleteWidget(record: Pick<WidgetRecord, 'id' | 'threadSlug'>): Promise<boolean> {
    const confirmed = await AwaitableAlert(
        i18n.t('widgets.manager.delete_title'),
        i18n.t('widgets.manager.delete_message'),
        { text: i18n.t('common.cancel'), style: 'cancel' },
        { text: i18n.t('common.delete'), style: 'destructive' },
    );
    if (!confirmed) return false;
    try {
        await WidgetsNative.remove(record.id);
    } catch (error: any) {
        showToast(error?.message || i18n.t('widgets.manager.delete_failed'), 'long');
        return false;
    }
    // The widget is gone either way; a thread left behind is only clutter, so do not fail the delete on it.
    await deleteWidgetThread(record.threadSlug).catch((error) => console.log('[Widgets] could not delete the edit thread', error));
    showToast(i18n.t('widgets.manager.deleted'));
    return true;
}

/** Runs a full refresh and reports the outcome as a toast. */
export async function refreshWidget(id: string): Promise<WidgetRecord | null> {
    try {
        const record = await WidgetsNative.refresh(id);
        showToast(record.lastError ? record.lastError : i18n.t('widgets.manager.refreshed'), record.lastError ? 'long' : 'short');
        return record;
    } catch (error: any) {
        showToast(error?.message || i18n.t('widgets.manager.refresh_failed'), 'long');
        return null;
    }
}

/**
 * Asks Android to pin the widget. 'unsupported' when the launcher cannot pin from apps or did not
 * show its dialog, so the caller can explain the manual route.
 */
export async function pinWidget(id: string, size: WidgetRecord['defaultSize']): Promise<'shown' | 'unsupported' | 'failed'> {
    try {
        if (!(await WidgetsNative.isPinSupported())) return 'unsupported';
        return (await WidgetsNative.pin(id, size)) ? 'shown' : 'unsupported';
    } catch (error: any) {
        showToast(error?.message || i18n.t('widgets.edit.pin_failed'), 'long');
        return 'failed';
    }
}

/**
 * Calls `onChange` with the changed widget's id when native reports a widget changed (no id: it may
 * be any of them). With `widgetId`, only for that widget; an event without an id counts for it too.
 */
export function useWidgetsChanged(onChange: (changedId: string | null) => void, widgetId?: string | null) {
    const callback = useRef(onChange);
    callback.current = onChange;
    useEffect(() => {
        const subscription = DeviceEventEmitter.addListener(WIDGETS_CHANGED_EVENT, (event?: { id?: string }) => {
            if (widgetId && event?.id && event.id !== widgetId) return;
            callback.current(event?.id ?? null);
        });
        return () => subscription.remove();
    }, [widgetId]);
}
