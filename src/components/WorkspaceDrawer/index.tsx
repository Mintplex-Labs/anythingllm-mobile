import { createDrawerNavigator, DrawerNavigationOptions } from "@react-navigation/drawer";
import HeaderLeft from "@/components/HeaderLeft";
import SidebarContent from "./SidebarContent";
import useRouteObserver from "@/hooks/useRouteObserver";
import useWideLayout from "@/hooks/useWideLayout";
import { PATHS } from "@/utils/paths";
import usePalette from "@/hooks/usePalette";

interface IWorkspaceDrawer {
  overrideOptions?: Partial<DrawerNavigationOptions>;
  children: React.ReactNode;
  initialRouteName?: string;
}

const ONBOARDING_ROUTES: string[] = Object.values(PATHS.onboarding);

const Drawer = createDrawerNavigator();
export default function WorkspaceDrawer({
  overrideOptions = {},
  initialRouteName,
  children
}: IWorkspaceDrawer) {
  useRouteObserver();
  const { isWide, sidebarWidth, windowWidth } = useWideLayout();
  const palette = usePalette();

  // 360 is the max width for the drawer is on wide screens
  // 90% of the screen width for smaller screens
  const slideOverWidth = (windowWidth > 400) ? 360 : windowWidth * 0.9;
  return (
    <Drawer.Navigator
      initialRouteName={initialRouteName}
      screenOptions={({ route }) => {
        // Wide windows (tablet landscape, desktop) keep the workspace list on screen as a sidebar.
        // Onboarding has no workspaces to list, so it stays full width.
        const permanent = isWide && !ONBOARDING_ROUTES.includes(route.name);
        return {
          headerLeft: () => <HeaderLeft />,
          drawerType: permanent ? 'permanent' : 'front',
          // The navigator draws a hairline between a permanent drawer and the screen in its own default
          // light grey; use the app's border colour so it also reads right on the dark theme.
          drawerStyle: permanent ? { width: sidebarWidth, borderRightColor: palette.border } : { width: slideOverWidth },
        };
      }}
      // @ts-ignore-next-line
      drawerContent={props => <SidebarContent {...props} />}
      {...overrideOptions}
    >
      {children}
    </Drawer.Navigator>
  )
}
