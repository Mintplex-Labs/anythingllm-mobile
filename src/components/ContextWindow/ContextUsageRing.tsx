import React, { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useIsLightMode } from '@/hooks/usePalette';
import { NEARLY_FULL_AT } from '@/utils/chat/compaction';

const AnimatedPath = Animated.createAnimatedComponent(Path);

const ANIMATION_MS = 500;

/** Tailwind sky-400 / sky-600, orange-500, zinc-600 / slate-300 - the upstream ring's colors */
const RING_COLORS = {
  dark: { fill: '#38BDF8', track: '#52525B' },
  light: { fill: '#0284C7', track: '#CBD5E1' },
  nearlyFull: '#F97316',
};

/**
 * How full the context window is, from 0 to 1. Returns 0 when the usage or the window of the model is
 * unknown, so nothing is shown from a guess. Capped at 1 because usage is estimated and can overshoot.
 */
export function contextUsageRatio(used: number | string | null | undefined, contextWindow: number | string | null | undefined): number {
  // Some providers report the window as a string when it comes from settings.
  const usedTokens = Number(used);
  const windowTokens = Number(contextWindow);
  if (!Number.isFinite(usedTokens) || !Number.isFinite(windowTokens)) return 0;
  if (usedTokens <= 0 || windowTokens <= 0) return 0;
  return Math.min(usedTokens / windowTokens, 1);
}

/** Whether the context window is close enough to full to show it in orange. */
export function contextNearlyFull(ratio: number): boolean {
  return ratio >= NEARLY_FULL_AT;
}

/**
 * SVG path for the part of the circle between two distances along it, measured clockwise from 12 o'clock.
 * A span of the whole circle is drawn as two half arcs, since one arc that ends where it starts draws nothing.
 * An empty span is a bare move, which draws nothing even with round caps.
 */
function arcPath(center: number, radius: number, circumference: number, from: number, to: number): string {
  'worklet';
  const top = `M ${center} ${center - radius}`;
  if (to - from >= circumference - 0.01) {
    return `${top} A ${radius} ${radius} 0 1 1 ${center} ${center + radius} A ${radius} ${radius} 0 1 1 ${center} ${center - radius}`;
  }
  if (to - from <= 0.001) return top;
  const point = (length: number) => {
    const angle = (length / circumference) * 2 * Math.PI - Math.PI / 2;
    // Fixed decimals so a coordinate near zero never prints in exponent form.
    return `${(center + radius * Math.cos(angle)).toFixed(3)} ${(center + radius * Math.sin(angle)).toFixed(3)}`;
  };
  const largeArc = to - from > circumference / 2 ? 1 : 0;
  return `M ${point(from)} A ${radius} ${radius} 0 ${largeArc} 1 ${point(to)}`;
}

/**
 * Where the colored arc and the gray arc sit for a ratio. Lengths are along the circle, and "visible" lengths
 * include the round caps, which reach half a stroke past each end of a path.
 * - `shown` (0-1) blends from a plain full gray ring (no usage) to the notched ring.
 * - The colored arc never gets shorter than `minFill`, so any usage at all is visible.
 * - When little gray is left, the gaps shrink with it and the gray fades out, so the ring closes up smoothly
 *   instead of leaving a stray dot.
 */
function ringLayout(ratio: number, shown: number, circumference: number, stroke: number, gap: number, minFill: number) {
  'worklet';
  const fill = Math.min(circumference, shown * Math.max(ratio * circumference, minFill));
  const rest = circumference - fill;
  // Below this much free space the gaps start shrinking; at this point the gray arc is two strokes long.
  const shrinkFrom = 2 * gap + 2 * stroke;
  const gapNow = gap * shown * Math.min(1, Math.max(0, rest / shrinkFrom));
  const track = rest - 2 * gapNow;
  return {
    fillFrom: stroke / 2,
    fillTo: fill >= circumference - 0.01 ? stroke / 2 + circumference : fill - stroke / 2,
    fillOpacity: Math.min(1, Math.max(0, fill / stroke)),
    // No usage at all: the gray is the whole circle with no seam.
    trackFrom: fill + 2 * gapNow <= 0.01 ? 0 : fill + gapNow + stroke / 2,
    trackTo: fill + 2 * gapNow <= 0.01 ? circumference : circumference - gapNow - stroke / 2,
    trackOpacity: Math.min(1, Math.max(0, track / stroke - 1)),
  };
}

/**
 * Circular indicator of how full the context window is. A colored arc fills clockwise from 12 o'clock over a
 * gray track, with a small gap at both ends between the two, so the colored part pushes the gray away as it
 * grows. It turns orange once the window is nearly full. Changes animate; the first render starts at the
 * given value so a thread that opens half full does not sweep up from empty.
 */
export default function ContextUsageRing({
  ratio,
  known,
  size,
  strokeWidth,
}: {
  /** How full the context window is, 0 to 1 */
  ratio: number;
  /** False when the usage or the window is unknown: shows a plain gray ring */
  known: boolean;
  size: number;
  /** Defaults to about 3 at size 28 */
  strokeWidth?: number;
}) {
  const isLight = useIsLightMode();
  const stroke = strokeWidth ?? Math.max(2, (size * 3) / 28);
  const radius = (size - stroke) / 2;
  const center = size / 2;
  const circumference = 2 * Math.PI * radius;
  // Visible space at each junction: about 2.5 at size 28, growing with the ring.
  const gap = Math.max(2, size * 0.09);
  const minFill = stroke * 2;

  const target = known && Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  const targetShown = target > 0 ? 1 : 0;
  const progress = useSharedValue(target);
  const shown = useSharedValue(targetShown);

  useEffect(() => {
    const timing = { duration: ANIMATION_MS, easing: Easing.out(Easing.cubic) };
    progress.value = withTiming(target, timing);
    shown.value = withTiming(targetShown, timing);
  }, [target, targetShown, progress, shown]);

  const fillProps = useAnimatedProps(() => {
    const layout = ringLayout(progress.value, shown.value, circumference, stroke, gap, minFill);
    return {
      d: arcPath(center, radius, circumference, layout.fillFrom, layout.fillTo),
      strokeOpacity: layout.fillOpacity,
    };
  });
  const trackProps = useAnimatedProps(() => {
    const layout = ringLayout(progress.value, shown.value, circumference, stroke, gap, minFill);
    return {
      d: arcPath(center, radius, circumference, layout.trackFrom, layout.trackTo),
      strokeOpacity: layout.trackOpacity,
    };
  });

  const colors = isLight ? RING_COLORS.light : RING_COLORS.dark;
  const fillColor = contextNearlyFull(target) ? RING_COLORS.nearlyFull : colors.fill;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} pointerEvents="none">
      <Svg width={size} height={size} style={{ position: 'absolute', top: 0, left: 0 }}>
        <AnimatedPath animatedProps={trackProps} stroke={colors.track} strokeWidth={stroke} strokeLinecap="round" fill="none" />
        <AnimatedPath animatedProps={fillProps} stroke={fillColor} strokeWidth={stroke} strokeLinecap="round" fill="none" />
      </Svg>
    </View>
  );
}
