const mockDeviceLocales = jest.fn<string[], []>();
jest.mock('@/i18n', () => ({ __esModule: true, deviceLocales: () => mockDeviceLocales() }));

import {
  SPEECH_LANGUAGES,
  deviceSpeechLanguage,
  findSpeechLanguage,
  getSavedSpeechLanguage,
  resolveSpeechLanguage,
  setSpeechLanguage,
  toSpeechLocale,
} from '@/utils/speechLanguage';

beforeEach(async () => {
  mockDeviceLocales.mockReset();
  await setSpeechLanguage(null);
});

describe('toSpeechLocale', () => {
  it('turns OS locale identifiers into BCP 47 tags', () => {
    expect(toSpeechLocale('ru_RU')).toBe('ru-RU');
    expect(toSpeechLocale('pt-BR')).toBe('pt-BR');
    expect(toSpeechLocale('fr')).toBe('fr');
  });

  it('drops Android script/extension suffixes and iOS keywords', () => {
    expect(toSpeechLocale('sr_RS_#Latn')).toBe('sr-RS');
    expect(toSpeechLocale('en_US_#u-fw-mon')).toBe('en-US');
    expect(toSpeechLocale('en_US@rg=gbzzzz')).toBe('en-US');
  });

  it('rejects values that are not locales', () => {
    expect(toSpeechLocale('')).toBeNull();
    expect(toSpeechLocale('#Latn')).toBeNull();
    expect(toSpeechLocale('not a locale')).toBeNull();
  });
});

describe('deviceSpeechLanguage', () => {
  it('uses the first usable device locale', () => {
    mockDeviceLocales.mockReturnValue(['', 'ru_RU', 'en-US']);
    expect(deviceSpeechLanguage()).toBe('ru-RU');
  });

  it('falls back to English (US) when the device reports nothing usable', () => {
    mockDeviceLocales.mockReturnValue([]);
    expect(deviceSpeechLanguage()).toBe('en-US');
  });
});

describe('resolveSpeechLanguage', () => {
  it('follows the device until a language is picked', async () => {
    mockDeviceLocales.mockReturnValue(['fr_CA']);
    expect(await getSavedSpeechLanguage()).toBeNull();
    expect(await resolveSpeechLanguage()).toBe('fr-CA');
  });

  it('uses the picked language over the device, and the device again once cleared', async () => {
    mockDeviceLocales.mockReturnValue(['fr_CA']);
    await setSpeechLanguage('de-DE');
    expect(await resolveSpeechLanguage()).toBe('de-DE');
    await setSpeechLanguage(null);
    expect(await resolveSpeechLanguage()).toBe('fr-CA');
  });
});

describe('SPEECH_LANGUAGES', () => {
  it('only holds unique, valid tags', () => {
    const codes = SPEECH_LANGUAGES.map(lang => lang.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(toSpeechLocale(code)).toBe(code);
  });

  it('finds a language by tag, ignoring case', () => {
    expect(findSpeechLanguage('ru-ru')?.englishName).toBe('Russian');
    expect(findSpeechLanguage('xx-XX')).toBeUndefined();
    expect(findSpeechLanguage(null)).toBeUndefined();
  });
});
