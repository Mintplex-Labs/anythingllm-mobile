import { NativeModules, Platform } from 'react-native';
import {
    WIDGETS_MIN_ANDROID_API,
    type CreateWidgetInput,
    type UpdateWidgetInput,
    type ValidateWidgetInput,
    type WidgetAction,
    type WidgetCanvasImages,
    type WidgetCanvasNode,
    type WidgetColorToken,
    type WidgetPreviewResult,
    type WidgetRecord,
    type WidgetSize,
    type WidgetValidationResult,
} from './types';

/**
 * Raw shape of the Kotlin `WidgetsModule`. Objects cross the bridge as JSON strings so both sides
 * share one serialization path. Every method returns a promise.
 */
interface WidgetsNativeModule {
    isSupported(): Promise<boolean>;
    validate(inputJson: string): Promise<string>;
    create(inputJson: string): Promise<string>;
    update(id: string, patchJson: string): Promise<string>;
    get(id: string): Promise<string | null>;
    list(): Promise<string>;
    remove(id: string): Promise<void>;
    setHostApproved(id: string, host: string, approved: boolean): Promise<string>;
    setSecret(id: string, name: string, value: string): Promise<string>;
    clearSecret(id: string, name: string): Promise<string>;
    renderPreview(id: string, size: string, refresh: boolean): Promise<string>;
    runAction(id: string, actionJson: string, size: string): Promise<string>;
    refresh(id: string): Promise<string>;
    isPinSupported(): Promise<boolean>;
    pin(id: string, size: string): Promise<boolean>;
    consumePendingOpen(): Promise<string | null>;
    rasterizeCanvas(nodeJson: string, tokensJson: string, pixelRatio: number): Promise<string>;
}

const native: WidgetsNativeModule | undefined = NativeModules.WidgetsModule;

/** True only on Android 14+. Everything else in this file throws when this is false. */
export const widgetsPlatformSupported =
    Platform.OS === 'android' && Number(Platform.Version) >= WIDGETS_MIN_ANDROID_API && !!native;

function mod(): WidgetsNativeModule {
    if (!widgetsPlatformSupported || !native) throw new Error('Widgets are not supported on this device.');
    return native;
}

/**
 * Typed wrapper over the native widget runtime. Native rejects with a message meant to be shown
 * to the user or returned to the model, so callers can surface `error.message` directly.
 */
export const WidgetsNative = {
    /** Platform check plus whether the script engine is available on this device. */
    isSupported: async (): Promise<boolean> => (widgetsPlatformSupported ? mod().isSupported() : false),

    /** Dry-runs a script at all three sizes without saving anything. */
    validate: async (input: ValidateWidgetInput): Promise<WidgetValidationResult> =>
        JSON.parse(await mod().validate(JSON.stringify(input))),

    /** Validates then saves a new widget. Rejects when validation fails. */
    create: async (input: CreateWidgetInput): Promise<WidgetRecord> =>
        JSON.parse(await mod().create(JSON.stringify(input))),

    update: async (id: string, patch: UpdateWidgetInput): Promise<WidgetRecord> =>
        JSON.parse(await mod().update(id, JSON.stringify(patch))),

    get: async (id: string): Promise<WidgetRecord | null> => {
        const json = await mod().get(id);
        return json ? JSON.parse(json) : null;
    },

    list: async (): Promise<WidgetRecord[]> => JSON.parse(await mod().list()),

    /** Deletes the widget, its state and its secrets. Pinned copies show a "removed" card. */
    remove: (id: string): Promise<void> => mod().remove(id),

    setHostApproved: async (id: string, host: string, approved: boolean): Promise<WidgetRecord> =>
        JSON.parse(await mod().setHostApproved(id, host, approved)),

    /** Stores a secret value. It cannot be read back; only `isSet` is exposed. */
    setSecret: async (id: string, name: string, value: string): Promise<WidgetRecord> =>
        JSON.parse(await mod().setSecret(id, name, value)),

    clearSecret: async (id: string, name: string): Promise<WidgetRecord> =>
        JSON.parse(await mod().clearSecret(id, name)),

    /**
     * Renders the widget at a size for the in-app preview. With `refresh` the script's load()
     * requests run first; without it the last fetched data is reused.
     */
    renderPreview: async (id: string, size: WidgetSize, refresh = false): Promise<WidgetPreviewResult> =>
        JSON.parse(await mod().renderPreview(id, size, refresh)),

    /** Runs a button action against the real saved state, redraws pinned copies, returns the new tree. */
    runAction: async (id: string, action: WidgetAction, size: WidgetSize): Promise<WidgetPreviewResult> =>
        JSON.parse(await mod().runAction(id, JSON.stringify(action), size)),

    /** Full refresh now: load, render, redraw every pinned copy. */
    refresh: async (id: string): Promise<WidgetRecord> => JSON.parse(await mod().refresh(id)),

    isPinSupported: async (): Promise<boolean> => (widgetsPlatformSupported ? mod().isPinSupported() : false),

    /** Asks Android to pin the widget. Resolves true if the system dialog was shown. */
    pin: (id: string, size: WidgetSize): Promise<boolean> => mod().pin(id, size),

    /**
     * Draws a canvas node's frames with the same rasteriser the home screen uses, so the in-app
     * preview cannot drift from it. `tokens` gives the hex colour each colour token resolves to.
     */
    rasterizeCanvas: async (
        node: WidgetCanvasNode,
        tokens: Record<WidgetColorToken, string>,
        pixelRatio: number,
    ): Promise<WidgetCanvasImages> => JSON.parse(await mod().rasterizeCanvas(JSON.stringify(node), JSON.stringify(tokens), pixelRatio)),

    /** Returns and clears the id of a widget the home screen asked to open, if any. */
    consumePendingOpen: async (): Promise<string | null> =>
        widgetsPlatformSupported ? mod().consumePendingOpen() : null,
};
