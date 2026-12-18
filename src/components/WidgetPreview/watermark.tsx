import { Image, View } from 'react-native';
import { type WidgetSize } from '@/utils/Widgets/types';
import { type WidgetTokenColors } from './colors';
import { UiFit } from './uiFit';
import { isStack, type UiNode } from './uiTree';

/**
 * The AnythingLLM mark in the bottom start corner of every widget: the wordmark, or just the symbol
 * on a small one. Mirrors Watermark.kt, which draws it on the home screen; change both together.
 */
const START_DP = 14;
const BOTTOM_DP = 6;
const WORDMARK = { source: require('@/assets/logo/widget-wordmark.png'), height: 8, width: (8 * 698) / 78 };
const SYMBOL = { source: require('@/assets/logo/widget-symbol.png'), height: 7, width: (7 * 108) / 68 };
/** Height the content stays clear of at the bottom edge. */
const CLEAR_DP = 16;
const LIGHT = '#FFFFFF';
const DARK = '#0E0F0F';

/** Extra room kept under the content; none for a root without padding, which means to reach the edges. */
export function watermarkReserve(root: UiNode): number {
    const padding = UiFit.rootPadding(root);
    return padding === 0 ? 0 : Math.max(0, CLEAR_DP - Math.round(padding * UiFit.MIN_FACTOR));
}

/** Whether the corner shows a drawing, whose colours are not known here, rather than the root's background. */
function overDrawing(root: UiNode): boolean {
    if (root.type === 'canvas') return true;
    return isStack(root) && (root.backdrop !== null || (UiFit.rootPadding(root) === 0 && root.children.some((child) => child.type === 'canvas')));
}

function markColor(root: UiNode, tokens: WidgetTokenColors, isLight: boolean): string {
    const bg = isStack(root) && typeof root.bg === 'string' ? root.bg : null;
    if (bg === 'accent') return DARK;
    if (bg === 'onSurface' || bg === 'muted' || bg === 'good' || bg === 'warning' || bg === 'critical') return isLight ? LIGHT : DARK;
    // #RRGGBB or Android's #AARRGGBB.
    const rgb = bg?.match(/^#(?:[0-9a-f]{2})?([0-9a-f]{6})$/i)?.[1];
    if (!rgb) return tokens.onSurface;
    const [r, g, b] = [0, 2, 4].map((at) => parseInt(rgb.slice(at, at + 2), 16));
    return 0.299 * r + 0.587 * g + 0.114 * b < 150 ? LIGHT : DARK;
}

export function Watermark({ root, size, tokens, isLight }: { root: UiNode; size: WidgetSize; tokens: WidgetTokenColors; isLight: boolean }) {
    const { source, width, height } = size === 'small' ? SYMBOL : WORDMARK;
    const mark = (tintColor: string, shift: number) => (
        <Image source={source} resizeMode="contain" style={{ position: 'absolute', left: START_DP + shift, bottom: BOTTOM_DP - shift, width, height, tintColor }} />
    );
    return (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
            {overDrawing(root) ? (
                // A dark copy just behind keeps the light one readable whatever the drawing looks like.
                <>
                    {mark(DARK, 0.5)}
                    {mark(LIGHT, 0)}
                </>
            ) : mark(markColor(root, tokens, isLight), 0)}
        </View>
    );
}
