import { nFormatter, toPercentString } from '@/utils/formatters';

describe('nFormatter', () => {
  it.each([
    [0, '0'],
    [950, '950'],
    [999.4, '999'],
    [999.6, '1K'],
    [1234, '1.2K'],
    [9_960, '10K'],
    [12_345, '12K'],
    [128_000, '128K'],
    [999_999, '1M'],
    [1_500_000, '1.5M'],
    [2_000_000_000, '2B'],
    [-1234, '-1.2K'],
  ])('%p -> %p', (input, expected) => {
    expect(nFormatter(input)).toBe(expected);
  });

  it('returns 0 for values that are not numbers', () => {
    expect(nFormatter(NaN)).toBe('0');
    expect(nFormatter(Infinity)).toBe('0');
  });
});

describe('toPercentString', () => {
  it('rounds to a whole percent by default', () => {
    expect(toPercentString(0.256)).toBe('26%');
    expect(toPercentString(1)).toBe('100%');
  });

  it('keeps the requested decimals', () => {
    expect(toPercentString(0.256, 1)).toBe('25.6%');
    expect(toPercentString(0.003, 1)).toBe('0.3%');
  });

  it('returns an empty string without a number', () => {
    expect(toPercentString(null)).toBe('');
    expect(toPercentString(undefined)).toBe('');
    expect(toPercentString(NaN)).toBe('');
  });
});
