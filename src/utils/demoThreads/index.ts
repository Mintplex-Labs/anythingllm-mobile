import { database } from '@/database';
import Workspace from '@/database/models/Workspace';
import WorkspaceThread from '@/database/models/WorkspaceThread';
import WorkspaceChat from '@/database/models/WorkspaceChat';
import Document from '@/database/models/Document';
import uiStore from '@/store/UIStore';
import { generateUUID } from '@/utils/constants';
import { saveGeneratedDocument } from '@/utils/fs/generatedDocuments';
import type { ChatRouteParams } from '@/utils/defaultChatRoute';
import { buildDemoThreads, DEMO_DOCUMENTS, DEMO_FILES, type DemoFileKey, type DemoSavedFile } from './data';

/** Developer-only workspace whose threads hold every kind of object the chat history renders. */
export const DEMO_WORKSPACE_NAME = 'Light Mode QA';
export const DEMO_WORKSPACE_SLUG = 'light-mode-qa-demo-threads';

function log(message: string, ...args: any[]) {
  console.log(`\x1b[35m[DemoThreads]\x1b[0m ${message}`, ...args);
}

/** Deletes the demo workspace and everything in it. Resolves false when there was none. */
export async function removeDemoThreads(): Promise<boolean> {
  const existing = await Workspace.first([{ field: 'slug', value: DEMO_WORKSPACE_SLUG }]);
  if (!existing) return false;
  const removed = await Workspace.delete([{ field: 'slug', value: DEMO_WORKSPACE_SLUG }]);
  if (removed) {
    uiStore.emitter.emit('workspaceUpdate', { type: 'remove-workspace', details: { workspaceSlug: DEMO_WORKSPACE_SLUG } });
    log('Removed demo workspace');
  }
  return !!removed;
}

/** Creates (or recreates) the demo workspace. Resolves to the route of its first thread. */
export async function seedDemoThreads(): Promise<ChatRouteParams> {
  await removeDemoThreads();

  const files = {} as Record<DemoFileKey, DemoSavedFile>;
  for (const [key, spec] of Object.entries(DEMO_FILES) as [DemoFileKey, (typeof DEMO_FILES)[DemoFileKey]][]) {
    const saved = await saveGeneratedDocument({
      fileType: spec.fileType,
      extension: spec.extension,
      displayFilename: spec.title,
      content: spec.content,
      encoding: 'utf8',
    });
    files[key] = { storageFilename: saved.storageFilename, fileSize: saved.fileSize };
  }

  const now = Date.now();
  const threads = buildDemoThreads({ now, files }).map((thread) => ({ ...thread, slug: generateUUID() }));
  const threadSlugByKey = Object.fromEntries(threads.map((thread) => [thread.key, thread.slug]));
  // Stamped a month back, in order, so the demo never counts as the user's latest conversation.
  const totalChats = threads.reduce((sum, thread) => sum + thread.chats.length, 0);
  let chatTime = now - 30 * 24 * 60 * 60_000;

  await database.write(async () => {
    const workspaces = database.get(Workspace.table);
    const threadCollection = database.get(WorkspaceThread.table);
    const chats = database.get(WorkspaceChat.table);
    const documents = database.get(Document.table);

    await database.batch([
      workspaces.prepareCreate((record: any) => {
        record.name = DEMO_WORKSPACE_NAME;
        record.slug = DEMO_WORKSPACE_SLUG;
        record.systemPrompt = Workspace.defaultSystemPrompt;
        record.temperature = Workspace.defaultTemperature;
        record.contextLength = Workspace.defaultContextLength;
        record.maxToolCalls = null;
        record.isRemote = false;
        record.remoteConfig = null;
        record.createdAt = now;
      }),
      ...threads.map((thread, index) => threadCollection.prepareCreate((record: any) => {
        record.name = thread.name;
        record.slug = thread.slug;
        record.workspaceSlug = DEMO_WORKSPACE_SLUG;
        record.isRemote = false;
        record.remoteConfig = null;
        record.unreadAt = thread.unread ? now : null;
        record.createdAt = now + index;
      })),
      ...threads.flatMap((thread) => thread.chats.map((chat) => {
        const createdAt = (chatTime += 1_000);
        return chats.prepareCreate((record: any) => {
          record.uuid = generateUUID();
          record.workspaceThreadSlug = thread.slug;
          record.prompt = chat.prompt;
          record.response = chat.response;
          record.createdAt = createdAt;
        });
      })),
      ...DEMO_DOCUMENTS.map((document, index) => documents.prepareCreate((record: any) => {
        record.name = document.name;
        record.uuid = generateUUID();
        record.workspaceSlug = DEMO_WORKSPACE_SLUG;
        record.threadSlug = document.thread ? threadSlugByKey[document.thread] ?? null : null;
        record.vectorBoxIds = [];
        record.createdAt = now + index;
      })),
    ]);
  });

  uiStore.emitter.emit('workspaceUpdate', {
    type: 'add-workspace',
    details: { name: DEMO_WORKSPACE_NAME, slug: DEMO_WORKSPACE_SLUG, createdAt: now },
  });
  log(`Seeded ${threads.length} threads with ${totalChats} chats`);
  return { wsSlug: DEMO_WORKSPACE_SLUG, threadSlug: threads[0].slug };
}
