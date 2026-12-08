/**
 * @format
 */

// Before anything else: React Native feature flags can only be overridden before the first one is read.
import './src/utils/reactNativeFeatureFlags';
import {AppRegistry} from 'react-native';
// Loaded before the rest so Crashlytics' global error handler is in place before any app code runs.
import './src/utils/Telemetry';
// Web globals (URL, streams, TextEncoder, crypto, Buffer). Loaded here rather than only through App so the
// headless scheduled-jobs task, which never loads App, gets them too.
import './src/utils/polyfills';
// Theme: the system's on import (dark when the device has none), then the one picked in Settings (if any).
import {hydrateThemePreference} from './src/utils/themePreference';
// UI language: detected from the device on import, then switched to the one picked in Settings (if any).
import {hydrateLanguage} from './src/i18n';
import notifee from '@notifee/react-native';
import {name as appName} from './app.json';
import {SCHEDULED_JOBS_HEADLESS_TASK} from './src/utils/ScheduledJobs/headlessTask';

hydrateLanguage();
hydrateThemePreference();

// Notifee requires a background handler to be registered at module scope. Taps on our
// notifications are handled in-app (`useNotificationTapNavigation`): while the app is alive they
// arrive as foreground events, and after a cold start via `getInitialNotification`.
notifee.onBackgroundEvent(async () => {});

// Scheduled jobs that come due while the app is closed. Android's WorkManager starts the React
// runtime without any UI and runs this task (see android/.../scheduledjobs/ScheduledJobsWorker.kt).
// The scheduler is required inside the provider for the same reason as the root components below: it pulls in
// the database, AI providers and tools, and a throw there must not stop index.js before registration.
AppRegistry.registerHeadlessTask(
  SCHEDULED_JOBS_HEADLESS_TASK,
  () => require('./src/utils/ScheduledJobs/scheduler').runHeadlessScheduledJobs,
);

// Root components are required inside the provider, not imported at the top. If a module in their import
// tree throws while loading, registration still happens and the error surfaces from runApplication with its
// real message and stack, instead of a generic `"AnythingLLM" has not been registered` crash that hides it.
AppRegistry.registerComponent(appName, () => require('./App').default);

// Quick Actions card (Android): the "Ask with AnythingLLM" entry in the text-selection toolbar of other apps.
// Rendered by quickcontext/QuickContextActivity.kt in the same JS runtime as the main app.
AppRegistry.registerComponent('AnythingLLMQuickContext', () => require('./src/quickContext/QuickContextApp').default);

// Digital assistant overlay (Android): opened by the assist gesture once AnythingLLM is the default assistant app.
// Rendered by assistant/AssistantActivity.kt in the same JS runtime as the main app.
AppRegistry.registerComponent('AnythingLLMAssistant', () => require('./src/assistant/AssistantApp').default);
