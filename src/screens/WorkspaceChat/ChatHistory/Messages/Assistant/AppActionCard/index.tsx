import { memo, useEffect, useState } from "react";
import { Image, Text, TouchableOpacity, View } from "react-native";
import { AppWindow, MapPin, MusicNotes, NavigationArrow, Phone, YoutubeLogo, type Icon } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { type IAgentAction, type IAppActionAction } from "@/database/models/WorkspaceChat";
import { openAppAction, resolveAppAction, type AppAction, type AppActionKind, type AppActionTarget } from "@/utils/appActions";
import { showToast } from "@/utils/Notification";
import Telemetry from "@/utils/Telemetry";
import { useIsLightMode } from "@/hooks/usePalette";

/**
 * One card per thing the assistant offered to open in another app this turn (persisted as an
 * `app_action`): the app's icon, what it will do, and a button that does it. Nothing opens until
 * the button is tapped - that tap is the user's go-ahead, which is why these have no approval card.
 *
 * The app is looked up each time the card shows, since the default maps or music app can change
 * (or be uninstalled) after the chat was written.
 */
export default memo(function AppActionCards({ actions = [], isLoading = false }: { actions?: IAgentAction[]; isLoading?: boolean }) {
    // Like the other cards, wait for the reply to finish so streaming text does not keep pushing the card around.
    if (isLoading) return null;
    const appActions = actions.filter((action): action is IAppActionAction => action.type === 'app_action');
    if (appActions.length === 0) return null;
    return (
        <View style={{ width: '100%', gap: 8 }}>
            {appActions.map((action, index) => <AppActionCard key={`${action.action.kind}-${index}`} action={action.action} />)}
        </View>
    );
});

const DARK_COLORS = {
    /** zinc-800 - same surface as the other chat cards */
    card: '#27272A',
    iconChip: '#3F3F46',
    text: '#FFFFFF',
    muted: '#A1A1AA',
    /** Same blue as the other chat cards */
    accent: '#84CAFF',
    /** Fill of the open button, behind dark text */
    accentFill: '#84CAFF',
    /** zinc-500 - nothing on the phone can open this any more */
    spent: '#71717A',
} as const;

const LIGHT_COLORS: Record<keyof typeof DARK_COLORS, string> = {
    card: '#EDF2FA',
    iconChip: '#E2E7EE',
    text: '#0E0F0F',
    muted: '#6F6F71',
    accent: '#0284C7',
    accentFill: '#84CAFF',
    spent: '#9CA3AF',
};

/** Shown until the app's own icon is known, and when Android will ask which app to use */
const KIND_ICONS: Record<AppActionKind, Icon> = {
    navigate: NavigationArrow,
    find_place: MapPin,
    play_music: MusicNotes,
    call: Phone,
    watch_video: YoutubeLogo,
    open_app: AppWindow,
};

function AppActionCard({ action }: { action: AppAction }) {
    const { t } = useTranslation();
    const COLORS = useIsLightMode() ? LIGHT_COLORS : DARK_COLORS;
    const { kind, query } = action;
    const [target, setTarget] = useState<AppActionTarget | null>(null);

    useEffect(() => {
        let cancelled = false;
        resolveAppAction(action).then(resolved => { if (!cancelled) setTarget(resolved); });
        return () => { cancelled = true; };
    }, [action]);

    const KindIcon = KIND_ICONS[kind] ?? AppWindow;
    const app = target?.app ?? null;
    const unavailable = target !== null && !target.available;
    // "Open an app" is about the app itself, so its real name beats whatever the model called it.
    const title = kind === 'open_app' ? app?.label ?? query : query;
    const subtitle = unavailable
        ? t('chat.app_action.unavailable')
        : [t(`chat.app_action.kind.${kind}`), kind === 'open_app' ? null : app?.label].filter(Boolean).join(' · ');
    const cta = t(`chat.app_action.cta.${kind}`);

    function open() {
        openAppAction(action)
            .then(() => Telemetry.logEvent(Telemetry.CUSTOM_EVENTS.ACTIONS.APP_ACTION_OPENED, { kind }))
            .catch((error: unknown) => {
                console.error('[AppActionCard] open failed', error);
                showToast(t('chat.app_action.open_failed'));
            });
    }

    return (
        <View style={{ backgroundColor: COLORS.card, borderRadius: 12, padding: 12, gap: 12, width: '100%' }} className="flex flex-row items-center">
            {app?.icon ? (
                <Image source={{ uri: app.icon }} accessibilityLabel={app.label} style={{ width: 40, height: 40, borderRadius: 8 }} />
            ) : (
                <View style={{ backgroundColor: COLORS.iconChip, width: 40, height: 40 }} className="flex items-center justify-center rounded-lg">
                    <KindIcon size={22} color={unavailable ? COLORS.spent : COLORS.accent} />
                </View>
            )}
            <View style={{ flex: 1, minWidth: 0, gap: 2 }} className="flex flex-col">
                <Text numberOfLines={1} style={{ color: COLORS.text }} className="text-base font-medium">{title}</Text>
                <Text numberOfLines={1} style={{ color: COLORS.muted }} className="text-sm">{subtitle}</Text>
            </View>
            {!unavailable && (
                <TouchableOpacity
                    onPress={open}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={t('chat.app_action.open_label', { cta, title })}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    style={{ backgroundColor: COLORS.accentFill, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 }}>
                    <Text style={{ color: '#0B1B2B' }} className="text-sm font-semibold">{cta}</Text>
                </TouchableOpacity>
            )}
        </View>
    );
}
