import { parseConnectionLink } from '@/utils/connectionLink';

const address = 'http://192.168.1.20:3001/api/mobile?t=abc123';
const expected = { connectionUrl: 'http://192.168.1.20:3001/api/mobile', registrationToken: 'abc123', host: '192.168.1.20:3001' };

describe('parseConnectionLink', () => {
  test('plain address (current QR format)', () => {
    expect(parseConnectionLink(address)).toEqual(expected);
    expect(parseConnectionLink('https://llm.example.com/api/mobile?t=x')?.connectionUrl).toBe('https://llm.example.com/api/mobile');
  });
  test('deep link format, including the triple slash form', () => {
    expect(parseConnectionLink(`anythingllm://connect?url=${encodeURIComponent(address)}`)).toEqual(expected);
    expect(parseConnectionLink(`anythingllm:///connect?url=${encodeURIComponent(address)}`)).toEqual(expected);
  });
  test('rejects', () => {
    expect(parseConnectionLink(null)).toBeNull();
    expect(parseConnectionLink('http://192.168.1.20:3001/api/mobile')).toBeNull(); // no token
    expect(parseConnectionLink('http://192.168.1.20:3001/other?t=abc')).toBeNull();
    expect(parseConnectionLink('ftp://192.168.1.20/api/mobile?t=abc')).toBeNull();
    expect(parseConnectionLink('anythingllm://connect')).toBeNull();
    expect(parseConnectionLink(`anythingllm://connect?url=${encodeURIComponent('javascript:alert(1)')}`)).toBeNull();
    expect(parseConnectionLink(`anythingllm://pull-hf?url=${encodeURIComponent(address)}`)).toBeNull();
  });
});
