import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateCycleTracks,
  resolveNoRepeatCount,
} from '../server/engine/CycleGenerator.ts';
import type { NoRepeatSetting, TrackRecord } from '../shared/types.ts';

function makeTracks(count: number, durationMs = 200_000): TrackRecord[] {
  return Array.from({ length: count }, (_, i) => {
    const id = `trk-${String(i).padStart(3, '0')}`;
    return {
      id,
      albumId: `alb-${Math.floor(i / 10)}`,
      title: `Song ${i}`,
      artist: 'Artist',
      album: `Album ${Math.floor(i / 10)}`,
      trackNumber: (i % 10) + 1,
      discNumber: 1,
      year: 2000,
      albumYear: 2000,
      durationMs,
      ext: '.mp3',
    } as unknown as TrackRecord;
  });
}

function playedSequence(
  seed: number,
  tracks: TrackRecord[],
  cycles: number,
  noRepeat: NoRepeatSetting,
  firstCycle = 0
): string[][] {
  const out: string[][] = [];
  for (let c = firstCycle; c < firstCycle + cycles; c++) {
    out.push(generateCycleTracks(seed, 'base', c, 'shuffle', {}, tracks, noRepeat).map((t) => t.id));
  }
  return out;
}

/** Smallest gap (in tracks) between two plays of the same song across the whole sequence. */
function minRepeatGap(cycles: string[][]): number {
  const lastSeen = new Map<string, number>();
  let minGap = Infinity;
  let pos = 0;
  for (const cycle of cycles) {
    for (const id of cycle) {
      const prev = lastSeen.get(id);
      if (prev !== undefined) minGap = Math.min(minGap, pos - prev);
      lastSeen.set(id, pos);
      pos++;
    }
  }
  return minGap;
}

const FIVE_SONGS: NoRepeatSetting = { mode: 'songs', value: 5 };

for (const size of [5, 19, 80]) {
  test(`track shuffle (${size} tracks): no song repeats within K across 50 cycle boundaries`, () => {
    const tracks = makeTracks(size);
    const k = resolveNoRepeatCount(FIVE_SONGS, tracks);
    assert.equal(k, Math.max(1, Math.min(5, Math.floor(size / 3))));

    for (const seed of [1, 42, 123_456, 987_654_321, 0xdeadbeef]) {
      const cycles = playedSequence(seed, tracks, 50, FIVE_SONGS, -7);
      for (const cycle of cycles) {
        // Still a shuffle bag: every track exactly once per cycle.
        assert.equal(new Set(cycle).size, size);
      }
      for (let c = 1; c < cycles.length; c++) {
        const prevTail = new Set(cycles[c - 1].slice(size - k));
        const head = cycles[c].slice(0, k);
        for (const id of head) {
          assert.ok(!prevTail.has(id), `seed ${seed}: ${id} repeated within ${k} tracks at cycle ${c}`);
        }
      }
      // Any song's two plays are more than K tracks apart.
      assert.ok(minRepeatGap(cycles) > k);
    }
  });

  test(`track shuffle (${size} tracks): the same seed always gives the same order`, () => {
    const tracks = makeTracks(size);
    const a = playedSequence(2024, tracks, 50, FIVE_SONGS);
    const b = playedSequence(2024, [...tracks].reverse(), 50, FIVE_SONGS);
    assert.deepEqual(a, b);
  });
}

test('track shuffle: holds for every song-count option on small stations, many seeds', () => {
  for (const size of [5, 19]) {
    const tracks = makeTracks(size);
    for (const value of [0, 3, 5, 10, 20]) {
      const setting: NoRepeatSetting = { mode: 'songs', value };
      const k = resolveNoRepeatCount(setting, tracks);
      for (let seed = 1; seed <= 100; seed++) {
        assert.ok(minRepeatGap(playedSequence(seed, tracks, 50, setting)) > k);
      }
    }
  }
});

test('track shuffle: "none" still never plays a song twice in a row', () => {
  const tracks = makeTracks(19);
  const none: NoRepeatSetting = { mode: 'songs', value: 0 };
  assert.equal(resolveNoRepeatCount(none, tracks), 1);
  assert.ok(minRepeatGap(playedSequence(7, tracks, 50, none)) > 1);
});

test('track shuffle: minutes are converted using the average track length and capped', () => {
  const threeMinuteTracks = makeTracks(80, 180_000);
  assert.equal(resolveNoRepeatCount({ mode: 'minutes', value: 15 }, threeMinuteTracks), 5);
  assert.equal(resolveNoRepeatCount({ mode: 'minutes', value: 60 }, threeMinuteTracks), 20);
  assert.equal(resolveNoRepeatCount({ mode: 'minutes', value: 60 }, makeTracks(19, 180_000)), 6);
  assert.equal(resolveNoRepeatCount({ mode: 'minutes', value: 0 }, threeMinuteTracks), 1);
});

test('track shuffle: different seeds give different orders', () => {
  const tracks = makeTracks(19);
  assert.notDeepEqual(playedSequence(1, tracks, 3, FIVE_SONGS), playedSequence(2, tracks, 3, FIVE_SONGS));
});

test('track shuffle: K = 1 gives exactly the old back-to-back swap', async () => {
  const { createPrng, deriveCycleSeed, seededShuffle } = await import('../server/engine/prng.ts');
  const oldOrder = (seed: number, cycle: number, tracks: TrackRecord[]) => {
    const canonical = [...tracks].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const cur = seededShuffle(canonical, createPrng(deriveCycleSeed(seed, 'base', cycle)));
    const prev = seededShuffle(canonical, createPrng(deriveCycleSeed(seed, 'base', cycle - 1)));
    if (cur[0].id === prev[prev.length - 1].id) [cur[0], cur[1]] = [cur[1], cur[0]];
    return cur.map((t) => t.id);
  };
  const none: NoRepeatSetting = { mode: 'songs', value: 0 };
  for (const size of [3, 19, 80]) {
    const tracks = makeTracks(size);
    for (let seed = 1; seed <= 20; seed++) {
      for (let c = 0; c < 30; c++) {
        const now = generateCycleTracks(seed, 'base', c, 'shuffle', {}, tracks, none).map((t) => t.id);
        assert.deepEqual(now, oldOrder(seed, c, tracks));
      }
    }
  }
});
