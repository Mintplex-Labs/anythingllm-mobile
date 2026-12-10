import React from 'react';
import { View } from 'react-native';
import { CTA_BLUE } from '@/utils/theme';

/**
 * The dot that says something finished unseen - a reply in a thread, a scheduled job run.
 * Pass `ringColor` (the colour behind it) when it sits as a badge on the corner of an icon.
 */
export default function UnreadDot({ size = 8, ringColor, color = CTA_BLUE }: { size?: number; ringColor?: string; color?: string }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        ...(ringColor ? { borderWidth: 2, borderColor: ringColor } : null),
      }}
    />
  );
}
