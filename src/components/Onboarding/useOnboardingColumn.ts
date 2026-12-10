import { useMemo } from 'react';
import { ViewStyle } from 'react-native';
import useWideLayout from '@/hooks/useWideLayout';

/** Widest the onboarding content gets in the wide layout - its cards and buttons are phone sized. */
export const ONBOARDING_MAX_WIDTH = 560;

/**
 * Style for an onboarding screen's content container (SafeView `containerStyle`). Onboarding fills the
 * whole window, so in the wide layout this keeps the content in a centered column instead of
 * stretching it across a landscape tablet or desktop window. Undefined in the phone layout.
 */
export default function useOnboardingColumn(maxWidth: number = ONBOARDING_MAX_WIDTH): ViewStyle | undefined {
  const { isWide } = useWideLayout();
  return useMemo(() => (isWide ? { width: '100%', maxWidth, alignSelf: 'center' } : undefined), [isWide, maxWidth]);
}
