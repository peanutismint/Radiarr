import {
  DEFAULT_NO_REPEAT,
  NoRepeatSetting,
  PlayMode,
  StationRules,
  TrackRecord,
  normalizeNoRepeat,
} from '../../shared/types.ts';
import { createPrng, deriveCycleSeed, seededShuffle } from './prng.ts';

function compareNullableYear(a: number | null, b: number | null): number {
  const ya = a ?? 99999;
  const yb = b ?? 99999;
  return ya - yb;
}

function fastStringCompare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Generates the exact ordered track sequence for one full cycle of a station or daypart segment.
 *
 * Play modes (Section 5.2):
 * - 'straight':
 *     - If rules specify artist(s): albums by release year (ties by album title), tracks by disc and track number.
 *     - Otherwise (genre/era): sorted by year, album, then disc and track number.
 * - 'album_shuffle':
 *     - Albums in seeded random order, but each album plays start to finish in disc/track order.
 * - 'shuffle':
 *     - Seeded random tracks ("shuffle bag": no track repeats within a cycle until every eligible track has played once).
 *     - Across a cycle boundary, none of the new cycle's first K tracks are among the previous
 *       cycle's last K, where K comes from the "Don't repeat a song within…" setting.
 */
export function generateCycleTracks(
  stationSeed: number,
  segmentId: string,
  cycleNumber: number,
  playMode: PlayMode,
  rules: StationRules,
  matchingTracks: readonly TrackRecord[],
  noRepeat: NoRepeatSetting = activeNoRepeat
): TrackRecord[] {
  if (matchingTracks.length === 0) {
    return [];
  }

  if (playMode === 'straight') {
    const isArtistStation = Boolean(rules.artists && rules.artists.length > 0);
    const sorted = [...matchingTracks];
    sorted.sort((a, b) => {
      const yearA = isArtistStation ? (a.albumYear ?? a.year) : (a.year ?? a.albumYear);
      const yearB = isArtistStation ? (b.albumYear ?? b.year) : (b.year ?? b.albumYear);
      const yearCmp = compareNullableYear(yearA, yearB);
      if (yearCmp !== 0) return yearCmp;

      const albumCmp = fastStringCompare(a.album.toLowerCase(), b.album.toLowerCase());
      if (albumCmp !== 0) return albumCmp;

      if (a.discNumber !== b.discNumber) return a.discNumber - b.discNumber;
      if (a.trackNumber !== b.trackNumber) return a.trackNumber - b.trackNumber;
      return fastStringCompare(a.id, b.id);
    });
    return sorted;
  }

  if (playMode === 'album_shuffle') {
    // Group tracks by albumId and sort tracks within each album by disc and track number
    const albumGroups = new Map<string, TrackRecord[]>();
    for (const track of matchingTracks) {
      let group = albumGroups.get(track.albumId);
      if (!group) {
        group = [];
        albumGroups.set(track.albumId, group);
      }
      group.push(track);
    }

    const canonicalAlbumIds = [...albumGroups.keys()].sort();
    for (const id of canonicalAlbumIds) {
      const group = albumGroups.get(id)!;
      group.sort((a, b) => {
        if (a.discNumber !== b.discNumber) return a.discNumber - b.discNumber;
        if (a.trackNumber !== b.trackNumber) return a.trackNumber - b.trackNumber;
        return fastStringCompare(a.id, b.id);
      });
    }

    const cycleSeed = deriveCycleSeed(stationSeed, segmentId, cycleNumber);
    const prng = createPrng(cycleSeed);
    const shuffledAlbumIds = seededShuffle(canonicalAlbumIds, prng);

    // Avoid repeating the exact same album across a cycle boundary when there are multiple albums
    if (canonicalAlbumIds.length > 1) {
      const prevSeed = deriveCycleSeed(stationSeed, segmentId, cycleNumber - 1);
      const prevShuffledIds = seededShuffle(canonicalAlbumIds, createPrng(prevSeed));
      const lastAlbumPrevCycle = prevShuffledIds[prevShuffledIds.length - 1];
      if (shuffledAlbumIds[0] === lastAlbumPrevCycle) {
        const tmp = shuffledAlbumIds[0];
        shuffledAlbumIds[0] = shuffledAlbumIds[1];
        shuffledAlbumIds[1] = tmp;
      }
    }

    const result: TrackRecord[] = [];
    for (const albumId of shuffledAlbumIds) {
      result.push(...albumGroups.get(albumId)!);
    }
    return result;
  }

  // 'shuffle' mode (shuffle bag), with the "don't repeat a song within K tracks" guard
  const canonicalTracks = [...matchingTracks].sort((a, b) => fastStringCompare(a.id, b.id));
  const k = resolveNoRepeatCount(noRepeat, canonicalTracks);
  return guardedShuffleCycle(stationSeed, segmentId, cycleNumber, canonicalTracks, k);
}

// ---------------------------------------------------------------------------
// Track Shuffle no-repeat guard
// ---------------------------------------------------------------------------

// Global setting used when a caller doesn't pass one explicitly. Kept in sync with the saved
// server settings by routes/settings.ts. It is configuration, not playback history, so every
// device with the same setting computes the same timeline.
let activeNoRepeat: NoRepeatSetting = { ...DEFAULT_NO_REPEAT };

export function setNoRepeatSetting(setting: NoRepeatSetting | undefined): void {
  activeNoRepeat = normalizeNoRepeat(setting);
}

export function getNoRepeatSetting(): NoRepeatSetting {
  return { ...activeNoRepeat };
}

/**
 * Turns the setting into K, the number of tracks a song must wait before it can play again
 * across a cycle boundary. Minutes are converted using the station's average track length.
 *
 * K is capped at floor(trackCount / 3). That cap is what lets every cycle be worked out on its
 * own: with at least 3K tracks the guard only ever reorders the start and middle of a cycle,
 * so a cycle's last K tracks are always exactly its raw shuffle's last K, and the next cycle
 * can check against them without knowing anything earlier. (A higher cap, such as half the
 * station, would make each cycle depend on every cycle before it, and at half it would lock
 * the same songs into the first half of every cycle.) K is never below 1, so a song never
 * plays twice in a row.
 */
export function resolveNoRepeatCount(
  setting: NoRepeatSetting,
  tracks: readonly Pick<TrackRecord, 'durationMs'>[]
): number {
  const n = tracks.length;
  if (n < 2) return 0;
  let k = 0;
  if (setting.mode === 'minutes') {
    const totalMs = tracks.reduce((sum, t) => sum + Math.max(0, t.durationMs || 0), 0);
    const avgMs = totalMs / n;
    k = setting.value > 0 && avgMs > 0 ? Math.ceil((setting.value * 60_000) / avgMs) : 0;
  } else {
    k = setting.value;
  }
  return Math.max(1, Math.min(Math.floor(k), Math.floor(n / 3)));
}

function rawShuffle<T extends { id: string }>(
  stationSeed: number,
  segmentId: string,
  cycleNumber: number,
  canonical: readonly T[]
): T[] {
  return seededShuffle(canonical, createPrng(deriveCycleSeed(stationSeed, segmentId, cycleNumber)));
}

/**
 * Reorders the start of `order` (in place) so none of its first K tracks are in `blocked`
 * (the previous cycle's last K). Each conflicting track swaps with the nearest later track
 * that isn't blocked, leaving the rest of the shuffle as it was. Partners come from outside
 * this cycle's own last K, so the tail the next cycle checks against never changes.
 * (Only a 2-track station, where that's impossible, falls back to swapping with its tail,
 * which is what the old back-to-back rule did.)
 */
function applyNoRepeatGuard<T extends { id: string }>(
  order: T[],
  blocked: ReadonlySet<string>,
  k: number
): void {
  const n = order.length;
  const partnerLimit = n >= 3 * k ? n - k : n;
  for (let i = 0; i < k; i++) {
    if (!blocked.has(order[i].id)) continue;
    let j = -1;
    for (let c = i + 1; c < partnerLimit; c++) {
      if (!blocked.has(order[c].id)) {
        j = c;
        break;
      }
    }
    if (j === -1) break; // can't happen: with n >= 3K there are always enough free tracks
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
}

function guardedShuffleCycle<T extends { id: string }>(
  stationSeed: number,
  segmentId: string,
  cycleNumber: number,
  canonical: readonly T[],
  k: number
): T[] {
  const n = canonical.length;
  const current = rawShuffle(stationSeed, segmentId, cycleNumber, canonical);
  if (k < 1 || n < 2) return current;

  const previous = rawShuffle(stationSeed, segmentId, cycleNumber - 1, canonical);
  const prevTail = new Set(previous.slice(n - k).map((t) => t.id));
  applyNoRepeatGuard(current, prevTail, k);
  return current;
}
