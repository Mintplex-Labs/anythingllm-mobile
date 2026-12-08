import { NativeModules, Platform } from 'react-native';
import { type IAppActionAction } from '@/database/models/WorkspaceChat';
import { looksLikePhoneNumber, type MessagingApp } from '@/utils/messaging';

const { AppActionsModule } = NativeModules;

/**
 * The things the assistant can offer to open in another app. This list is the whole surface -
 * the model picks one and gives a search text, and the native side builds the intent. It never
 * supplies a link or a package of its own.
 */
export const APP_ACTION_KINDS = ['navigate', 'find_place', 'play_music', 'call', 'watch_video', 'open_app'] as const;
export type AppActionKind = typeof APP_ACTION_KINDS[number];
export type AppAction = IAppActionAction['action'];

export type AppActionTarget = {
  /** False when nothing on the phone can handle the action */
  available: boolean;
  /** The app it opens in - null when Android will ask the user which one */
  app: MessagingApp | null;
};

const MAX_QUERY_LENGTH = 200;
const MAX_APP_NAME_LENGTH = 60;

export type NormalizedAppAction = { ok: true; action: AppAction } | { ok: false; error: string };

/**
 * Checks what the model asked for and tidies it into an action. `error` is written for the model,
 * to pass on to the user.
 */
export function normalizeAppAction(input: { action?: unknown; query?: unknown; app?: unknown }): NormalizedAppAction {
  const kind = String(input.action ?? '').trim().toLowerCase() as AppActionKind;
  if (!APP_ACTION_KINDS.includes(kind)) return { ok: false, error: `Unknown action. Use one of: ${APP_ACTION_KINDS.join(', ')}.` };

  let query = String(input.query ?? '').trim().slice(0, MAX_QUERY_LENGTH);
  const app = String(input.app ?? '').trim().slice(0, MAX_APP_NAME_LENGTH) || null;
  // "Open Spotify" often arrives with the name in `app` and no query.
  if (kind === 'open_app' && !query && app) query = app;
  if (!query) return { ok: false, error: 'No query was given. Say what to open, play, find or call.' };

  if (kind === 'call') {
    // We have no contacts access, so a name cannot be dialed.
    if (!looksLikePhoneNumber(query)) return { ok: false, error: 'A phone number is needed to call - contacts cannot be looked up. Ask the user for the number.' };
    return { ok: true, action: { kind, query, app: null } };
  }
  // These always open in one place (YouTube, the named app itself), so a preferred app means nothing.
  if (kind === 'watch_video' || kind === 'open_app') return { ok: true, action: { kind, query, app: null } };
  return { ok: true, action: { kind, query, app } };
}

/** What tapping the card will open, without opening it. Nothing is available off Android. */
export async function resolveAppAction(action: AppAction): Promise<AppActionTarget> {
  if (Platform.OS !== 'android' || !AppActionsModule?.resolve) return { available: false, app: null };
  try {
    const target = await AppActionsModule.resolve(action.kind, action.query, action.app);
    return { available: !!target?.available, app: target?.app ?? null };
  } catch (error) {
    console.error('[appActions] resolve failed', error);
    return { available: false, app: null };
  }
}

/** Opens the app for this action. Throws when the app is gone or refuses it. */
export async function openAppAction(action: AppAction): Promise<void> {
  await AppActionsModule.open(action.kind, action.query, action.app);
}
