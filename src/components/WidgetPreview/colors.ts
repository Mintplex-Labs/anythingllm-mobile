import { type Palette } from '@/utils/palette';
import { type WidgetColorToken } from '@/utils/Widgets/types';

export type WidgetTokenColors = Record<WidgetColorToken, string>;

/**
 * Token colours for the in-app preview, taken from the app palette so a widget looks at home on the
 * screen it is shown on. `surface` is one step off the card colour the preview stage uses, so the
 * widget reads as an object sitting on that stage in both schemes.
 */
export function widgetTokenColors(palette: Palette, isLight: boolean): WidgetTokenColors {
    return {
        surface: isLight ? palette.bg : palette.surfaceRaised,
        onSurface: palette.text,
        muted: palette.textSecondary,
        accent: palette.accentFill,
        onAccent: palette.onAccentFill,
        good: palette.success,
        warning: palette.warning,
        critical: palette.danger,
        transparent: 'transparent',
    };
}

const HEX_RGB = /^#([0-9a-f]{6})$/i;
const HEX_ARGB = /^#([0-9a-f]{2})([0-9a-f]{6})$/i;

/**
 * Resolves a tree colour: a token, `#RRGGBB`, or Android's `#AARRGGBB` (rewritten as `#RRGGBBAA`,
 * which is what React Native reads). Anything else gives `fallback`.
 */
export function resolveWidgetColor(value: unknown, tokens: WidgetTokenColors, fallback?: string): string | undefined {
    if (typeof value !== 'string') return fallback;
    if (Object.prototype.hasOwnProperty.call(tokens, value)) return tokens[value as WidgetColorToken];
    if (HEX_RGB.test(value)) return value;
    const argb = value.match(HEX_ARGB);
    if (argb) return `#${argb[2]}${argb[1]}`;
    return fallback;
}
