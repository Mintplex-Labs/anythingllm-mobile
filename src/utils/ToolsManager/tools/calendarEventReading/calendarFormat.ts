import moment from 'moment';
import type { CalendarEventReadable } from 'react-native-calendar-events';

const DAY = 'YYYY-MM-DD';
const LONG_DATE = 'dddd, MMMM D, YYYY';
const TIME = 'h:mm A';

/** Each relative `search` value as an offset from now in a moment unit. */
const RELATIVE_RANGES = {
    'today': [0, 'day'],
    'tomorrow': [1, 'day'],
    'this week': [0, 'week'],
    'next week': [1, 'week'],
    'this month': [0, 'month'],
    'next month': [1, 'month'],
} as const;

export type SearchType = keyof typeof RELATIVE_RANGES | 'specific date';
export const SEARCH_VALUES = [...Object.keys(RELATIVE_RANGES), 'specific date'] as SearchType[];

/** The local-time range to read, and how to name it in the reply. */
export interface CalendarQuery {
    search: SearchType;
    label: string;
    startDate: string;
    endDate: string;
}

/**
 * Turn the model's arguments into a date range, or an error message for the model.
 * `specificDate` on its own means a specific-date search. Only the first 10 characters of
 * `specificDate` are read, so a full timestamp searches the day the model wrote rather than
 * that instant's local day.
 */
export function parseQuery(args: unknown): CalendarQuery | { error: string } {
    let input = args;
    if (typeof args === 'string') {
        try { input = JSON.parse(args); } catch { return { error: 'Invalid input format.' }; }
    }
    const { search: rawSearch, specificDate } = (input ?? {}) as { search?: unknown; specificDate?: unknown };
    const date = typeof specificDate === 'string' ? specificDate.trim().slice(0, 10) : '';
    const search = typeof rawSearch === 'string' && rawSearch.trim()
        ? rawSearch.trim().toLowerCase()
        : date ? 'specific date' : 'today';

    if (!SEARCH_VALUES.includes(search as SearchType)) {
        return { error: `Unknown search value '${search}'. Allowed values: ${SEARCH_VALUES.join(', ')}.` };
    }

    if (search === 'specific date') {
        const day = moment(date, DAY, true);
        if (!day.isValid()) return { error: 'specificDate is required when search is "specific date" and must be in YYYY-MM-DD format.' };
        return { search, label: date, startDate: day.clone().startOf('day').toISOString(), endDate: day.endOf('day').toISOString() };
    }

    const [offset, unit] = RELATIVE_RANGES[search as keyof typeof RELATIVE_RANGES];
    const base = moment().add(offset, unit);
    return { search: search as SearchType, label: search, startDate: base.clone().startOf(unit).toISOString(), endDate: base.endOf(unit).toISOString() };
}

/**
 * First and last calendar day (YYYY-MM-DD) an all-day event covers; its end is exclusive.
 * Android stores all-day events from UTC midnight to UTC midnight, so those are read in UTC.
 * Anything else (iOS gives local midnight) is read in local time.
 */
export function allDayRange(start: string, end?: string): { first: string; last: string } {
    const isUtcMidnight = moment.utc(start).format('HH:mm:ss.SSS') === '00:00:00.000';
    const read = (date: string) => (isUtcMidnight ? moment.utc(date) : moment(date));
    const s = read(start);
    const e = read(end ?? start);
    return { first: s.format(DAY), last: (e.isAfter(s) ? e.subtract(1, 'ms') : s).format(DAY) };
}

/** Local start time used for ordering; an all-day event starts at midnight of its first day. */
function startMs(event: CalendarEventReadable): number {
    return event.allDay
        ? moment(allDayRange(event.startDate, event.endDate).first, DAY).valueOf()
        : moment(event.startDate).valueOf();
}

/**
 * The events that fall on the queried days, earliest first. The fetch window is in local time,
 * so a UTC all-day event from a neighboring day can overlap it by a few hours; those are dropped.
 */
export function eventsInRange<T extends CalendarEventReadable>(events: T[], query: CalendarQuery): T[] {
    const firstDay = moment(query.startDate).format(DAY);
    const lastDay = moment(query.endDate).format(DAY);
    return events
        .filter(event => {
            if (!event.allDay) return true;
            const { first, last } = allDayRange(event.startDate, event.endDate);
            return first <= lastDay && last >= firstDay;
        })
        .sort((a, b) => startMs(a) - startMs(b) || (a.title ?? '').localeCompare(b.title ?? ''));
}

function plural(count: number, unit: string): string {
    return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

function formatDuration(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    const parts = [hours && plural(hours, 'hour'), mins && plural(mins, 'minute')].filter(Boolean);
    return parts.join(' and ') || '0 minutes';
}

/** "Tuesday, October 13, 2026, 6:00 PM to 9:30 PM for 3 hours and 30 minutes" */
function describeTimedSpan(start: string, end?: string): string {
    const s = moment(start);
    const startText = `${s.format(LONG_DATE)}, ${s.format(TIME)}`;
    if (!end) return `${startText}, end time not set`;

    const e = moment(end);
    if (!e.isAfter(s)) return startText;
    const endText = e.isSame(s, 'day') ? e.format(TIME) : `${e.format(LONG_DATE)}, ${e.format(TIME)}`;
    return `${startText} to ${endText} for ${formatDuration(e.diff(s, 'minutes'))}`;
}

/** "Tuesday, October 13, 2026, all day" or "Tuesday, ... to Friday, ..., all day" */
function describeAllDaySpan(start: string, end?: string): string {
    const { first, last } = allDayRange(start, end);
    const longDate = (day: string) => moment(day, DAY).format(LONG_DATE);
    return first === last
        ? `${longDate(first)}, all day`
        : `${longDate(first)} to ${longDate(last)}, all day`;
}

/** One line per event: title, when, where, and who. */
export function describeEvent(event: CalendarEventReadable): string {
    const when = event.allDay
        ? describeAllDaySpan(event.startDate, event.endDate)
        : describeTimedSpan(event.startDate, event.endDate);
    let line = `${event.title || 'Untitled'} — ${when}${event.location ? `, at ${event.location}` : ''}.`;

    if (event.attendees?.length) {
        const attendees = event.attendees.map(({ name, email }) => (name ? `${name} (${email})` : email));
        line += ` The attendees are ${attendees.join(', ')}.`;
    }
    return line;
}
