import {
  type IActivityNode,
  type IAgentAction,
  type IAgentCalendarEventCitation,
  type IAgentWebSearchCitation,
  type IChatCitation,
  type IDocumentCitation,
  type IThoughtActivity,
  type IToolCallActivity,
  type WorkspaceChatResponseType,
} from '@/database/models/WorkspaceChat';
import { type IAttachment } from '@/utils/AiProviders/baseOpenAILikeProvider';
import { DEMO_IMAGES, type DemoImageName } from './images';

/** Demo thread contents in the shape the chat handler saves - no database or file access, so tests can check them. */
export type DemoChat = { prompt: string; response: WorkspaceChatResponseType };
export type DemoThread = {
  key: string;
  name: string;
  chats: DemoChat[];
  /** Shows the unread dot for this thread in the drawer until it is opened */
  unread?: boolean;
};

/** Generated files the seeder writes to the generated-documents folder before building the threads */
export const DEMO_FILES = {
  txt: { title: 'meeting-notes.txt', fileType: 'text', extension: 'txt', content: 'Meeting notes\n\n- Ship light mode\n- QA every chat object\n' },
  md: { title: 'release-notes.md', fileType: 'text', extension: 'md', content: '# Release notes\n\n- Light mode\n- Demo threads\n' },
  csv: { title: 'q3-sales.csv', fileType: 'csv', extension: 'csv', content: 'region,revenue\nNorth,120000\nSouth,98000\n' },
  json: { title: 'config-export.json', fileType: 'json', extension: 'json', content: '{\n  "theme": "system",\n  "demo": true\n}\n' },
  pdf: { title: 'quarterly-report.pdf', fileType: 'pdf', extension: 'pdf', content: 'Placeholder written by the Light Mode QA demo seed - not a real PDF.\n' },
  docx: { title: 'project-proposal.docx', fileType: 'docx', extension: 'docx', content: 'Placeholder written by the Light Mode QA demo seed - not a real Word file.\n' },
  pptx: { title: 'team-offsite-deck.pptx', fileType: 'pptx', extension: 'pptx', content: 'Placeholder written by the Light Mode QA demo seed - not a real deck.\n' },
  zip: { title: 'archive-backup.zip', fileType: 'file', extension: 'zip', content: 'Placeholder written by the Light Mode QA demo seed.\n' },
  longName: { title: 'a-very-long-generated-filename-that-should-ellipsize-in-the-middle-of-the-card-final-v2.docx', fileType: 'docx', extension: 'docx', content: 'Placeholder written by the Light Mode QA demo seed.\n' },
} as const;
export type DemoFileKey = keyof typeof DEMO_FILES;
export type DemoSavedFile = { storageFilename: string; fileSize: number };

/** A storage name that matches the generated-documents pattern but is never written - the card shows "no longer available" */
export const MISSING_FILE_STORAGE_NAME = 'pdf-00000000-0000-4000-8000-000000000000.pdf';

/** Full-context documents for the Files sheet: `thread` is a DemoThread key, null = every thread */
export const DEMO_DOCUMENTS: { name: string; thread: string | null }[] = [
  { name: 'light-mode-qa-handbook.pdf', thread: null },
  { name: 'light-mode-qa-this-thread.txt', thread: 'attachments' },
  { name: 'light-mode-qa-other-thread.csv', thread: 'markdown' },
];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const F = '```';

let nodeCounter = 0;
const nodeId = () => `demo-node-${++nodeCounter}`;

function metrics(totalTokens = 412, durationMs = 3_200, outputTps = 38.4): WorkspaceChatResponseType['metrics'] {
  const completion = Math.round(totalTokens * 0.6);
  return { prompt_tokens: totalTokens - completion, completion_tokens: completion, total_tokens: totalTokens, outputTps, duration: durationMs };
}

/** A saved reply. `thoughts` / `toolCalls` are back-filled from the activity like `AssistantTurn.finalize` does. */
function reply(textResponse: string, extra: Partial<WorkspaceChatResponseType> = {}): WorkspaceChatResponseType {
  const activity = extra.activity ?? [];
  return {
    textResponse,
    thoughts: activity.filter((n): n is IThoughtActivity => n.type === 'thought').map((n) => n.content),
    toolCalls: activity.filter((n): n is IToolCallActivity => n.type === 'toolCall').map(({ uuid, signature, result }) => ({ uuid, signature, result })),
    metrics: metrics(),
    attachments: [],
    citations: [],
    actions: [],
    activity,
    ...extra,
  };
}

function images(...names: DemoImageName[]): IAttachment[] {
  return names.map((name, index) => ({ name: `${name}-${index + 1}.png`, mime: 'image/png', contentString: DEMO_IMAGES[name] }));
}

/** Lays activity nodes end to end from `start`, each lasting its `ms` */
function timeline(start: number, steps: { node: DistributiveOmit<IActivityNode, 'uuid' | 'startedAt' | 'endedAt'>; ms: number }[]): IActivityNode[] {
  let at = start;
  return steps.map(({ node, ms }) => {
    const stamped = { ...node, uuid: (node as any).requestId ?? nodeId(), startedAt: at, endedAt: at + ms } as IActivityNode;
    at += ms;
    return stamped;
  });
}
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

const thought = (content: string, ms: number) => ({ node: { type: 'thought' as const, content }, ms });
const status = (content: string, ms: number) => ({ node: { type: 'status' as const, content }, ms });
const tool = (signature: string, result: string, ms: number) => ({ node: { type: 'toolCall' as const, signature, result }, ms });
const approval = (skillName: string, approved: boolean | null, ms: number, message?: string) => ({
  node: {
    type: 'toolApproval' as const,
    requestId: nodeId(),
    skillName,
    description: `The assistant wants to run ${skillName}.`,
    payload: { example: true },
    timeoutMs: 60_000,
    approved,
    ...(message ? { message } : {}),
  },
  ms,
});

const docCitation = (name: string, chunk: string, score?: number, uuid = name): IDocumentCitation => ({
  type: 'document',
  document: { uuid, name, chunk, ...(score !== undefined ? { score } : {}) },
});
const webCitation = (url: string, content: string, title?: string): IAgentWebSearchCitation => ({
  type: 'web-search',
  reference: { url, content, ...(title ? { title } : {}) },
});
function calendarCitation(now: number, overrides: Partial<IAgentCalendarEventCitation['event']>): IAgentCalendarEventCitation {
  return {
    type: 'calendar-event',
    event: {
      id: 'demo-event',
      title: 'Design review',
      beginTime: now + DAY,
      endTime: now + DAY + HOUR,
      allDay: false,
      location: '',
      description: '',
      calendarTitle: null,
      calendarColor: null,
      ...overrides,
    },
  };
}

function markdownThread(): DemoThread {
  const headings = [
    '# Heading 1',
    '## Heading 2',
    '### Heading 3',
    '#### Heading 4',
    '##### Heading 5',
    '###### Heading 6',
    '',
    'A paragraph under the headings with **bold**, *italic*, ***bold italic***, ~~strikethrough~~ and `inline code`.',
    'This line ends with two spaces for a hard break  ',
    'and this line follows the break. "Smart quotes" -- and an ellipsis...',
    '',
    'Escaped characters: \\*not italic\\*, \\`not code\\`, \\# not a heading.',
  ].join('\n');

  const lists = [
    'Unordered list:',
    '',
    '- First item',
    '- Second item with **bold** and a [link](https://anythingllm.com)',
    '  - Nested item',
    '    - Deeper nested item',
    '      - Deepest item',
    '  - Back to the second level',
    '- Third item',
    '',
    'Ordered list:',
    '',
    '1. Step one',
    '2. Step two',
    '   1. Sub-step a',
    '   2. Sub-step b',
    '      - Mixed bullet inside a numbered list',
    '3. Step three',
    '',
    'Ordered list starting at 7:',
    '',
    '7. Seven',
    '8. Eight',
    '9. Nine',
    '',
    'A loose list (blank lines between items):',
    '',
    '- Loose one',
    '',
    '- Loose two',
  ].join('\n');

  const links = [
    'Links:',
    '',
    '- Inline link: [AnythingLLM docs](https://docs.anythingllm.com)',
    '- Link with a title: [Mintplex Labs](https://mintplexlabs.com "Mintplex Labs")',
    '- Autolink: <https://github.com/Mintplex-Labs/anythingllm-mobile>',
    '- Bare URL (linkify): https://anythingllm.com/download',
    '- Email: hello@example.com',
    '- **Bold link: [bold](https://example.com)** and *italic link: [italic](https://example.com)*',
  ].join('\n');

  const quotes = [
    '> A blockquote with **bold** text and `inline code`.',
    '> It spans more than one line.',
    '>',
    '> > A nested blockquote inside it.',
    '>',
    '> - A list inside the quote',
    '> - Second item',
    '',
    'Text after the quote.',
    '',
    '---',
    '',
    'Text between two horizontal rules.',
    '',
    '***',
    '',
    'End of the rules.',
  ].join('\n');

  const image = [
    'An image in the reply (markdown image with a data URI):',
    '',
    `![Sunset gradient](${DEMO_IMAGES.sunset})`,
    '',
    'A transparent PNG with a dark circle - it should still be visible in dark mode:',
    '',
    `![Dark circle on transparent](${DEMO_IMAGES.darkOnTransparent})`,
    '',
    'A transparent PNG with a light circle - it should still be visible in light mode:',
    '',
    `![Light circle on transparent](${DEMO_IMAGES.lightOnTransparent})`,
  ].join('\n');

  return {
    key: 'markdown',
    name: 'Markdown',
    chats: [
      { prompt: 'Show me every heading level and inline style.', response: reply(headings) },
      { prompt: 'Now lists: nested, ordered, mixed.', response: reply(lists) },
      { prompt: 'Links of every kind, please.', response: reply(links) },
      { prompt: 'Blockquotes and horizontal rules.', response: reply(quotes) },
      { prompt: 'Can you put images in a reply?', response: reply(image) },
    ],
  };
}

function codeThread(): DemoThread {
  const longLine = 'const result = await someVeryLongFunctionName({ firstArgument: "a fairly long string value", secondArgument: 1234567890, thirdArgument: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }); // this line is intentionally far wider than the screen';
  const code = [
    'JavaScript',
    '',
    `${F}javascript`,
    'function greet(name) {',
    '  return "Hello, " + name + "!";',
    '}',
    'console.log(greet("light mode"));',
    F,
    '',
    'TypeScript:',
    '',
    `${F}typescript`,
    'type Theme = "light" | "dark";',
    'export const pick = (t: Theme): string => (t === "light" ? "#FFFFFF" : "#131314");',
    F,
    '',
    'Python:',
    '',
    `${F}python`,
    'def fib(n: int) -> int:',
    '    return n if n < 2 else fib(n - 1) + fib(n - 2)',
    '',
    'print([fib(i) for i in range(10)])',
    F,
    '',
    'Bash:',
    '',
    `${F}bash`,
    'adb shell am start -W -a android.intent.action.VIEW -d "anythingllm://dev/seed-demo-threads" com.anythingllm',
    F,
    '',
    'JSON:',
    '',
    `${F}json`,
    '{ "theme": "system", "threads": 12, "nested": { "ok": true, "list": [1, 2, 3] } }',
    F,
    '',
    'SQL:',
    '',
    `${F}sql`,
    'SELECT name, COUNT(*) AS chats FROM workspace_threads GROUP BY name ORDER BY chats DESC;',
    F,
    '',
    'Diff:',
    '',
    `${F}diff`,
    '- className="bg-[#1B1B1E]"',
    '+ className="bg-[#1B1B1E] light:bg-[#EDF2FA]"',
    F,
    '',
    'Kotlin and Swift:',
    '',
    `${F}kotlin`,
    'fun main() = println("Hello from Kotlin")',
    F,
    '',
    `${F}swift`,
    'print("Hello from Swift")',
    F,
    '',
    'A fence with no language:',
    '',
    F,
    'plain text in a fence',
    F,
    '',
    'An indented code block (four spaces, rendered with the code_block style):',
    '',
    '    indented code line one',
    '    indented code line two',
  ].join('\n');

  const overflow = [
    'A very long line inside a code block - check that it wraps or scrolls instead of being cut off:',
    '',
    `${F}javascript`,
    longLine,
    F,
    '',
    'A long unbroken URL in a paragraph: https://example.com/a/very/long/path/that/keeps/going/and/going/without/any/spaces/to/break/on/index.html?query=parameters&and=more',
    '',
    'A long word: Pneumonoultramicroscopicsilicovolcanoconiosis-supercalifragilisticexpialidocious-antidisestablishmentarianism.',
    '',
    `Inline code that is long: \`${longLine.slice(0, 120)}\``,
  ].join('\n');

  const tables = [
    'A simple table with column alignment:',
    '',
    '| Left | Center | Right |',
    '|:-----|:------:|------:|',
    '| a | b | 1 |',
    '| longer cell text | **bold** | 22 |',
    '| `code` | [link](https://example.com) | 333 |',
    '| empty -> |  | 4444 |',
    '',
    'A wide table with many columns:',
    '',
    '| Model | Provider | Context | Tools | Vision | Speed | Cost | Notes |',
    '|---|---|---|---|---|---|---|---|',
    '| Qwen3 4B | On-device | 8k | Yes | No | Fast | Free | Runs on CPU |',
    '| Claude | Anthropic | 200k | Yes | Yes | Fast | Paid | Cloud |',
    '| Llama 3 | Ollama | 128k | Yes | No | Varies | Free | Self-hosted on a desktop in the next room |',
  ].join('\n');

  return {
    key: 'code',
    name: 'Code & tables',
    chats: [
      { prompt: 'Show code blocks in several languages.', response: reply(code) },
      { prompt: 'What happens with very long lines?', response: reply(overflow) },
      { prompt: 'Tables please.', response: reply(tables) },
    ],
  };
}

function toolsThread(now: number): DemoThread {
  const t0 = now - 2 * HOUR;
  const longResult = Array.from({ length: 12 }, (_, i) => `Result line ${i + 1}: Lorem ipsum dolor sit amet, consectetur adipiscing elit.`).join('\n');
  const longThought = Array.from({ length: 14 }, (_, i) => `Reasoning line ${i + 1}: weighing the options before answering, so this thought is long enough to clamp.`).join('\n');

  return {
    key: 'tools',
    name: 'Tools & reasoning',
    chats: [
      {
        prompt: 'Think it through (reasoning only, no tools).',
        response: reply('After thinking, the answer is **42**. Tap the "Thought for" header to expand the reasoning.', {
          activity: timeline(t0, [thought('The user wants a reasoned answer. Six times seven is forty-two.', 4_200)]),
        }),
      },
      {
        prompt: 'Search the web and summarise (several tools, statuses and thoughts).',
        response: reply('Here is the summary of what I found. Expand "Worked for" to see each step, its duration and each tool result.', {
          activity: timeline(t0 + 10 * MINUTE, [
            thought('I should search the web first.', 1_800),
            status('Searching the web for "light mode accessibility"', 2_400),
            tool('web_search(query: "light mode accessibility")', 'Found 8 results. Top: WCAG contrast guidelines, Material color system, Apple HIG.', 3_100),
            status('Reading 3 pages', 4_000),
            tool('web_scraping(url: "https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html")', 'Contrast ratio of at least 4.5:1 for normal text and 3:1 for large text.', 2_600),
            thought('I have enough to answer now.', 900),
          ]),
        }),
      },
      {
        prompt: 'Try a tool that fails, then retry.',
        response: reply('The first attempt failed, the retry worked.', {
          activity: timeline(t0 + 20 * MINUTE, [
            tool('get_weather(city: "Atlantis")', 'Error: city "Atlantis" was not found. The tool call failed.', 1_200),
            thought('That city does not exist. I will try a real one.', 700),
            tool('get_weather(city: "Lisbon")', '{"temp_c": 21, "conditions": "Sunny"}', 1_500),
          ]),
        }),
      },
      {
        prompt: 'Run tools that need my approval (one approved, one rejected).',
        response: reply('I sent the email you approved and skipped the calendar change you rejected.', {
          activity: timeline(t0 + 30 * MINUTE, [
            approval('send_email', true, 5_000, 'Approved by user'),
            tool('send_email(to: "sam@example.com", subject: "Notes")', 'Email handed to the mail app.', 800),
            approval('delete_calendar_event', false, 3_000, 'Rejected by user'),
            approval('read_contacts', false, 60_000),
          ]),
        }),
      },
      {
        prompt: 'Long outputs (clamped thought, clamped result, long signature).',
        response: reply('Tap the long thought and the long tool result to expand them.', {
          activity: timeline(t0 + 40 * MINUTE, [
            thought(longThought, 6_000),
            tool('search_documents(query: "every single quarterly report from the last five years including drafts", limit: 50, includeArchived: true, sortBy: "date")', longResult, 2_000),
          ]),
        }),
      },
      {
        prompt: 'Durations in ms, minutes and hours.',
        response: reply('The chain below has steps lasting under a second, minutes, and over an hour.', {
          activity: timeline(t0 + 50 * MINUTE, [
            status('Quick check', 850),
            tool('long_job(kind: "minutes")', 'Done after a few minutes.', 2 * MINUTE + 5_000),
            tool('long_job(kind: "hours")', 'Done after more than an hour.', HOUR + 2 * MINUTE + 3_000),
          ]),
        }),
      },
      {
        prompt: 'Stale states: a tool that never returned and an approval never answered.',
        response: reply('This reply was saved while a tool was still running and an approval was unanswered (normally only seen live). The steps keep their spinners.', {
          activity: [
            ...timeline(t0 + 60 * MINUTE, [tool('slow_tool(input: "never finishes")', '', 1_000)]),
            ...timeline(t0 + 61 * MINUTE, [approval('open_door', null, 1_000)]),
          ],
        }),
      },
      {
        prompt: 'Only tools, no written reply.',
        response: reply('', {
          activity: timeline(t0 + 70 * MINUTE, [tool('create_file(name: "meeting-notes.txt")', 'File created.', 1_000)]),
        }),
      },
    ],
  };
}

function appCardsThread(): DemoThread {
  const appAction = (kind: Extract<IAgentAction, { type: 'app_action' }>['action']['kind'], query: string, app: string | null = null): IAgentAction => ({
    type: 'app_action',
    action: { kind, query, app },
  });
  return {
    key: 'app-cards',
    name: 'App cards',
    chats: [
      {
        prompt: 'Directions to the airport, in Waze and in the default maps app.',
        response: reply('Here are both:', { actions: [appAction('navigate', 'San Francisco International Airport', 'Waze'), appAction('navigate', 'Golden Gate Park')] }),
      },
      { prompt: 'Find a coffee shop nearby.', response: reply('Opening a search for it:', { actions: [appAction('find_place', 'coffee shop near me', 'Google Maps')] }) },
      { prompt: 'Play some jazz on Spotify.', response: reply('Ready when you are:', { actions: [appAction('play_music', 'Kind of Blue - Miles Davis', 'Spotify'), appAction('play_music', 'lofi beats')] }) },
      { prompt: 'Call the office.', response: reply('Tap to dial:', { actions: [appAction('call', '+1 (555) 123-4567')] }) },
      { prompt: 'Find a video on making sourdough.', response: reply('Here is a YouTube search:', { actions: [appAction('watch_video', 'how to make sourdough bread')] }) },
      {
        prompt: 'Open the calculator, and an app I do not have.',
        response: reply('The second one is not installed, so its card shows as unavailable:', {
          actions: [appAction('open_app', 'Calculator'), appAction('open_app', 'Definitely Not Installed App')],
        }),
      },
      {
        prompt: 'A card with a very long destination.',
        response: reply('', { actions: [appAction('navigate', 'The Very Long Named Botanical Garden and Conservatory of Extraordinarily Long Place Names, 1234 Long Street, Springfield')] }),
      },
    ],
  };
}

function draftsThread(now: number): DemoThread {
  const startOfTomorrow = new Date(now + DAY);
  startOfTomorrow.setHours(0, 0, 0, 0);
  const tomorrow10 = startOfTomorrow.getTime() + 10 * HOUR;
  return {
    key: 'drafts',
    name: 'Drafts, reminders & jobs',
    chats: [
      {
        prompt: 'Draft texts: to a contact, to a number, and to nobody yet.',
        response: reply('Three text drafts:', {
          actions: [
            { type: 'text_draft', action: { recipientName: 'Mom', phoneNumber: '+15551234567', body: 'Running 10 minutes late, see you soon!' } },
            { type: 'text_draft', action: { recipientName: null, phoneNumber: '+15559876543', body: 'Your table for two is confirmed for 7pm.' } },
            { type: 'text_draft', action: { recipientName: null, phoneNumber: null, body: 'A very long text message body that will not fit on one line of the card and has to be cut off with an ellipsis at the end.' } },
          ],
        }),
      },
      {
        prompt: 'Draft emails: full, addresses only, and empty.',
        response: reply('Three email drafts:', {
          actions: [
            { type: 'email_draft', action: { recipientName: 'Sarah', to: ['sarah@example.com'], cc: ['team@example.com'], subject: 'Light mode QA results', body: 'Hi Sarah, every chat object renders in both themes.' } },
            { type: 'email_draft', action: { recipientName: null, to: ['a@example.com', 'b@example.com'], cc: [], subject: 'Two recipients, no name', body: '' } },
            { type: 'email_draft', action: { recipientName: null, to: [], cc: [], subject: '', body: 'No subject and no recipient.' } },
          ],
        }),
      },
      {
        prompt: 'Create calendar events: timed, all-day, and recurring with invitees.',
        response: reply('Three event drafts:', {
          actions: [
            { type: 'calendar_event_creation', action: { title: 'Design review', beginTime: tomorrow10, endTime: tomorrow10 + HOUR, eventLocation: 'Room 4B', description: 'Review the light mode screens', allDay: false } },
            { type: 'calendar_event_creation', action: { title: 'Team offsite', beginTime: startOfTomorrow.getTime() + 2 * DAY, endTime: startOfTomorrow.getTime() + 3 * DAY, eventLocation: '', description: 'All day, no location - the description shows instead', allDay: true } },
            {
              type: 'calendar_event_creation',
              action: {
                title: 'Weekly sync',
                beginTime: tomorrow10 + 4 * HOUR,
                endTime: tomorrow10 + 4 * HOUR + 30 * MINUTE,
                eventLocation: 'Video call',
                description: '',
                allDay: false,
                attendees: ['sam@example.com', 'alex@example.com'],
                recurrence: { frequency: 'weekly', interval: 1, byDay: ['MO', 'WE'], count: null, until: null },
                reminderMinutes: [10],
                url: 'https://meet.example.com/abc-defg-hij',
              },
            },
          ],
        }),
      },
      {
        prompt: 'Set reminders: an alarm, a timer, a calendar reminder, and one that already went off.',
        response: reply('Your reminders:', {
          actions: [
            { type: 'reminder_set', action: { kind: 'alarm', label: 'Wake up', fireAt: now + 8 * HOUR, durationSeconds: null, eventId: null } },
            { type: 'reminder_set', action: { kind: 'timer', label: 'Pasta', fireAt: now + 10 * MINUTE, durationSeconds: 600, eventId: null } },
            { type: 'reminder_set', action: { kind: 'calendar', label: 'Renew passport', fireAt: now + 14 * DAY, durationSeconds: null, eventId: 'demo-event' } },
            { type: 'reminder_set', action: { kind: 'timer', label: 'Tea (already went off)', fireAt: now - HOUR, durationSeconds: 180, eventId: null } },
          ],
        }),
      },
      {
        prompt: 'Schedule two jobs.',
        response: reply('Both jobs are scheduled:', {
          actions: [
            { type: 'scheduled_job_created', action: { jobUuid: 'demo-job-1', jobName: 'Morning news digest', schedule: '0 8 * * 1-5' } },
            { type: 'scheduled_job_created', action: { jobUuid: 'demo-job-2', jobName: 'Check the server every 30 minutes and tell me if it is down', schedule: '*/30 * * * *' } },
          ],
        }),
      },
    ],
  };
}

function attachmentsThread(now: number, files: Record<DemoFileKey, DemoSavedFile>): DemoThread {
  const fileAction = (key: DemoFileKey): IAgentAction => ({
    type: 'file_download',
    action: { title: DEMO_FILES[key].title, storageFilename: files[key].storageFilename, fileSize: files[key].fileSize, mimeType: 'application/octet-stream' },
  });
  const manyCitations: IChatCitation[] = [
    docCitation('handbook.pdf', 'Employees may work remotely up to three days a week.', 0.87),
    docCitation('handbook.pdf', 'A second chunk of the same document - the chip counts it once.', 0.71),
    webCitation('https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html', 'The visual presentation of text has a contrast ratio of at least 4.5:1.', 'Understanding Contrast (Minimum)'),
    webCitation('https://developer.android.com/develop/ui/views/theming/darktheme', 'Dark theme is available in Android 10 (API level 29) and higher.'),
    calendarCitation(now, { id: 'demo-event-1', title: 'Design review', location: 'Room 4B', description: 'Review the light mode screens with the team.', calendarTitle: 'Work', calendarColor: '#4285F4' }),
    docCitation('notes.txt', 'A document citation without a score.'),
  ];
  return {
    key: 'attachments',
    name: 'Attachments & citations',
    chats: [
      { prompt: 'One image attached.', response: { ...reply('I can see one image.'), attachments: images('sunset') } },
      { prompt: 'Two images.', response: { ...reply('Two images side by side.'), attachments: images('ocean', 'forest') } },
      { prompt: 'Three images (one tall, two stacked).', response: { ...reply('Three images.'), attachments: images('portrait', 'wide', 'sunset') } },
      { prompt: 'Four images in a grid.', response: { ...reply('Four images.'), attachments: images('sunset', 'ocean', 'forest', 'portrait') } },
      { prompt: 'Six images - the last tile says +2.', response: { ...reply('Six images.'), attachments: images('sunset', 'ocean', 'forest', 'portrait', 'wide', 'sunset') } },
      {
        prompt: 'Transparent images: a dark circle and a light circle, each should be visible on its tile.',
        response: { ...reply('Two transparent PNGs.'), attachments: images('darkOnTransparent', 'lightOnTransparent') },
      },
      {
        prompt: 'An image with a long prompt so the bubble wraps under the image grid and keeps its own width without stretching to the full row.',
        response: { ...reply('Long prompt under one image.'), attachments: images('wide') },
      },
      {
        prompt: 'Answer from my documents and the web (sources chip with +N).',
        response: reply('Remote work is allowed three days a week [1], and text needs a 4.5:1 contrast ratio [2]. Tap **Sources** to open the sheet.', { citations: manyCitations }),
      },
      {
        prompt: 'Sources from one web page, a page with no title, and a malformed URL.',
        response: reply('Web sources only. The last one falls back to a globe icon.', {
          citations: [
            webCitation('https://anythingllm.com', 'AnythingLLM is the all-in-one AI app.', 'AnythingLLM'),
            webCitation('https://docs.anythingllm.com/introduction', 'Documentation home page without a title, so the origin is shown.'),
            webCitation('intranet/wiki/page', 'A malformed URL - the favicon falls back to a globe.', 'Internal wiki'),
          ],
        }),
      },
      {
        prompt: 'What is on my calendar tomorrow?',
        response: reply('You have three events tomorrow. Tap **Sources** to see them.', {
          activity: timeline(now - 5 * MINUTE, [tool('read_calendar(date: "tomorrow")', 'Found 3 events.', 900)]),
          citations: [
            calendarCitation(now, { id: 'demo-event-2', title: 'Standup', beginTime: now + DAY, endTime: now + DAY + 15 * MINUTE, calendarTitle: 'Work', calendarColor: '#0B8043' }),
            calendarCitation(now, { id: 'demo-event-3', title: 'Holiday', allDay: true, beginTime: now + DAY, endTime: now + 2 * DAY, calendarTitle: 'Holidays', calendarColor: '#F4511E' }),
            calendarCitation(now, { id: 'demo-event-4', title: '', location: 'A very long location name that should wrap onto a second line in the sources sheet, 123 Example Street', description: 'Untitled event with a long description. '.repeat(6) }),
          ],
        }),
      },
      {
        prompt: 'Generate files of every type.',
        response: reply('Here are the files. The last one was cleared from storage and shows as unavailable; one has no size.', {
          actions: [
            fileAction('txt'),
            fileAction('md'),
            fileAction('csv'),
            fileAction('json'),
            fileAction('pdf'),
            fileAction('docx'),
            fileAction('pptx'),
            fileAction('zip'),
            fileAction('longName'),
            { type: 'file_download', action: { title: 'no-size.txt', storageFilename: files.txt.storageFilename, fileSize: 0, mimeType: 'text/plain' } },
            { type: 'file_download', action: { title: 'deleted-report.pdf', storageFilename: MISSING_FILE_STORAGE_NAME, fileSize: 52_000, mimeType: 'application/pdf' } },
          ],
        }),
      },
      {
        prompt: 'Which files are attached to this workspace?',
        response: reply('Open the prompt settings (sliders icon) > Files to see the attached documents: one for every thread, one for this thread, and one greyed out because it belongs to another thread.'),
      },
    ],
  };
}

function errorsThread(now: number): DemoThread {
  const jsonError = JSON.stringify({
    error: { message: 'This model\'s maximum context length is 8192 tokens. However, your messages resulted in 12034 tokens.', type: 'invalid_request_error', param: 'messages', code: 'context_length_exceeded' },
    request_id: 'req_0123456789abcdef',
    details: Array.from({ length: 6 }, (_, i) => `detail line ${i + 1}`),
  }, null, 2);
  return {
    key: 'errors',
    name: 'Errors & states',
    unread: true,
    chats: [
      { prompt: 'Trigger a short error.', response: reply('Could not connect to the model. Check your internet connection.', { error: true }) },
      { prompt: 'Trigger a long provider error (tap it to expand).', response: reply(jsonError, { error: true }) },
      { prompt: 'Time out.', response: reply('The request timed out before a response was received. Connection may be lost.', { error: true }) },
      {
        prompt: 'Fail after some tool calls.',
        response: reply('The model stopped responding while summarising the results.', {
          error: true,
          activity: timeline(now - 30 * MINUTE, [
            status('Searching the web', 1_500),
            tool('web_search(query: "light mode")', 'Found 5 results.', 2_000),
          ]),
        }),
      },
      { prompt: 'A reply with big metrics (tap the reply to show them).', response: reply('Tap this text to toggle the metrics footer. These numbers are large to check formatting.', { metrics: metrics(1_234_567, 754_000, 1234.56) }) },
      { prompt: 'A reply with zero metrics.', response: reply('Tap to show metrics that are all zero.', { metrics: metrics(0, 0, 0) }) },
      { prompt: 'A reply whose tap shows nothing (no metrics saved).', response: { ...reply('This row has no metrics, so tapping it does nothing.'), metrics: undefined as unknown as WorkspaceChatResponseType['metrics'] } },
      { prompt: 'A reply with no text at all, only a card.', response: reply('', { actions: [{ type: 'reminder_set', action: { kind: 'alarm', label: 'Card only', fireAt: now + 3 * HOUR, durationSeconds: null, eventId: null } }] }) },
      { prompt: 'Long-press me or the reply to open the message actions sheet (copy, retry, fork, delete).', response: reply('Long-press here too.') },
    ],
  };
}

function languagesThread(): DemoThread {
  const longParagraph = 'This is a very long message used to check wrapping, scrolling and the bubble width. '.repeat(40);
  const longWord = 'Unbreakable' + 'x'.repeat(200);
  return {
    key: 'languages',
    name: 'Languages & long text',
    chats: [
      { prompt: 'مرحبا! كيف حالك اليوم؟ هذا نص باللغة العربية من اليمين إلى اليسار.', response: reply('أنا بخير، شكرا لك! هذه **فقرة عربية** مع `رمز` و[رابط](https://example.com).\n\n- عنصر أول\n- عنصر ثاني\n\n> اقتباس باللغة العربية') },
      { prompt: 'שלום! זה טקסט בעברית מימין לשמאל.', response: reply('שלום! זו **פסקה בעברית** עם רשימה:\n\n1. ראשון\n2. שני') },
      { prompt: 'Mixed: English then العربية then English again.', response: reply('Mixed direction: Hello مرحبا World عالم 123 ٤٥٦.') },
      { prompt: '🎉🚀✨ Emoji test 👩‍💻👨‍👩‍👧‍👦🏳️‍🌈 🇯🇵🇧🇷', response: reply('Emoji everywhere 😀😃😄😁😆 — skin tones 👍🏻👍🏽👍🏿 — flags 🇺🇸🇫🇷🇩🇪 — ZWJ 👩‍🔬🧑‍🚀\n\n| Emoji | Name |\n|---|---|\n| 🌞 | Light |\n| 🌚 | Dark |') },
      { prompt: '日本語、中文、한국어のテキスト。', response: reply('これは日本語の段落です。这是中文段落。이것은 한국어 단락입니다。\n\n- 項目一\n- 项目二\n- 항목 셋') },
      { prompt: 'Hindi and Thai: नमस्ते दुनिया · สวัสดีชาวโลก', response: reply('नमस्ते! यह हिंदी में एक वाक्य है। สวัสดีครับ นี่คือประโยคภาษาไทย') },
      { prompt: longParagraph, response: reply(longParagraph + '\n\n' + longParagraph) },
      { prompt: longWord, response: reply(longWord) },
    ],
  };
}

function legacyThread(): DemoThread {
  const legacy = (textResponse: string, extra: Partial<WorkspaceChatResponseType>): WorkspaceChatResponseType => {
    const response = reply(textResponse, extra);
    delete response.activity;
    return response;
  };
  return {
    key: 'legacy',
    name: 'Legacy rows',
    chats: [
      {
        prompt: 'Old row: thoughts and tool calls but no activity timeline.',
        response: legacy('Rows saved before the activity timeline existed rebuild it from `thoughts` and `toolCalls`, with no durations (header says "Thoughts").', {
          thoughts: ['<think>The old format kept the think tags around the reasoning.</think>'],
          toolCalls: [{ uuid: 'legacy-call-1', signature: 'web_search(query: "old format")', result: 'An old tool result.' }],
        }),
      },
      { prompt: 'Old row: thoughts only.', response: legacy('Only a legacy thought.', { thoughts: ['Plain legacy thought without tags.'] }) },
      {
        prompt: 'Old sms: and mailto: link actions.',
        response: reply('These were saved as links by the old draft tools and still render as draft cards.', {
          actions: [
            { type: 'sms', action: { title: 'Text Alex', link: 'sms:+15551112222?body=See%20you%20at%206' } },
            { type: 'email', action: { title: 'Email Jordan', link: 'mailto:jordan@example.com?subject=Old%20draft&body=Saved%20as%20a%20mailto%20link' } },
          ],
        }),
      },
      {
        prompt: 'An action type the app does not know (link chip fallback).',
        response: reply('Unknown action types with a title and link render as a link chip:', {
          actions: [{ type: 'link', action: { title: 'Open anythingllm.com', link: 'https://anythingllm.com' } } as unknown as IAgentAction],
        }),
      },
    ],
  };
}

function kitchenSinkThread(now: number, files: Record<DemoFileKey, DemoSavedFile>): DemoThread {
  const text = [
    '## Everything at once',
    '',
    'A reply with **markdown**, a list, code, a table, every card type and sources.',
    '',
    '1. First',
    '2. Second',
    '   - nested',
    '',
    '> A quote with a [link](https://anythingllm.com).',
    '',
    `${F}typescript`,
    'const theme: "light" | "dark" = "light";',
    F,
    '',
    '| Key | Value |',
    '|---|---|',
    '| theme | `system` |',
    '',
    '---',
    '',
    'Done.',
  ].join('\n');
  return {
    key: 'kitchen-sink',
    name: 'Kitchen sink',
    chats: [
      {
        prompt: 'Do everything: think, use tools, write markdown, make files, drafts, reminders and cite sources.',
        response: {
          ...reply(text, {
            activity: timeline(now - 10 * MINUTE, [
              thought('Planning a reply that uses every feature.', 1_200),
              status('Searching documents', 800),
              tool('search_documents(query: "theme")', 'Found 2 chunks.', 1_100),
              approval('create_file', true, 2_000, 'Approved by user'),
              tool('create_file(name: "quarterly-report.pdf")', 'File saved.', 1_300),
              thought('Writing the answer now.', 600),
            ]),
            actions: [
              { type: 'file_download', action: { title: DEMO_FILES.pdf.title, storageFilename: files.pdf.storageFilename, fileSize: files.pdf.fileSize, mimeType: 'application/pdf' } },
              { type: 'scheduled_job_created', action: { jobUuid: 'demo-job-3', jobName: 'Weekly summary', schedule: '0 17 * * 5' } },
              { type: 'reminder_set', action: { kind: 'alarm', label: 'Stand up and stretch', fireAt: now + 2 * HOUR, durationSeconds: null, eventId: null } },
              { type: 'app_action', action: { kind: 'play_music', query: 'Focus playlist', app: null } },
              { type: 'text_draft', action: { recipientName: 'Alex', phoneNumber: null, body: 'Kitchen sink is ready for review.' } },
              { type: 'email_draft', action: { recipientName: 'QA', to: ['qa@example.com'], cc: [], subject: 'Kitchen sink', body: 'Please check both themes.' } },
              { type: 'calendar_event_creation', action: { title: 'QA pass', beginTime: now + DAY, endTime: now + DAY + HOUR, eventLocation: 'Anywhere', description: '', allDay: false } },
              { type: 'link', action: { title: 'Link chip', link: 'https://anythingllm.com' } } as unknown as IAgentAction,
            ],
            citations: [
              docCitation('handbook.pdf', 'Theme follows the system setting.', 0.92),
              webCitation('https://anythingllm.com', 'AnythingLLM home page.', 'AnythingLLM'),
              calendarCitation(now, { id: 'demo-event-5', title: 'QA pass', calendarTitle: 'Work', calendarColor: '#8E24AA' }),
              webCitation('https://github.com/Mintplex-Labs/anythingllm-mobile', 'Source code.', 'GitHub'),
            ],
          }),
          attachments: images('sunset', 'ocean'),
        },
      },
      { prompt: 'And an error after all that.', response: reply('Something went wrong on the second turn.', { error: true }) },
    ],
  };
}

function longScrollThread(): DemoThread {
  return {
    key: 'long-scroll',
    name: 'Long scroll',
    chats: Array.from({ length: 40 }, (_, i) => ({
      prompt: `Message ${i + 1} of 40 - scroll up to see the jump-to-bottom button.`,
      response: reply(`Reply ${i + 1}. ${i % 3 === 0 ? 'Some **bold** text and `code`.' : 'Plain text.'}`),
    })),
  };
}

function emptyThread(): DemoThread {
  return { key: 'empty', name: 'Empty thread', chats: [] };
}

/** Every demo thread, in drawer order. `files` holds what the seeder wrote for each `DEMO_FILES` entry. */
export function buildDemoThreads({ now, files }: { now: number; files: Record<DemoFileKey, DemoSavedFile> }): DemoThread[] {
  nodeCounter = 0;
  return [
    markdownThread(),
    codeThread(),
    toolsThread(now),
    appCardsThread(),
    draftsThread(now),
    attachmentsThread(now, files),
    errorsThread(now),
    languagesThread(),
    legacyThread(),
    kitchenSinkThread(now, files),
    longScrollThread(),
    emptyThread(),
  ];
}
