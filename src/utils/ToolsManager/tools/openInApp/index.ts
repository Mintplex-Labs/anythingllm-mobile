import { type IAppActionAction } from "@/database/models/WorkspaceChat";
import { type ToolExecutionContext } from "@/utils/ToolsManager";
import { APP_ACTION_KINDS, normalizeAppAction, resolveAppAction } from "@/utils/appActions";
import { parseToolArgs, type StreamEmitter } from "../createFiles/shared";
import i18n from "@/i18n";

type Args = { action?: string; query?: string; app?: string };

/**
 * Offers to open another app on the phone for the user: directions or a place in their maps
 * app, music in their music app, a number in the dialer, a video search in YouTube, or any
 * installed app by name.
 *
 * The tool opens nothing itself. It pushes an `app_action` into the turn, which the chat renders
 * as a card with the app's icon and a button - the user's tap is what opens the app, so there is
 * no approval step. The model only picks from the fixed list of actions and gives a search text;
 * the native side builds the intent (see AppActionsModule), so the model can never pass a link.
 *
 * The app is looked up before the card is shown, so the model can say when nothing on the phone
 * can do what was asked. Which apps are installed is never sent to the model beyond that.
 */
const tool = {
    id: 'openInApp',
    get name() { return i18n.t('tools.open_in_app.name'); },
    get description() { return i18n.t('tools.open_in_app.description'); },
    defaultEnabled: true,
    category: 'appConnections' as const,
    // A card nobody is there to tap is no use to a scheduled job.
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function' as const,
        function: {
            name: 'open_in_app',
            description:
                'Offer to open another app on the user\'s phone. The user gets a card with a button and opens it themselves. ' +
                'Actions: navigate (directions to a place), find_place (show a place or search nearby in maps), ' +
                'play_music (play a song, artist, album or playlist), call (dial a phone number), ' +
                'watch_video (search YouTube), open_app (launch an installed app by name). ' +
                'Not for texts, emails, calendar events, alarms or timers - other tools handle those.',
            parameters: {
                type: 'object' as const,
                properties: {
                    action: { type: 'string', enum: [...APP_ACTION_KINDS], description: 'What to do.' },
                    query: {
                        type: 'string',
                        description:
                            'What to act on: the destination or place eg: "SFO airport" or "coffee near me", the music eg: "Abbey Road by The Beatles", ' +
                            'the phone number eg: "+15551234567", the video search, or the app\'s name eg: "Spotify".',
                    },
                    app: { type: 'string', description: 'Only when the user named the app to use for maps or music eg: "Waze", "Spotify". Omit otherwise.' },
                },
                required: ['action', 'query'] as const,
            },
        },
    },
    config: {},
    execute: async function (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> {
        try {
            if (context.autoApproveTools) return 'Apps cannot be opened from an unattended run. Ask the user to do this from a chat instead.';

            const normalized = normalizeAppAction(parseToolArgs<Args>(args, {}));
            if (!normalized.ok) return `${normalized.error} Nothing was shown to the user.`;
            const { action } = normalized;

            const target = await resolveAppAction(action);
            if (!target.available) {
                if (action.kind === 'open_app') return `No app called "${action.query}" is installed on this phone. Nothing was shown to the user.`;
                return 'No app on this phone can do that. Nothing was shown to the user.';
            }

            const appAction: IAppActionAction = { type: 'app_action', action };
            streamEmitter('report_status', i18n.t(`tools.open_in_app.status.${action.kind}`, { query: action.query }));
            streamEmitter('report_action', appAction);
            const where = target.app ? ` It opens in ${target.app.label}.` : '';
            return `The user is shown a card with a button to do this.${where} Nothing has been opened yet - they tap the button themselves. ` +
                'Do not say it was opened, started or called. Briefly tell them it is ready to tap.';
        } catch (error: any) {
            console.error('[openInApp] failed', error);
            return `Could not set that up: ${error?.message ?? 'unknown error'}.`;
        }
    },
};

export default tool;
