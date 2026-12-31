import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  convertAirDates,
  DAY_NAMES,
  DEFAULT_AIR_DATES,
  DEFAULT_AIR_TIMES,
  daysInMonth,
  describeAirSchedule,
  MONTH_NAMES,
  normalizeAirSchedule,
  type AirSchedule,
} from '../../shared/airSchedule.ts';

const EMPTY: AirSchedule = { dates: null, days: null, times: null };
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const inputClass =
  'px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-zinc-900 dark:text-zinc-100';
const pillClass = (on: boolean) =>
  `px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
    on
      ? 'border-indigo-600 bg-indigo-600 text-white'
      : 'border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-indigo-400'
  }`;

/** "MM-DD" picker, for ranges that repeat every year. */
function MonthDay({
  value,
  label,
  onChange,
}: {
  value: string;
  label: string;
  onChange: (v: string) => void;
}) {
  const [month, day] = value.split('-').map(Number);
  const set = (m: number, d: number) =>
    onChange(
      `${String(m).padStart(2, '0')}-${String(Math.min(d, daysInMonth(m))).padStart(2, '0')}`
    );
  return (
    <span className="inline-flex gap-1">
      <select
        aria-label={`${label} month`}
        value={month}
        onChange={(e) => set(Number(e.target.value), day)}
        className={inputClass}
      >
        {MONTH_NAMES.map((name, i) => (
          <option key={name} value={i + 1}>
            {name}
          </option>
        ))}
      </select>
      <select
        aria-label={`${label} day`}
        value={day}
        onChange={(e) => set(month, Number(e.target.value))}
        className={inputClass}
      >
        {Array.from({ length: daysInMonth(month) }, (_, i) => (
          <option key={i} value={i + 1}>
            {i + 1}
          </option>
        ))}
      </select>
    </span>
  );
}

function Limit({
  title,
  hint,
  on,
  onToggle,
  children,
}: {
  title: string;
  hint: string;
  on: boolean;
  onToggle: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2.5 cursor-pointer">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => onToggle(e.target.checked)}
          className="w-4 h-4 mt-0.5 rounded accent-indigo-600 cursor-pointer shrink-0"
        />
        <span>
          <span className="block text-xs font-medium text-zinc-800 dark:text-zinc-200">{title}</span>
          <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">{hint}</span>
        </span>
      </label>
      {on && <div className="pl-6 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">{children}</div>}
    </div>
  );
}

/** The station editor's "On air" section: limit a station to certain dates, days or times. */
export function AirScheduleEditor({
  value,
  onChange,
  clock24,
  timeZone,
}: {
  value: AirSchedule | null;
  onChange: (next: AirSchedule | null) => void;
  clock24: boolean;
  timeZone: string;
}) {
  const [open, setOpen] = useState<boolean>(() => value !== null);
  const v = value ?? EMPTY;
  const update = (patch: Partial<AirSchedule>) => {
    const next = { ...v, ...patch };
    onChange(next.dates || next.days || next.times ? next : null);
  };
  const { dates, days, times } = v;

  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full px-3.5 py-2.5 bg-zinc-50 dark:bg-zinc-950/50 flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer"
      >
        <div className="flex flex-wrap items-center gap-2 text-left">
          <span>On air</span>
          <span className="text-[10px] px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-semibold">
            {describeAirSchedule(normalizeAirSchedule(value), clock24)}
          </span>
        </div>
        {open ? <ChevronDown className="w-4 h-4 shrink-0" /> : <ChevronRight className="w-4 h-4 shrink-0" />}
      </button>
      {open && (
        <div className="p-3.5 bg-white dark:bg-zinc-900 space-y-4">
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Outside these limits the station is hidden from the guide and channel flipping. If you&rsquo;re listening when it goes off, it keeps playing until you change station.
          </p>

          <Limit
            title="Only on certain dates"
            hint="For holiday or seasonal stations."
            on={!!dates}
            onToggle={(on) => update({ dates: on ? DEFAULT_AIR_DATES : null })}
          >
            {dates && (
              <>
                <span className="inline-flex gap-1.5 w-full">
                  {[true, false].map((yearly) => (
                    <button
                      key={String(yearly)}
                      type="button"
                      onClick={() => update({ dates: convertAirDates(dates, yearly) })}
                      className={pillClass(dates.yearly === yearly)}
                    >
                      {yearly ? 'Every year' : 'Just once'}
                    </button>
                  ))}
                </span>
                {dates.yearly ? (
                  <>
                    <MonthDay label="First" value={dates.from} onChange={(from) => update({ dates: { ...dates, from } })} />
                    <span>to</span>
                    <MonthDay label="Last" value={dates.to} onChange={(to) => update({ dates: { ...dates, to } })} />
                  </>
                ) : (
                  <>
                    <input
                      type="date"
                      aria-label="First day"
                      value={dates.from}
                      onChange={(e) => {
                        const from = e.target.value;
                        if (from) update({ dates: { ...dates, from, to: from > dates.to ? from : dates.to } });
                      }}
                      className={inputClass}
                    />
                    <span>to</span>
                    <input
                      type="date"
                      aria-label="Last day"
                      value={dates.to}
                      onChange={(e) => {
                        const to = e.target.value;
                        if (to) update({ dates: { ...dates, to, from: to < dates.from ? to : dates.from } });
                      }}
                      className={inputClass}
                    />
                  </>
                )}
              </>
            )}
          </Limit>

          <Limit
            title="Only on certain days"
            hint="Weekday mornings, weekend parties."
            on={!!days}
            onToggle={(on) => update({ days: on ? [1, 2, 3, 4, 5] : null })}
          >
            {days &&
              WEEK.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={days.includes(d)}
                  onClick={() => {
                    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
                    if (next.length > 0) update({ days: next });
                  }}
                  className={pillClass(days.includes(d))}
                >
                  {DAY_NAMES[d]}
                </button>
              ))}
          </Limit>

          <Limit
            title="Only at certain times"
            hint="An end earlier than the start runs past midnight, and counts as the day it started."
            on={!!times}
            onToggle={(on) => update({ times: on ? DEFAULT_AIR_TIMES : null })}
          >
            {times && (
              <>
                <input
                  type="time"
                  aria-label="Start time"
                  value={times.start}
                  onChange={(e) => e.target.value && update({ times: { ...times, start: e.target.value.slice(0, 5) } })}
                  className={inputClass}
                />
                <span>to</span>
                <input
                  type="time"
                  aria-label="End time"
                  value={times.end}
                  onChange={(e) => e.target.value && update({ times: { ...times, end: e.target.value.slice(0, 5) } })}
                  className={inputClass}
                />
                {times.start === times.end && <span>(all day)</span>}
              </>
            )}
          </Limit>

          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Time zone: {timeZone.replace(/_/g, ' ')}. Change it in Settings, under Playback.
          </p>
        </div>
      )}
    </div>
  );
}
