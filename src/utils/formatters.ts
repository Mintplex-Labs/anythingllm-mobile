import dayjs from 'dayjs';

/**
 * Formats a byte value into a human-readable string with appropriate units
 * @param size - The size in bytes to format
 * @param fractionDigits - Number of decimal places to show (default: 2)
 * @param useBinary - Whether to use binary (1024) or decimal (1000) units (default: false)
 * @param threeDigits - Whether to format the number to always show 3 significant digits (default: false)
 *                      When true:
 *                      - Numbers >= 100 show no decimals (e.g., "234 MB")
 *                      - Numbers >= 10 show 1 decimal (e.g., "23.4 MB")
 *                      - Numbers < 10 show 2 decimals (e.g., "2.34 MB")
 * @returns Formatted string with units (e.g., "1.5 MB" or "2 GiB")
 */
export const formatBytes = (
  size: number,
  fractionDigits = 2,
  useBinary = false,
  threeDigits = false,
) => {
  if (size <= 0) {
    return '0 B';
  }

  const base = useBinary ? 1024 : 1000;
  const multiple = Math.floor(Math.log(size) / Math.log(base));

  const units = useBinary
    ? ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB']
    : ['B', 'kB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];

  const value = size / Math.pow(base, multiple);

  if (threeDigits) {
    const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
    return value.toFixed(digits) + ' ' + units[multiple];
  }

  return parseFloat(value.toFixed(fractionDigits)) + ' ' + units[multiple];
};

export function formatNumber(
  num: number,
  fractionDigits = 2,
  uppercase = false,
  withSpace = false,
): string {
  const space = withSpace ? ' ' : '';

  if (num < 1000) {
    return num.toString();
  } else if (num < 1_000_000) {
    const suffix = uppercase ? 'K' : 'k';
    return `${(num / 1_000)
      .toFixed(fractionDigits)
      .replace(/\.?0+$/, '')}${space}${suffix}`;
  } else if (num < 1_000_000_000) {
    const suffix = uppercase ? 'M' : 'm';
    return `${(num / 1_000_000)
      .toFixed(fractionDigits)
      .replace(/\.?0+$/, '')}${space}${suffix}`;
  } else {
    const suffix = uppercase ? 'B' : 'b';
    return `${(num / 1_000_000_000)
      .toFixed(fractionDigits)
      .replace(/\.?0+$/, '')}${space}${suffix}`;
  }
}

/**
 * Formats a millisecond duration, scaling units up as it grows.
 * eg: 850 -> "850ms", 12_340 -> "12.3s", 125_000 -> "2m 5s"
 */
export function formatDuration(ms: number): string {
  const value = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (value < 1000) return `${Math.round(value)}ms`;

  const seconds = parseFloat((value / 1000).toFixed(1));
  if (seconds < 60) return `${seconds}s`;

  const totalSeconds = Math.round(value / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const remainder = totalSeconds % 60;
  return remainder > 0 ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

/**
 * Formats a number with comma grouped thousands and fixed decimals, no unit suffix.
 * Done by hand rather than `toLocaleString` so output is identical across JS engines.
 * eg: 1234.567 -> "1,234.57"
 */
export function formatGroupedNumber(num: number, fractionDigits = 2): string {
  const value = Number.isFinite(num) ? num : 0;
  const [integer, fraction] = Math.abs(value).toFixed(fractionDigits).split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${value < 0 ? '-' : ''}${grouped}${fraction ? `.${fraction}` : ''}`;
}

/** Returns formatted date used as a divider between different days in the chat history */
export const getVerboseDateTimeRepresentation = (
  dateTime: number,
  {
    dateFormat,
    timeFormat,
  }: {
    dateFormat?: string;
    timeFormat?: string;
  },
) => {
  const formattedDate = dateFormat
    ? dayjs(dateTime).format(dateFormat)
    : dayjs(dateTime).format('MMM D');

  const formattedTime = timeFormat
    ? dayjs(dateTime).format(timeFormat)
    : dayjs(dateTime).format('HH:mm');

  const localDateTime = dayjs(dateTime);
  const now = dayjs();

  if (
    localDateTime.isSame(now, 'day') &&
    localDateTime.isSame(now, 'month') &&
    localDateTime.isSame(now, 'year')
  ) {
    return formattedTime;
  }

  return `${formattedDate}, ${formattedTime}`;
};

export function timeAgo(
  dateValue: string | number | Date,
  format: 'short' | 'long' = 'long',
): string {
  const inputDate =
    typeof dateValue === 'string' ? new Date(dateValue) : new Date(dateValue);
  const now = new Date();

  const seconds = Math.floor((now.getTime() - inputDate.getTime()) / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const weeks = Math.floor(days / 7);
  const months = Math.floor(days / 30);
  const years = Math.floor(days / 365);

  // Time value and unit, e.g. "2 days"
  let timeValue = '';

  if (years > 0) {
    timeValue = `${years} ${years > 1 ? 'years' : 'year'
      }`;
  } else if (months > 0) {
    timeValue = `${months} ${months > 1 ? 'months' : 'month'
      }`;
  } else if (weeks > 0) {
    timeValue = `${weeks} ${weeks > 1 ? 'weeks' : 'week'
      }`;
  } else if (days > 0) {
    timeValue = `${days} ${days > 1 ? 'days' : 'day'
      }`;
  } else if (hours > 0) {
    timeValue = `${hours} ${hours > 1 ? 'hours' : 'hour'
      }`;
  } else if (minutes > 0) {
    timeValue = `${minutes} ${minutes > 1 ? 'minutes' : 'minute'
      }`;
  } else {
    // Special case for "just now"
    return format === 'short'
      ? 'just now'
      : 'Updated just now';
  }

  if (format === 'short') {
    return 'Updated {{time}} ago'.replace(
      '{{time}}',
      timeValue,
    );
  } else {
    return 'Updated {{time}} ago'.replace(
      '{{time}}',
      timeValue,
    );
  }
}

/**
 * Formats a float (0-1) as a percentage string.
 * @param number - The number to format.
 * @param significantDigits - The number of significant digits to show.
 * @returns The formatted percentage string.
 */
export function numberToPercentageString(number: number | string, significantDigits = 0) {
  const num = typeof number === 'string' ? parseFloat(number) : number;
  return `${(num * 100).toFixed(significantDigits)}%`;
}

const COMPACT_UNITS = ['', 'K', 'M', 'B', 'T'];

/**
 * Short form of a count, like `Intl.NumberFormat('en', { notation: 'compact' })`. Done by hand because
 * Hermes does not reliably support compact notation.
 * Below 10 of a unit it keeps one decimal, above that it rounds to a whole number.
 * eg: 950 -> "950", 1234 -> "1.2K", 12_345 -> "12K", 128_000 -> "128K", 1_500_000 -> "1.5M"
 */
export function nFormatter(input: number): string {
  const num = Number(input);
  if (!Number.isFinite(num)) return '0';
  const sign = num < 0 ? '-' : '';
  let value = Math.abs(num);
  let unit = 0;
  if (value < 999.5) return `${sign}${Math.round(value)}`;
  while (unit < COMPACT_UNITS.length - 1) {
    value /= 1000;
    unit++;
    const rounded = value < 9.95 ? Math.round(value * 10) / 10 : Math.round(value);
    // 999_999 rounds to "1000K": carry on to the next unit and show "1M" instead.
    if (rounded < 1000 || unit === COMPACT_UNITS.length - 1) return `${sign}${rounded}${COMPACT_UNITS[unit]}`;
  }
  return `${sign}${Math.round(value)}${COMPACT_UNITS[unit]}`;
}

/**
 * A 0-1 ratio as a percent string. Returns "" when there is no number to show.
 * eg: (0.256) -> "26%", (0.256, 1) -> "25.6%"
 */
export function toPercentString(ratio: number | null | undefined, decimals = 0): string {
  if (ratio === null || ratio === undefined || Number.isNaN(Number(ratio))) return '';
  const percentage = Number(ratio) * 100;
  return `${decimals > 0 ? percentage.toFixed(decimals) : Math.round(percentage).toString()}%`;
}

export function getOrigin(url: string) {
  try {
    const hostname = new URL(url).hostname;
    return hostname.match(/^www\.(.*)/)?.[1] || hostname;
  } catch (error) {
    return url;
  }
}

/**
 * Safely parses a JSON string. If the json is already an object, it will return the object.
 * @param json - The json string to parse.
 * @param fallback - The fallback value to return if the json is not valid.
 */
export function safeJsonParse(json: string, fallback: any = null) {
  try {
    if (typeof json === 'object') return json; // If the json is already an object, return it
    return JSON.parse(json);
  } catch (error) {
    return fallback;
  }
}