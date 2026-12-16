import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, PixelRatio, TouchableOpacity, View, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { WidgetsNative } from '@/utils/Widgets/native';
import { WIDGET_COLOR_TOKENS, type WidgetAction, type WidgetCanvasImages, type WidgetCanvasNode, type WidgetColorToken } from '@/utils/Widgets/types';
import { type WidgetTokenColors } from './colors';

/** Rasterised drawings kept in memory. Small: a preview shows at most a few canvases per size. */
const CACHE_LIMIT = 24;
const cache = new Map<string, WidgetCanvasImages>();
const inflight = new Map<string, Promise<WidgetCanvasImages>>();

const PLAIN_HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const CLEAR = '#00000000';

/** The rasteriser takes hex only; `transparent` (and anything unexpected) becomes fully clear. */
export function canvasTokenHex(tokens: WidgetTokenColors): Record<WidgetColorToken, string> {
    const out = {} as Record<WidgetColorToken, string>;
    for (const token of WIDGET_COLOR_TOKENS) {
        const value = tokens[token];
        out[token] = typeof value === 'string' && PLAIN_HEX.test(value) ? value : CLEAR;
    }
    return out;
}

/** 53-bit string hash (cyrb53): recorded frames can run to hundreds of KB, too big to keep as map keys. */
/* eslint-disable no-bitwise */
function hash(text: string): string {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + ':' + text.length;
}
/* eslint-enable no-bitwise */

/** Only what changes the pixels: tap targets and `fill` do not, so they do not miss the cache. */
function cacheKey(node: WidgetCanvasNode, tokensJson: string, rasterRatio: number): string {
    return hash(JSON.stringify([node.width, node.height, node.animate ?? null, node.frames, tokensJson, rasterRatio]));
}

function rasterize(key: string, node: WidgetCanvasNode, tokens: Record<WidgetColorToken, string>, rasterRatio: number): Promise<WidgetCanvasImages> {
    const hit = cache.get(key);
    if (hit) {
        // Refresh its place so the most recently shown drawings are the last to go.
        cache.delete(key);
        cache.set(key, hit);
        return Promise.resolve(hit);
    }
    const pending = inflight.get(key);
    if (pending) return pending;
    const request = WidgetsNative.rasterizeCanvas(node, tokens, rasterRatio)
        .then((images) => {
            if (!images || !Array.isArray(images.frames) || images.frames.length === 0) throw new Error('rasterizeCanvas returned no frames');
            cache.set(key, images);
            while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
            return images;
        })
        .finally(() => inflight.delete(key));
    inflight.set(key, request);
    return request;
}

function isAnimated(images: WidgetCanvasImages): boolean {
    return images.frameMs > 0 && images.frames.length > 1;
}

function lastFrame(images: WidgetCanvasImages): string {
    return images.frames[images.frames.length - 1];
}

interface Shown {
    key: string;
    images: WidgetCanvasImages;
}

/**
 * A `canvas` node: the native rasteriser's images, sized in dp like the home screen. The previous
 * drawing stays on screen until the next one has decoded, so a new tree never flashes empty.
 *
 * `playKey` changing asks animated drawings to play once. `playOnMount` is set when the canvas
 * mounts in the same render that brought a new `playKey`, so a drawing that only appeared because
 * of the tap still plays, while one remounted later (keyboard, size change) does not.
 *
 * `node` is the script's own node, the same object whatever the fit: `scale` only changes the size
 * it is shown at, and the pixels are made for that size.
 */
export function CanvasNode({
    node,
    scale: fitScale = 1,
    fill = node.fill === true,
    style,
    tokens,
    onAction,
    playKey,
    playOnMount,
}: {
    node: WidgetCanvasNode;
    /** The fit factor (see uiFit.ts). A filling drawing is sized by its space instead. */
    scale?: number;
    /** Scale to the space `style` gives it. False where there is no space to fill (in a zstack). */
    fill?: boolean;
    /** How the parent lays it out. */
    style?: ViewStyle;
    tokens: WidgetTokenColors;
    onAction?: (action: WidgetAction) => void;
    playKey: number;
    playOnMount: boolean;
}) {
    const [box, setBox] = useState<{ width: number; height: number } | null>(null);
    const onLayout = (event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        if (!box || box.width !== width || box.height !== height) setBox({ width, height });
    };
    const fillScale = box && box.width > 0 && box.height > 0 ? Math.min(box.width / node.width, box.height / node.height) : null;
    const scale = fill ? fillScale ?? 1 : fitScale;
    const width = node.width * scale;
    const height = node.height * scale;

    // Pixels per unit of the drawing at the size it is shown, to a hundredth so that layout rounding
    // cannot miss the cache. Null until a filling drawing has been laid out: rasterising at a guess
    // first would waste the work, and switching images would cut short an animation it had started.
    const rasterRatio = fill && fillScale === null ? null : Math.round(PixelRatio.get() * Math.min(4, Math.max(0.25, scale)) * 100) / 100;
    const hexTokens = useMemo(() => canvasTokenHex(tokens), [tokens]);
    const tokensJson = useMemo(() => JSON.stringify(hexTokens), [hexTokens]);
    const key = useMemo(() => (rasterRatio === null ? null : cacheKey(node, tokensJson, rasterRatio)), [node, tokensJson, rasterRatio]);

    const [shown, setShown] = useState<Shown | null>(() => {
        const hit = key === null ? undefined : cache.get(key);
        return key !== null && hit ? { key, images: hit } : null;
    });
    const [incoming, setIncoming] = useState<Shown | null>(null);
    const [failedKey, setFailedKey] = useState<string | null>(null);

    useEffect(() => {
        if (key === null || rasterRatio === null || shown?.key === key || incoming?.key === key) return;
        const hit = cache.get(key);
        if (!shown && hit) {
            setShown({ key, images: hit });
            return;
        }
        let cancelled = false;
        rasterize(key, node, hexTokens, rasterRatio)
            .then((images) => { if (!cancelled) setIncoming({ key, images }); })
            .catch((error) => {
                if (cancelled) return;
                console.warn('[Widgets] could not draw a canvas node', error);
                setIncoming(null);
                setFailedKey(key);
            });
        return () => { cancelled = true; };
    }, [key]);

    // Playback. `frame` is null at rest (last frame); while playing it steps from 0 to the end.
    const playedKey = useRef<number | null>(playOnMount ? null : playKey);
    const [preloading, setPreloading] = useState<{ images: WidgetCanvasImages; loaded: number } | null>(null);
    const [frame, setFrame] = useState<number | null>(null);
    const current = shown && shown.key === key ? shown.images : null;

    useEffect(() => {
        if (playedKey.current === playKey || !current) return;
        playedKey.current = playKey;
        if (!isAnimated(current)) return;
        setFrame(null);
        setPreloading({ images: current, loaded: 0 });
    }, [playKey, current]);

    // The last frame is the resting image, already decoded; only the ones before it need loading.
    // Keyed on the image set, not the load counter, so a late load event cannot restart the clock.
    const playing = preloading && preloading.loaded >= preloading.images.frames.length - 1 ? preloading.images : null;
    useEffect(() => {
        if (!playing) return;
        const { frames, frameMs } = playing;
        let index = 0;
        setFrame(0);
        const interval = setInterval(() => {
            index += 1;
            if (index >= frames.length - 1) {
                clearInterval(interval);
                setFrame(null);
                setPreloading(null);
            } else {
                setFrame(index);
            }
        }, frameMs);
        return () => clearInterval(interval);
    }, [playing]);

    // A new drawing (or unmount) mid-play drops the old frames; the interval's cleanup stops the clock.
    useEffect(() => {
        if (preloading && preloading.images !== current) {
            setPreloading(null);
            setFrame(null);
        }
    }, [current, preloading]);

    const imageStyle = { position: 'absolute' as const, top: 0, left: 0, width, height };
    const rest = shown?.images ? lastFrame(shown.images) : null;
    const failed = key !== null && failedKey === key && !rest;

    const drawing = (
        <View style={{ width, height }}>
            {failed && <View style={{ width, height, borderRadius: 8, backgroundColor: `${tokens.muted}26` }} />}
            {rest && <Image source={{ uri: rest }} fadeDuration={0} resizeMode="stretch" style={[imageStyle, { opacity: frame === null ? 1 : 0 }]} />}
            {preloading?.images.frames.slice(0, -1).map((uri, index) => (
                // Every frame is mounted and decoded before the clock starts, then shown by opacity, so
                // swapping frames never waits on a decode.
                <Image
                    key={`${index}:${uri}`}
                    source={{ uri }}
                    fadeDuration={0}
                    resizeMode="stretch"
                    style={[imageStyle, { opacity: frame === index ? 1 : 0 }]}
                    onLoadEnd={() => setPreloading((p) => (p && p.images === preloading.images ? { ...p, loaded: p.loaded + 1 } : p))}
                />
            ))}
            {incoming && (
                <Image
                    key={incoming.key}
                    source={{ uri: lastFrame(incoming.images) }}
                    fadeDuration={0}
                    resizeMode="stretch"
                    style={[imageStyle, { opacity: 0 }]}
                    onLoad={() => {
                        setShown(incoming);
                        setIncoming((pending) => (pending === incoming ? null : pending));
                    }}
                    onError={(event) => {
                        console.warn('[Widgets] could not load a canvas image', event.nativeEvent?.error);
                        setFailedKey(incoming.key);
                        setIncoming((pending) => (pending === incoming ? null : pending));
                    }}
                />
            )}
        </View>
    );

    const actionId = typeof node.actionId === 'string' && node.actionId ? node.actionId : null;
    const content = actionId ? (
        <TouchableOpacity
            activeOpacity={0.7}
            disabled={!onAction}
            onPress={() => onAction?.({ id: actionId, payload: node.payload })}
            accessibilityRole="button"
            accessibilityLabel={actionId}>
            {drawing}
        </TouchableOpacity>
    ) : drawing;

    if (!fill) return <View style={[{ width, height }, style]}>{content}</View>;
    return (
        <View onLayout={onLayout} style={[{ alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', minWidth: 0, minHeight: 0 }, style ?? { flex: 1 }]}>
            {box && content}
        </View>
    );
}
