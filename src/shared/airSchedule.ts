/**
 * "On air" schedules: when a station is available, by date, day of the week and time of day.
 * A station outside its schedule is hidden from the guide and channel flipping, but its music
 * and running order don't change. No schedule = always on air.
 */
export interface AirDates {
  /** true = every year ("MM-DD" dates); false = once ("YYYY-MM-DD" dates). */
  yearly: boolean;
  from: string;
  /** Last day, included. */
  to: string;
}

export interface AirTimes {
  start: string; // "HH:MM", 24-hour
  /** Earlier than (or the same as) `start` = runs past midnight. */
  end: string;
}

export interface AirSchedule {
  dates: AirDates | null;
  /** 0 = Sunday … 6 = Saturday; null = every day. An overnight slot belongs to the day it starts. */
  days: number[] | null;
  times: AirTimes | null;
}

/** When an off-air station is next on. `inDays` 0 = later today. */
export interface NextOnAir {
  date: string; // "YYYY-MM-DD"
  time: string | null; // "HH:MM", or null when it's on from midnight
  inDays: number;
}

/** Wall-clock time in the schedule's time zone. */
export interface LocalMoment {
  year: number;
  month: number; // 1-12
  day: number;
  minutes: number; // since midnight
}

const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function daysInMonth(month: number): number {
  return MONTH_DAYS[month - 1] ?? 31;
}

const pad = (n: number) => String(n).padStart(2, '0');

function validDate(value: unknown, yearly: boolean): value is string {
  if (typeof value !== 'string') return false;
  const m = (yearly ? /^(\d\d)-(\d\d)$/ : /^\d{4}-(\d\d)-(\d\d)$/).exec(value);
  if (!m) return false;
  const month = Number(m[1]);
  const day = Number(m[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(month);
}

const validTime = (value: unknown): value is string =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Cleans up a schedule from the app, a backup or a sync. Returns null when it restricts nothing. */
export function normalizeAirSchedule(raw: unknown): AirSchedule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<AirSchedule>;

  let dates: AirDates | null = null;
  if (r.dates && typeof r.dates === 'object') {
    const yearly = r.dates.yearly !== false;
    const { from, to } = r.dates;
    // A one-off range that ends before it starts would never play; a yearly one wraps New Year.
    if (validDate(from, yearly) && validDate(to, yearly) && (yearly || from <= to)) {
      dates = { yearly, from, to };
    }
  }

  let days: number[] | null = null;
  if (Array.isArray(r.days)) {
    const set = [...new Set(r.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    if (set.length > 0 && set.length < 7) days = set;
  }

  let times: AirTimes | null = null;
  if (r.times && typeof r.times === 'object' && validTime(r.times.start) && validTime(r.times.end)) {
    // The same start and end is all day, which is no limit.
    if (r.times.start !== r.times.end) times = { start: r.times.start, end: r.times.end };
  }

  return dates || days || times ? { dates, days, times } : null;
}

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------

/** Time zone picked in Settings. Null = whatever this computer or phone uses. */
let airTimeZone: string | null = null;
let formatter: Intl.DateTimeFormat | null = null;

export function isValidTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function setAirTimeZone(zone: string | null | undefined): void {
  const next = isValidTimeZone(zone) ? zone : null;
  if (next === airTimeZone) return;
  airTimeZone = next;
  formatter = next
    ? new Intl.DateTimeFormat('en-US', {
        timeZone: next,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
      })
    : null;
}

export function localMoment(ms: number): LocalMoment {
  if (!formatter) {
    const d = new Date(ms);
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), minutes: d.getHours() * 60 + d.getMinutes() };
  }
  const p: Record<string, number> = {};
  for (const part of formatter.formatToParts(ms)) p[part.type] = Number(part.value);
  return { year: p.year, month: p.month, day: p.day, minutes: (p.hour % 24) * 60 + p.minute };
}

// ---------------------------------------------------------------------------
// Is it on?
// ---------------------------------------------------------------------------

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** The calendar day `offset` days from a moment (UTC is only used for the arithmetic). */
function calendarDay(at: LocalMoment, offset: number): Date {
  return new Date(Date.UTC(at.year, at.month - 1, at.day + offset));
}

function dayAllowed(schedule: AirSchedule, day: Date): boolean {
  if (schedule.days && !schedule.days.includes(day.getUTCDay())) return false;
  if (schedule.dates) {
    const { yearly, from, to } = schedule.dates;
    const iso = day.toISOString().slice(0, 10);
    const key = yearly ? iso.slice(5) : iso;
    // A yearly range that ends "before" it starts runs over New Year (Nov 25 to Jan 6).
    return from <= to ? key >= from && key <= to : key >= from || key <= to;
  }
  return true;
}

export function isOnAirAt(schedule: AirSchedule | null | undefined, at: LocalMoment): boolean {
  if (!schedule) return true;
  const today = dayAllowed(schedule, calendarDay(at, 0));
  if (!schedule.times) return today;
  const start = toMinutes(schedule.times.start);
  const end = toMinutes(schedule.times.end);
  if (start < end) return today && at.minutes >= start && at.minutes < end;
  // Overnight: tonight's slot, or the tail of last night's.
  return (today && at.minutes >= start) || (at.minutes < end && dayAllowed(schedule, calendarDay(at, -1)));
}

export function isOnAir(schedule: AirSchedule | null | undefined, ms: number): boolean {
  return !schedule || isOnAirAt(schedule, localMoment(ms));
}

/** When an off-air station is next on, or null if it never is again (a one-off that has passed). */
export function nextOnAir(schedule: AirSchedule | null | undefined, ms: number): NextOnAir | null {
  if (!schedule) return null;
  const at = localMoment(ms);
  const start = schedule.times ? toMinutes(schedule.times.start) : 0;
  // Far enough ahead for "Dec 25, but only when it's a Sunday".
  for (let inDays = 0; inDays <= 366 * 12; inDays++) {
    if (inDays === 0 && start <= at.minutes) continue;
    const day = calendarDay(at, inDays);
    if (schedule.dates && !schedule.dates.yearly && day.toISOString().slice(0, 10) > schedule.dates.to) return null;
    if (dayAllowed(schedule, day)) {
      return { date: day.toISOString().slice(0, 10), time: start > 0 ? schedule.times!.start : null, inDays };
    }
  }
  return null;
}

const MINUTE = 60_000;

/** The first moment in (from, to] when any of these schedules switches on or off, or null. */
export function nextAirChange(schedules: AirSchedule[], fromMs: number, toMs: number): number | null {
  if (schedules.length === 0) return null;
  const before = schedules.map((s) => isOnAir(s, fromMs));
  for (let t = Math.floor(fromMs / MINUTE) * MINUTE + MINUTE; t <= toMs; t += MINUTE) {
    const at = localMoment(t);
    if (schedules.some((s, i) => isOnAirAt(s, at) !== before[i])) return t;
  }
  return null;
}

/** Is the station on at any point in this window? (Checked every 5 minutes.) */
export function isOnAirDuring(schedule: AirSchedule | null | undefined, fromMs: number, toMs: number): boolean {
  if (!schedule) return true;
  for (let t = fromMs; t < toMs; t += 5 * MINUTE) if (isOnAir(schedule, t)) return true;
  return isOnAir(schedule, toMs);
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

export function formatAirTime(time: string, clock24 = false): string {
  if (clock24) return time;
  const h = Number(time.slice(0, 2));
  const m = time.slice(3);
  return `${h % 12 || 12}${m === '00' ? '' : `:${m}`}${h < 12 ? 'am' : 'pm'}`;
}

function formatAirDate(date: string, withYear = false): string {
  const parts = date.split('-');
  const [month, day] = parts.slice(-2).map(Number);
  return `${MONTH_NAMES[month - 1]} ${day}${withYear && parts.length === 3 ? `, ${parts[0]}` : ''}`;
}

function describeDays(days: number[]): string {
  const key = days.join('');
  if (key === '12345') return 'Weekdays';
  if (key === '06') return 'Weekends';
  // Monday first reads more naturally.
  return [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY_NAMES[d]).join(', ');
}

/** "Dec 1 to Dec 26 · Weekdays · 10pm to 5am" */
export function describeAirSchedule(schedule: AirSchedule | null | undefined, clock24 = false): string {
  if (!schedule) return 'Always on';
  const parts: string[] = [];
  if (schedule.dates) {
    const { yearly, from, to } = schedule.dates;
    const once = !yearly;
    parts.push(from === to ? formatAirDate(from, once) : `${formatAirDate(from, once && from.slice(0, 4) !== to.slice(0, 4))} to ${formatAirDate(to, once)}`);
  }
  if (schedule.days) parts.push(describeDays(schedule.days));
  if (schedule.times) parts.push(`${formatAirTime(schedule.times.start, clock24)} to ${formatAirTime(schedule.times.end, clock24)}`);
  return parts.join(' · ');
}

/** What to say about a station that's off the air: "Back Dec 1", "Back tomorrow 6am", "Finished". */
export function describeOffAir(next: NextOnAir | null | undefined, clock24 = false): string {
  if (!next) return 'Finished';
  const at = next.time ? ` ${formatAirTime(next.time, clock24)}` : '';
  if (next.inDays === 0) return `Back today${at}`;
  if (next.inDays === 1) return `Back tomorrow${at}`;
  if (next.inDays < 7) return `Back ${DAY_NAMES[new Date(`${next.date}T00:00:00Z`).getUTCDay()]}${at}`;
  return `Back ${formatAirDate(next.date, next.inDays > 366)}`;
}

/** Sensible starting points for the editor. */
export const DEFAULT_AIR_DATES: AirDates = { yearly: true, from: '12-01', to: '12-26' };
export const DEFAULT_AIR_TIMES: AirTimes = { start: '22:00', end: '05:00' };

/** Switches a date range between "every year" and "once", keeping the month and day. */
export function convertAirDates(dates: AirDates, yearly: boolean, nowMs = Date.now()): AirDates {
  if (dates.yearly === yearly) return dates;
  if (yearly) return { yearly, from: dates.from.slice(5), to: dates.to.slice(5) };
  const at = localMoment(nowMs);
  const today = `${pad(at.month)}-${pad(at.day)}`;
  const wraps = dates.from > dates.to;
  // This year's run, or next year's if this year's is over. (Feb 29 falls back to Feb 28.)
  const year = !wraps && dates.to < today ? at.year + 1 : wraps && today <= dates.to ? at.year - 1 : at.year;
  const real = (y: number, md: string) => {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return `${y}-${md === '02-29' && !leap ? '02-28' : md}`;
  };
  return { yearly, from: real(year, dates.from), to: real(wraps ? year + 1 : year, dates.to) };
}
