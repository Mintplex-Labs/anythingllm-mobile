import { Database } from '@nozbe/watermelondb';
import SQLiteAdapter from '@nozbe/watermelondb/adapters/sqlite';
import schema from './schema';
import migrations from './migrations';

// models
import Workspace from './models/Workspace';
import WorkspaceThread from './models/WorkspaceThread';
import Document from './models/Document';
import WorkspaceChat from './models/WorkspaceChat';
import Memory from './models/Memory';
import ScheduledJob from './models/ScheduledJob';
import ScheduledJobRun from './models/ScheduledJobRun';
import WorkspaceChatSummary from './models/WorkspaceChatSummary';

const adapter = new SQLiteAdapter({
  schema,
  migrations,
  dbName: 'anythingllm',
  jsi: true, // enable JSI for better performance if available
  onSetUpError: error => console.error('Database setup error:', error),
});

export const database = new Database({
  adapter,
  modelClasses: [Workspace, WorkspaceThread, Document, WorkspaceChat, Memory, ScheduledJob, ScheduledJobRun, WorkspaceChatSummary],
});

export const databaseTables = [Workspace.table, WorkspaceThread.table, Document.table, WorkspaceChat.table, Memory.table, ScheduledJob.table, ScheduledJobRun.table, WorkspaceChatSummary.table];