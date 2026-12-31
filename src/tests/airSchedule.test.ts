import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  convertAirDates,
  describeAirSchedule,
  describeOffAir,
  isOnAir,
  isOnAirAt,
  nextAirChange,
  nextOnAir,
  normalizeAirSchedule,
  setAirTimeZone,
  type AirSchedule,
} from '../shared/airSchedule.ts';
import type { TrackRecord } from '../shared/types.ts';

process.env.CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'radiarr-air-'));

const at = (iso: string) => {
  const [d, t] = iso.split(' ');
  const [year, month, day] = d.split('-').map(Number);
  const [h, m] = t.split(':').map(Number);
  return { year, month, day, minutes: h * 60 + m };
};
const make = (s: Partial<AirSchedule>): AirSchedule => normalizeAirSchedule({ dates: null, days: null, times: null, ...s })!;
const holiday = make({ dates: { yearly: true, from: '12-01', to: '12-26' } });
const nightOwls = make({ times: { start: '22:00', end: '05:00' } });

describe('On air schedules', () => {
  before(() => setAirTimeZone('America/Los_Angeles'));
  after(() => setAirTimeZone(null));

  it('is always on without a schedule', () => {
    assert.equal(isOnAirAt(null, at('2026-07-04 12:00')), true);
    assert.equal(describeAirSchedule(null), 'Always on');
  });

  it('includes the first and last day of a yearly range, every year', () => {
    for (const y of [2026, 2027]) {
      assert.equal(isOnAirAt(holiday, at(`${y}-11-30 23:59`)), false);
      assert.equal(isOnAirAt(holiday, at(`${y}-12-01 00:00`)), true);
      assert.equal(isOnAirAt(holiday, at(`${y}-12-26 23:59`)), true);
      assert.equal(isOnAirAt(holiday, at(`${y}-12-27 00:00`)), false);
    }
  });

  it('runs a yearly range over New Year', () => {
    const s = make({ dates: { yearly: true, from: '11-25', to: '01-06' } });
    assert.equal(isOnAirAt(s, at('2026-12-31 12:00')), true);
    assert.equal(isOnAirAt(s, at('2027-01-06 12:00')), true);
    assert.equal(isOnAirAt(s, at('2027-01-07 12:00')), false);
  });

  it('runs a one-off range once', () => {
    const s = make({ dates: { yearly: false, from: '2026-12-31', to: '2027-01-01' } });
    assert.equal(isOnAirAt(s, at('2027-01-01 10:00')), true);
    assert.equal(isOnAirAt(s, at('2027-12-31 10:00')), false);
    assert.equal(nextOnAir(s, Date.parse('2027-02-01T12:00:00Z')), null);
    assert.equal(describeOffAir(null), 'Finished');
  });

  it('runs overnight slots past midnight', () => {
    assert.equal(isOnAirAt(nightOwls, at('2026-12-30 21:59')), false);
    assert.equal(isOnAirAt(nightOwls, at('2026-12-30 22:00')), true);
    assert.equal(isOnAirAt(nightOwls, at('2026-12-31 04:59')), true);
    assert.equal(isOnAirAt(nightOwls, at('2026-12-31 05:00')), false);
  });

  it('counts an overnight slot as the day (and date) it started', () => {
    // Fridays, 10pm to 2am. 2026-12-25 is a Friday.
    const s = make({ days: [5], times: { start: '22:00', end: '02:00' }, dates: { yearly: true, from: '12-01', to: '12-25' } });
    assert.equal(isOnAirAt(s, at('2026-12-25 01:00')), false); // Thursday night's tail
    assert.equal(isOnAirAt(s, at('2026-12-26 01:00')), true); // Friday night's tail, after the last date
    assert.equal(isOnAirAt(s, at('2026-12-26 23:00')), false);
  });

  it('uses the chosen time zone, daylight saving included', () => {
    assert.equal(isOnAir(nightOwls, Date.parse('2026-12-31T06:00:00Z')), true); // 10pm PST
    assert.equal(isOnAir(nightOwls, Date.parse('2026-12-31T05:59:00Z')), false);
    assert.equal(isOnAir(nightOwls, Date.parse('2026-07-01T05:00:00Z')), true); // 10pm PDT
  });

  it('finds the next change and says when a station is back', () => {
    const now = Date.parse('2026-12-31T00:33:00Z'); // Wed Dec 30, 4:33pm in LA
    assert.equal(nextAirChange([holiday, nightOwls], now, now + 90 * 60_000), null);
    assert.equal(nextAirChange([nightOwls], now, now + 8 * 3_600_000), Date.parse('2026-12-31T06:00:00Z'));
    assert.equal(describeOffAir(nextOnAir(nightOwls, now)), 'Back today 10pm');
    assert.equal(describeOffAir(nextOnAir(holiday, now)), 'Back Dec 1');
    const mornings = make({ days: [1, 2, 3, 4, 5], times: { start: '06:30', end: '10:00' } });
    assert.equal(describeOffAir(nextOnAir(mornings, now)), 'Back tomorrow 6:30am');
    assert.equal(describeOffAir(nextOnAir(make({ days: [0, 6] }), now)), 'Back Sat');
    assert.equal(describeAirSchedule(mornings), 'Weekdays · 6:30am to 10am');
    assert.equal(describeAirSchedule(holiday), 'Dec 1 to Dec 26');
    assert.equal(describeAirSchedule(nightOwls, true), '22:00 to 05:00');
  });

  it('ignores nonsense and schedules that restrict nothing', () => {
    assert.equal(normalizeAirSchedule('x'), null);
    assert.equal(normalizeAirSchedule({ days: [0, 1, 2, 3, 4, 5, 6] }), null);
    assert.equal(normalizeAirSchedule({ times: { start: '09:00', end: '09:00' } }), null);
    assert.equal(normalizeAirSchedule({ times: { start: '25:00', end: '09:00' } }), null);
    assert.equal(normalizeAirSchedule({ dates: { yearly: false, from: '2027-01-02', to: '2027-01-01' } }), null);
  });

  it('switches between every year and once', () => {
    const now = Date.parse('2026-12-30T20:00:00Z');
    const y = (from: string, to: string) => convertAirDates({ yearly: true, from, to }, false, now);
    assert.deepEqual(y('12-01', '12-26'), { yearly: false, from: '2027-12-01', to: '2027-12-26' });
    assert.deepEqual(y('11-25', '01-06'), { yearly: false, from: '2026-11-25', to: '2027-01-06' });
    assert.deepEqual(convertAirDates(y('12-01', '12-26'), true, now), holiday.dates);
  });
});

describe('Exclude rules and schedules in the engine', () => {
  const track = (over: Partial<TrackRecord>): TrackRecord => ({
    id: 't', libraryId: 'music', albumId: 'al', filePath: '/x.mp3', ext: '.mp3', fileSize: 1, mtimeMs: 1,
    title: 'Song', artist: 'Someone', albumArtist: null, album: 'Album', albumYear: 1990, albumTrackCount: 1,
    hasArt: false, trackNumber: 1, discNumber: 1, year: 1990, genre: 'Pop', durationMs: 200_000, ...over,
  });

  it('leaves out excluded libraries, artists, albums and genres', async () => {
    const { filterTracksByRules } = await import('../server/engine/RuleMatcher.ts');
    const tracks = [
      track({ id: 'keep' }),
      track({ id: 'lib', libraryId: 'Christmas' }),
      track({ id: 'artist', albumArtist: 'Mariah Carey' }),
      track({ id: 'album', albumId: 'al-2' }),
      track({ id: 'genre', genre: 'Pop; Holiday' }),
      track({ id: 'nogenre', genre: null }),
    ];
    const ids = (exclude: object) => filterTracksByRules(tracks, { exclude }).map((t) => t.id);
    assert.deepEqual(ids({ libraryIds: ['Christmas'], artists: ['mariah carey'], albums: ['al-2'], genres: ['Holiday'] }), ['keep', 'nogenre']);
    assert.equal(ids({}).length, tracks.length);
    // Exclusions win over inclusions.
    assert.deepEqual(filterTracksByRules(tracks, { genres: ['Pop'], exclude: { genres: ['Pop'] } }), []);
  });

  it('shows and hides stations without changing their running order', async () => {
    (await import('../server/db/index.ts')).initDatabase();
    const { scheduleEngine } = await import('../server/engine/ScheduleEngine.ts');
    setAirTimeZone('America/Los_Angeles');
    const st = scheduleEngine.createStation({ name: 'Night Owls', playMode: 'shuffle', rules: {} });
    try {
      const day = Date.parse('2026-12-30T20:00:00Z'); // noon
      const night = Date.parse('2026-12-31T07:00:00Z'); // 11pm
      const listed = (nowMs: number, keepStationId?: string) =>
        scheduleEngine.listOnAirStations({ nowMs, keepStationId }).some((s) => s.id === st.id);
      assert.equal(st.airSchedule, null);
      assert.equal('airSchedule' in st.rules, false);
      assert.equal(listed(day), true);

      const saved = scheduleEngine.updateStation(st.id, { airSchedule: nightOwls })!;
      assert.deepEqual(saved.airSchedule, nightOwls);
      assert.deepEqual([saved.seed, saved.epochMs, saved.revision], [st.seed, st.epochMs, st.revision]);
      assert.equal(listed(day), false);
      assert.equal(listed(day, st.id), true); // someone's listening
      assert.equal(listed(night), true);

      // The guide knows when to refresh; the exported guide lists tonight's stations early.
      const from = Date.parse('2026-12-31T05:00:00Z'); // 9pm
      const epg = scheduleEngine.getEpgWindow(from, from + 2 * 3_600_000, from);
      assert.equal(epg.stations.some((s) => s.station.id === st.id), false);
      assert.equal(epg.nextAirChangeMs, Date.parse('2026-12-31T06:00:00Z'));
      const whole = scheduleEngine.getEpgWindow(from, from + 2 * 3_600_000, from, { wholeWindow: true });
      assert.equal(whole.stations.some((s) => s.station.id === st.id), true);

      // An older app that sends rules without a schedule leaves it alone; null clears it.
      assert.deepEqual(scheduleEngine.updateStation(st.id, { rules: {} })!.airSchedule, nightOwls);
      assert.deepEqual(scheduleEngine.duplicateStation(st.id)!.airSchedule, nightOwls);
      // Switched off always wins.
      scheduleEngine.updateStation(st.id, { enabled: false });
      assert.equal(listed(night, st.id), false);
      assert.equal(scheduleEngine.updateStation(st.id, { airSchedule: null })!.airSchedule, null);
    } finally {
      for (const s of scheduleEngine.listStations()) if (s.name.startsWith('Night Owls')) scheduleEngine.deleteStation(s.id);
      setAirTimeZone(null);
    }
  });
});
