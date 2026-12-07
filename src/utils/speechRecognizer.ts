import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, Platform } from 'react-native';

/**
 * The speech recognizer (an installed Android RecognitionService) that transcribes dictation.
 *
 * Unset (the default) uses Google's recognizer whenever one is installed, and the system default only
 * when none is. The system default is not trusted on its own: some OEM builds make their own engine
 * the default, and it refuses other apps or is not there at all, so the mic did nothing. Settings >
 * Voice input engine can pin any installed recognizer instead. Android only; iOS has one recognizer.
 */

export type SpeechRecognizerInfo = {
  /** Flattened ComponentName, eg. "com.google.android.tts/com.google...GoogleTTSRecognitionService" */
  component: string;
  packageName: string;
  /** Name of the app that provides the recognizer */
  appLabel: string;
  /** Name of the recognizer service itself, often the same as appLabel */
  serviceLabel: string;
};

export type SpeechRecognizers = {
  /** Installed recognizers, Google's first. Leaves out AnythingLLM's own assistant forwarder. */
  recognizers: SpeechRecognizerInfo[];
  /** What dictation uses when none is picked, or null when that is the system default. */
  automatic: string | null;
};

const STORAGE_KEY = 'speech_recognizer';

/** The recognizer picked in Settings, or null to use Google's. */
export async function getSavedSpeechRecognizer(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Pin dictation to a recognizer, or pass null to go back to Google's. */
export async function setSpeechRecognizer(component: string | null): Promise<void> {
  if (component) await AsyncStorage.setItem(STORAGE_KEY, component);
  else await AsyncStorage.removeItem(STORAGE_KEY);
}

export async function listSpeechRecognizers(): Promise<SpeechRecognizers> {
  if (Platform.OS !== 'android') return { recognizers: [], automatic: null };
  try {
    return await NativeModules.Voice.getRecognizers();
  } catch (e) {
    console.warn('[STT] could not list recognizers', e);
    return { recognizers: [], automatic: null };
  }
}

export function recognizerName(recognizer: SpeechRecognizerInfo | undefined): string | undefined {
  return recognizer?.appLabel || recognizer?.serviceLabel || recognizer?.packageName;
}
