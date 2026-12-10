import AsyncStorage from '@react-native-async-storage/async-storage';
import { deviceLocales } from '@/i18n';

/**
 * The language the speech recognizer listens for when dictating a prompt. Kept apart from the app
 * language on purpose: people often read the UI in one language and speak in another.
 *
 * Unset (the default) follows the device locale, so dictation works in the user's language without
 * touching any setting. Settings > Voice input language can pin one of SPEECH_LANGUAGES instead.
 */

export type SpeechLanguage = {
  /** BCP 47 tag handed to the recognizer, eg. "pt-BR" */
  code: string;
  nativeName: string;
  englishName: string;
};

const STORAGE_KEY = 'speech_language';
const FALLBACK_SPEECH_LANGUAGE = 'en-US';

/** Languages offered in Settings. Names are the language's own, so they are not translated. */
export const SPEECH_LANGUAGES: SpeechLanguage[] = [
  { code: 'ar-SA', nativeName: 'العربية', englishName: 'Arabic' },
  { code: 'bn-IN', nativeName: 'বাংলা', englishName: 'Bengali' },
  { code: 'ca-ES', nativeName: 'Català', englishName: 'Catalan' },
  { code: 'cs-CZ', nativeName: 'Čeština', englishName: 'Czech' },
  { code: 'da-DK', nativeName: 'Dansk', englishName: 'Danish' },
  { code: 'de-DE', nativeName: 'Deutsch', englishName: 'German' },
  { code: 'el-GR', nativeName: 'Ελληνικά', englishName: 'Greek' },
  { code: 'en-AU', nativeName: 'English (Australia)', englishName: 'English (Australia)' },
  { code: 'en-GB', nativeName: 'English (UK)', englishName: 'English (UK)' },
  { code: 'en-IN', nativeName: 'English (India)', englishName: 'English (India)' },
  { code: 'en-US', nativeName: 'English (US)', englishName: 'English (US)' },
  { code: 'es-ES', nativeName: 'Español (España)', englishName: 'Spanish (Spain)' },
  { code: 'es-MX', nativeName: 'Español (México)', englishName: 'Spanish (Mexico)' },
  { code: 'fa-IR', nativeName: 'فارسی', englishName: 'Persian' },
  { code: 'fi-FI', nativeName: 'Suomi', englishName: 'Finnish' },
  { code: 'fil-PH', nativeName: 'Filipino', englishName: 'Filipino' },
  { code: 'fr-CA', nativeName: 'Français (Canada)', englishName: 'French (Canada)' },
  { code: 'fr-FR', nativeName: 'Français (France)', englishName: 'French (France)' },
  { code: 'he-IL', nativeName: 'עברית', englishName: 'Hebrew' },
  { code: 'hi-IN', nativeName: 'हिन्दी', englishName: 'Hindi' },
  { code: 'hu-HU', nativeName: 'Magyar', englishName: 'Hungarian' },
  { code: 'id-ID', nativeName: 'Bahasa Indonesia', englishName: 'Indonesian' },
  { code: 'it-IT', nativeName: 'Italiano', englishName: 'Italian' },
  { code: 'ja-JP', nativeName: '日本語', englishName: 'Japanese' },
  { code: 'ko-KR', nativeName: '한국어', englishName: 'Korean' },
  { code: 'ms-MY', nativeName: 'Bahasa Melayu', englishName: 'Malay' },
  { code: 'nb-NO', nativeName: 'Norsk bokmål', englishName: 'Norwegian Bokmål' },
  { code: 'nl-NL', nativeName: 'Nederlands', englishName: 'Dutch' },
  { code: 'pl-PL', nativeName: 'Polski', englishName: 'Polish' },
  { code: 'pt-BR', nativeName: 'Português (Brasil)', englishName: 'Portuguese (Brazil)' },
  { code: 'pt-PT', nativeName: 'Português (Portugal)', englishName: 'Portuguese (Portugal)' },
  { code: 'ro-RO', nativeName: 'Română', englishName: 'Romanian' },
  { code: 'ru-RU', nativeName: 'Русский', englishName: 'Russian' },
  { code: 'sk-SK', nativeName: 'Slovenčina', englishName: 'Slovak' },
  { code: 'sv-SE', nativeName: 'Svenska', englishName: 'Swedish' },
  { code: 'ta-IN', nativeName: 'தமிழ்', englishName: 'Tamil' },
  { code: 'th-TH', nativeName: 'ไทย', englishName: 'Thai' },
  { code: 'tr-TR', nativeName: 'Türkçe', englishName: 'Turkish' },
  { code: 'uk-UA', nativeName: 'Українська', englishName: 'Ukrainian' },
  { code: 'ur-PK', nativeName: 'اردو', englishName: 'Urdu' },
  { code: 'vi-VN', nativeName: 'Tiếng Việt', englishName: 'Vietnamese' },
  { code: 'zh-CN', nativeName: '中文 (普通话)', englishName: 'Chinese (Mandarin)' },
  { code: 'zh-TW', nativeName: '中文 (台灣)', englishName: 'Chinese (Taiwan)' },
  { code: 'yue-HK', nativeName: '粵語 (香港)', englishName: 'Cantonese (Hong Kong)' },
];

/**
 * Turn an OS locale into a BCP 47 tag the recognizer accepts. Android reports `Locale.toString()`
 * ("ru_RU", "sr_RS_#Latn", "en_US_#u-fw-mon") and iOS may add keywords ("en_US@rg=gbzzzz").
 */
export function toSpeechLocale(locale: string): string | null {
  const tag = locale.split(/[#@]/)[0].replace(/_/g, '-').replace(/-+$/, '');
  return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i.test(tag) ? tag : null;
}

/** The device's preferred locale as a recognizer tag, eg. "ru-RU" - English (US) if none is usable. */
export function deviceSpeechLanguage(): string {
  for (const locale of deviceLocales()) {
    const tag = toSpeechLocale(locale);
    if (tag) return tag;
  }
  return FALLBACK_SPEECH_LANGUAGE;
}

/** The language picked in Settings, or null when dictation follows the device. */
export async function getSavedSpeechLanguage(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Pin dictation to a language, or pass null to follow the device again. */
export async function setSpeechLanguage(code: string | null): Promise<void> {
  if (code) await AsyncStorage.setItem(STORAGE_KEY, code);
  else await AsyncStorage.removeItem(STORAGE_KEY);
}

/** The tag to start the recognizer with right now. */
export async function resolveSpeechLanguage(): Promise<string> {
  return (await getSavedSpeechLanguage()) ?? deviceSpeechLanguage();
}

export function findSpeechLanguage(code: string | null | undefined): SpeechLanguage | undefined {
  if (!code) return undefined;
  const lower = code.toLowerCase();
  return SPEECH_LANGUAGES.find(lang => lang.code.toLowerCase() === lower);
}
