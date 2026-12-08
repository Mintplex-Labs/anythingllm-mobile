jest.mock('react-native', () => ({ NativeModules: {}, Platform: { OS: 'android' }, Linking: {}, Share: {} }));
jest.mock('@react-native-async-storage/async-storage', () => ({}));

import { normalizeAppAction } from '../appActions';

describe('normalizeAppAction', () => {
  it('keeps the app the user named for maps and music', () => {
    expect(normalizeAppAction({ action: 'navigate', query: ' SFO airport ', app: 'Waze' }))
      .toEqual({ ok: true, action: { kind: 'navigate', query: 'SFO airport', app: 'Waze' } });
    expect(normalizeAppAction({ action: 'play_music', query: 'Abbey Road' }))
      .toEqual({ ok: true, action: { kind: 'play_music', query: 'Abbey Road', app: null } });
  });

  it('rejects an action that is not on the list', () => {
    const result = normalizeAppAction({ action: 'open_url', query: 'https://example.com' });
    expect(result.ok).toBe(false);
  });

  it('rejects a missing query', () => {
    expect(normalizeAppAction({ action: 'find_place', query: '  ' }).ok).toBe(false);
  });

  it('only calls phone numbers, never names', () => {
    expect(normalizeAppAction({ action: 'call', query: 'Mom' }).ok).toBe(false);
    expect(normalizeAppAction({ action: 'call', query: '+1 (555) 123-4567', app: 'WhatsApp' }))
      .toEqual({ ok: true, action: { kind: 'call', query: '+1 (555) 123-4567', app: null } });
  });

  it('takes the app name from `app` when open_app has no query', () => {
    expect(normalizeAppAction({ action: 'open_app', app: 'Spotify' }))
      .toEqual({ ok: true, action: { kind: 'open_app', query: 'Spotify', app: null } });
  });

  it('caps an overlong query', () => {
    const result = normalizeAppAction({ action: 'watch_video', query: 'a'.repeat(500) });
    expect(result.ok && result.action.query.length).toBe(200);
  });
});
