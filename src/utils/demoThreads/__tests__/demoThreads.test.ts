jest.mock('react-native', () => ({ NativeModules: {}, Platform: { OS: 'android' }, Linking: { addEventListener: jest.fn(), getInitialURL: jest.fn() }, Share: {} }));
// The Actions component file is imported for its type list only - skip NativeWind's JSX runtime.
jest.mock('react-native-css-interop/jsx-runtime', () => ({ jsx: jest.fn(), jsxs: jest.fn(), Fragment: 'Fragment' }));
jest.mock('@/i18n', () => ({ __esModule: true, default: { t: (key: string) => key }, tKey: (key: string) => key }));
jest.mock('@/store/UIStore', () => ({ __esModule: true, default: { session: new Map(), getFromStorage: jest.fn() } }));
jest.mock('@/utils/navigationRef', () => ({ resetToWhenReady: jest.fn() }));
jest.mock('@/utils/Notification', () => ({ showToast: jest.fn() }));
jest.mock('@/utils/Telemetry', () => ({ __esModule: true, default: { logEvent: jest.fn(), CUSTOM_EVENTS: { ACTIONS: {} } } }));
jest.mock('@/utils/constants', () => ({ generateUUID: () => '00000000-0000-4000-8000-000000000001' }));
jest.mock('@/utils/fs/deviceDownloads', () => ({}));
jest.mock('@dr.pogodin/react-native-fs', () => ({}));
jest.mock('react-native-calendar-events', () => ({ __esModule: true, default: {} }));

import { buildDemoThreads, DEMO_DOCUMENTS, DEMO_FILES, MISSING_FILE_STORAGE_NAME, type DemoFileKey, type DemoSavedFile } from '../data';
import { DEMO_IMAGES } from '../images';
import { type IActivityNode, type IAgentAction, type IChatCitation } from '@/database/models/WorkspaceChat';
import { deriveActivity } from '@/screens/WorkspaceChat/ChatHistory/Messages/Assistant/ActivityChain/utils';
import { CARD_ACTION_TYPES } from '@/screens/WorkspaceChat/ChatHistory/Messages/Assistant/Actions';
import { APP_ACTION_KINDS, normalizeAppAction } from '@/utils/appActions';
import { normalizeEmailDraft, normalizeTextDraft } from '@/utils/messaging';
import { normalizeCalendarEvent } from '@/utils/calendar';
import { GENERATED_FILE_TYPES, fileTypeForFilename } from '@/utils/documents/shared';
import { isValidStorageFilename } from '@/utils/fs/generatedDocuments';
import { parseDevDeepLink } from '@/utils/DeepLinks';

const NOW = new Date('2026-12-08T12:00:00').getTime();
const files = Object.fromEntries(
  (Object.keys(DEMO_FILES) as DemoFileKey[]).map((key) => [key, { storageFilename: `${key.toLowerCase()}-00000000-0000-4000-8000-00000000000${key.length % 10}.${DEMO_FILES[key].extension}`, fileSize: 120 }]),
) as Record<DemoFileKey, DemoSavedFile>;
const threads = buildDemoThreads({ now: NOW, files });
const chats = threads.flatMap((thread) => thread.chats);
const responses = chats.map((chat) => chat.response);
const actions: IAgentAction[] = responses.flatMap((response) => response.actions ?? []);
const citations: IChatCitation[] = responses.flatMap((response) => response.citations ?? []);
const activity: IActivityNode[] = responses.flatMap((response) => deriveActivity(response));

describe('demo threads', () => {
  it('names every thread within the thread name limits, with unique keys', () => {
    for (const thread of threads) expect(thread.name.length).toBeGreaterThanOrEqual(3);
    expect(new Set(threads.map((thread) => thread.key)).size).toBe(threads.length);
    expect(threads.some((thread) => thread.chats.length === 0)).toBe(true);
    expect(threads.some((thread) => thread.unread)).toBe(true);
    for (const document of DEMO_DOCUMENTS) {
      if (document.thread) expect(threads.map((thread) => thread.key)).toContain(document.thread);
    }
  });

  it('gives every chat a prompt and a well formed response', () => {
    for (const chat of chats) {
      expect(chat.prompt.length).toBeGreaterThan(0);
      expect(typeof chat.response.textResponse).toBe('string');
      expect(Array.isArray(chat.response.actions)).toBe(true);
      expect(Array.isArray(chat.response.citations)).toBe(true);
      expect(Array.isArray(chat.response.attachments)).toBe(true);
    }
    expect(responses.some((response) => response.error)).toBe(true);
    expect(responses.some((response) => !response.textResponse)).toBe(true);
    expect(responses.some((response) => !response.metrics)).toBe(true);
  });

  it('seeds user image attachments of every grid size', () => {
    const counts = new Set(responses.map((response) => response.attachments.length).filter(Boolean));
    for (const count of [1, 2, 3, 4, 6]) expect(counts).toContain(count);
    for (const attachment of responses.flatMap((response) => response.attachments)) {
      expect(attachment.contentString.startsWith('data:image/')).toBe(true);
    }
    for (const uri of Object.values(DEMO_IMAGES)) expect(uri.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('covers every card action type plus the link chip fallback', () => {
    const types = new Set<string>(actions.map((action) => action.type));
    for (const type of CARD_ACTION_TYPES) expect(types).toContain(type);
    expect(actions.some((action) => !CARD_ACTION_TYPES.includes(action.type))).toBe(true);
  });

  it('stores app actions the tool would accept, for every kind', () => {
    const appActions = actions.filter((action): action is Extract<IAgentAction, { type: 'app_action' }> => action.type === 'app_action');
    expect(new Set(appActions.map((action) => action.action.kind))).toEqual(new Set(APP_ACTION_KINDS));
    for (const { action } of appActions) {
      const normalized = normalizeAppAction({ action: action.kind, query: action.query, app: action.app });
      expect(normalized.ok).toBe(true);
    }
  });

  it('renders every draft, including the legacy sms and mailto links', () => {
    const texts = actions.filter((action) => action.type === 'text_draft' || action.type === 'sms');
    const emails = actions.filter((action) => action.type === 'email_draft' || action.type === 'email');
    const events = actions.filter((action) => action.type === 'calendar_event_creation');
    for (const action of texts) expect(normalizeTextDraft(action)).not.toBeNull();
    for (const action of emails) expect(normalizeEmailDraft(action)).not.toBeNull();
    for (const action of events) expect(normalizeCalendarEvent(action)).not.toBeNull();
    expect(texts.some((action) => action.type === 'sms')).toBe(true);
    expect(emails.some((action) => action.type === 'email')).toBe(true);
    expect(events.some((action) => action.type === 'calendar_event_creation' && action.action.allDay)).toBe(true);
    expect(events.some((action) => action.type === 'calendar_event_creation' && !!action.action.recurrence)).toBe(true);
  });

  it('has reminders of every kind, both upcoming and already gone off', () => {
    const reminders = actions.filter((action): action is Extract<IAgentAction, { type: 'reminder_set' }> => action.type === 'reminder_set');
    expect(new Set(reminders.map((action) => action.action.kind))).toEqual(new Set(['alarm', 'timer', 'calendar']));
    expect(reminders.some((action) => action.action.fireAt <= NOW)).toBe(true);
    expect(reminders.some((action) => action.action.fireAt > NOW)).toBe(true);
  });

  it('has a download card for every generated file type and a missing file', () => {
    const downloads = actions.filter((action): action is Extract<IAgentAction, { type: 'file_download' }> => action.type === 'file_download');
    const badges = new Set(downloads.map((action) => fileTypeForFilename(action.action.title).badge));
    for (const type of Object.values(GENERATED_FILE_TYPES)) expect(badges).toContain(type.badge);
    expect(badges).toContain('ZIP');
    for (const { action } of downloads) expect(isValidStorageFilename(action.storageFilename)).toBe(true);
    expect(downloads.some((action) => action.action.storageFilename === MISSING_FILE_STORAGE_NAME)).toBe(true);
  });

  it('has citations of every type and enough distinct sources for the +N chip', () => {
    expect(new Set(citations.map((citation) => citation.type))).toEqual(new Set(['document', 'web-search', 'calendar-event']));
    expect(responses.some((response) => (response.citations ?? []).length > 3)).toBe(true);
    // A document score of 0 would render a bare "0" outside <Text> in the sources sheet.
    for (const citation of citations) if (citation.type === 'document' && citation.document.score !== undefined) expect(citation.document.score).toBeGreaterThan(0);
  });

  it('has activity steps of every type and state', () => {
    const types = new Set(activity.map((node) => node.type));
    expect(types).toEqual(new Set(['thought', 'status', 'toolCall', 'toolApproval']));
    const approvals = activity.filter((node) => node.type === 'toolApproval');
    expect(approvals.map((node) => node.type === 'toolApproval' && node.approved)).toEqual(expect.arrayContaining([true, false, null]));
    expect(activity.some((node) => node.type === 'toolCall' && !node.result)).toBe(true);
    // Legacy rows have no timeline and are rebuilt from thoughts and tool calls.
    const legacy = responses.filter((response) => !response.activity);
    expect(legacy.length).toBeGreaterThan(0);
    for (const response of legacy) expect(deriveActivity(response).length).toBeGreaterThan(0);
  });
});

describe('parseDevDeepLink', () => {
  it('reads the dev commands', () => {
    expect(parseDevDeepLink('anythingllm://dev/seed-demo-threads')).toBe('seed-demo-threads');
    expect(parseDevDeepLink('anythingllm:///dev/remove-demo-threads')).toBe('remove-demo-threads');
    expect(parseDevDeepLink('ANYTHINGLLM://dev/Seed-Demo-Threads?x=1')).toBe('seed-demo-threads');
  });

  it('rejects anything else', () => {
    expect(parseDevDeepLink('anythingllm://dev')).toBeNull();
    expect(parseDevDeepLink('anythingllm://dev/unknown')).toBeNull();
    expect(parseDevDeepLink('anythingllm://pull-hf?repo=a/b')).toBeNull();
    expect(parseDevDeepLink(null)).toBeNull();
  });
});
