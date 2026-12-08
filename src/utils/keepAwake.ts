import { NativeModules } from 'react-native';
const { KeepAwakeModule } = NativeModules;

if (!KeepAwakeModule) {
  console.warn(
    'KeepAwakeModule is not available. Make sure:\n' +
    '- You rebuilt the app after adding the native modules\n' +
    '- The native module is properly linked\n' +
    '- You are not using Expo managed workflow',
  );
}

/**
 * Holders currently keeping the screen on. Chats (several can reply at once), model downloads and
 * scheduled jobs overlap, so the screen may sleep only when the last of them lets go.
 */
let holders = 0;

/**
 * Activates keep awake functionality to prevent the screen from going to sleep.
 * Every call must be paired with one `deactivateKeepAwake`.
 * @throws {Error} If the native module fails to activate
 */
export const activateKeepAwake = (): void => {
  try {
    if (holders === 0) KeepAwakeModule.activate();
    holders++;
  } catch (error) {
    console.error('Failed to activate keep awake:', error);
    throw error;
  }
};

/**
 * Releases one hold from `activateKeepAwake`; the screen may sleep once none remain.
 * @throws {Error} If the native module fails to deactivate
 */
export const deactivateKeepAwake = (): void => {
  if (holders === 0) return;
  holders--;
  if (holders > 0) return;
  try {
    KeepAwakeModule.deactivate();
  } catch (error) {
    console.error('Failed to deactivate keep awake:', error);
    throw error;
  }
};
