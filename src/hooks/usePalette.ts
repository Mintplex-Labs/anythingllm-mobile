import { useColorScheme } from 'nativewind';
import { ColorScheme, Palette, paletteFor } from '@/utils/palette';

/** The color scheme on screen. Re-renders the component when the system switches between light and dark. */
export function useAppColorScheme(): ColorScheme {
  const { colorScheme } = useColorScheme();
  return colorScheme === 'light' ? 'light' : 'dark';
}

export function useIsLightMode(): boolean {
  return useAppColorScheme() === 'light';
}

/** Theme colors for props and style objects that `className` cannot set. */
export default function usePalette(): Palette {
  return paletteFor(useAppColorScheme());
}
