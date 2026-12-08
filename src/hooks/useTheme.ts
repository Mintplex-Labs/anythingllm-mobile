import { useTheme as usePaperTheme, MD3Theme } from 'react-native-paper';
import { Theme } from '@/utils/types';
import { darkTheme, lightTheme } from '@/utils/theme';
import { useAppColorScheme } from '@/hooks/usePalette';

export default function useTheme(): Theme {
  const paperTheme = usePaperTheme<MD3Theme>();
  const theme = useAppColorScheme() === 'dark' ? darkTheme : lightTheme;

  return {
    ...paperTheme,
    ...theme,
  } as Theme;
}
