import { computeTrackEnergyLevel } from '../../shared/metadataNormalizer.ts';
import {
  DIRECT_PLAY_EXTENSIONS,
  ScheduledTrackSlot,
  StationRecord,
  TrackRecord,
} from '../../shared/types.ts';
import { generateCycleTracks } from './CycleGenerator.ts';

const DIRECT_PLAY_SET = new Set<string>(DIRECT_PLAY_EXTENSIONS);

export interface ResolvedPlaybackState {
  current: ScheduledTrackSlot;
  positionMs: number;
  previous: ScheduledTrackSlot;
  next: ScheduledTrackSlot;
}

export function getEffectiveSlotDurationMs(
  trackDurationMs: number,
  station: Pick<StationRecord, 'crossfadeEnabled' | 'crossfadeSeconds'>
): number {
  if (!station.crossfadeEnabled || !(station.crossfadeSeconds > 0)) {
    return trackDurationMs;
  }
  const fadeMs = Math.round(station.crossfadeSeconds * 1000);
  // Only overlap if the track is at least 3x the crossfade duration so short tracks/interludes play normally
  if (trackDurationMs <= fadeMs * 3) {
    return trackDurationMs;
  }
  return trackDurationMs - fadeMs;
}

export function toScheduledSlot(
  track: TrackRecord,
  startMs: number,
  cycleNumber: number,
  indexInCycle: number,
  segmentId = 'base',
  slotDurationMs = track.durationMs
): ScheduledTrackSlot {
  const directPlay = DIRECT_PLAY_SET.has(track.ext.toLowerCase());
  const energyLevel =
    track.energyLevel ??
    computeTrackEnergyLevel({
      title: track.title,
      album: track.album,
      genre: track.genre,
      mood: track.mood,
      bpm: track.bpm,
      durationMs: track.durationMs,
    });

  return {
    track: {
      id: track.id,
      albumId: track.albumId,
      title: track.title,
      artist: track.artist,
      album: track.album,
      trackNumber: track.trackNumber,
      albumTrackCount: track.albumTrackCount || 1,
      year: track.originalYear ?? track.year ?? track.albumYear,
      originalYear: track.originalYear ?? null,
      genre: track.genre,
      energyLevel,
      gainDb: track.gainDb ?? null,
      durationMs: track.durationMs,
      ext: track.ext,
      directPlay,
      hasArt: track.hasArt,
      artUrl: track.hasArt ? `/api/art/${track.albumId}` : null,
      audioUrl: `/api/audio/${track.id}`,
    },
    startMs,
    endMs: startMs + slotDurationMs,
    cycleNumber,
    indexInCycle,
  };
}

/**
 * Resolves the exact track playing at `targetTimeMs` (plus the immediately preceding
 * and following tracks).
 *
 * Uses O(1) cycle modulo arithmetic.
 */
export function resolveStationAtTime(
  station: StationRecord,
  matchingTracks: readonly TrackRecord[],
  targetTimeMs: number
): ResolvedPlaybackState | null {
  if (matchingTracks.length === 0) {
    return null;
  }

  const cycleDurationMs = matchingTracks.reduce(
    (sum, t) => sum + getEffectiveSlotDurationMs(t.durationMs, station),
    0
  );
  if (cycleDurationMs <= 0) {
    return null;
  }

  const elapsedMs = targetTimeMs - station.epochMs;
  const cycleNumber = Math.floor(elapsedMs / cycleDurationMs);
  const offsetInCycleMs = ((elapsedMs % cycleDurationMs) + cycleDurationMs) % cycleDurationMs;

  const cycleTracks = generateCycleTracks(
    station.seed,
    'base',
    cycleNumber,
    station.playMode,
    station.rules,
    matchingTracks
  );

  let accumulatedMs = 0;
  let currentIndex = 0;
  let currentStartInCycleMs = 0;

  for (let i = 0; i < cycleTracks.length; i++) {
    const dur = getEffectiveSlotDurationMs(cycleTracks[i].durationMs, station);
    if (accumulatedMs + dur > offsetInCycleMs || i === cycleTracks.length - 1) {
      currentIndex = i;
      currentStartInCycleMs = accumulatedMs;
      break;
    }
    accumulatedMs += dur;
  }

  const cycleStartMs = station.epochMs + cycleNumber * cycleDurationMs;
  const currentTrack = cycleTracks[currentIndex];
  const currentStartMs = cycleStartMs + currentStartInCycleMs;
  const currentSlotDurationMs = getEffectiveSlotDurationMs(currentTrack.durationMs, station);
  const currentSlot = toScheduledSlot(
    currentTrack,
    currentStartMs,
    cycleNumber,
    currentIndex,
    'base',
    currentSlotDurationMs
  );

  // Resolve previous track (handles cycle boundary cleanly)
  let previousSlot: ScheduledTrackSlot;
  if (currentIndex > 0) {
    const prevTrack = cycleTracks[currentIndex - 1];
    const prevSlotDurationMs = getEffectiveSlotDurationMs(prevTrack.durationMs, station);
    previousSlot = toScheduledSlot(
      prevTrack,
      currentStartMs - prevSlotDurationMs,
      cycleNumber,
      currentIndex - 1,
      'base',
      prevSlotDurationMs
    );
  } else {
    const prevCycleNumber = cycleNumber - 1;
    const prevCycleTracks = generateCycleTracks(
      station.seed,
      'base',
      prevCycleNumber,
      station.playMode,
      station.rules,
      matchingTracks
    );
    const prevIndex = prevCycleTracks.length - 1;
    const prevTrack = prevCycleTracks[prevIndex];
    const prevSlotDurationMs = getEffectiveSlotDurationMs(prevTrack.durationMs, station);
    previousSlot = toScheduledSlot(
      prevTrack,
      currentStartMs - prevSlotDurationMs,
      prevCycleNumber,
      prevIndex,
      'base',
      prevSlotDurationMs
    );
  }

  // Resolve next track (handles cycle boundary cleanly)
  let nextSlot: ScheduledTrackSlot;
  if (currentIndex + 1 < cycleTracks.length) {
    const nextTrack = cycleTracks[currentIndex + 1];
    const nextSlotDurationMs = getEffectiveSlotDurationMs(nextTrack.durationMs, station);
    nextSlot = toScheduledSlot(
      nextTrack,
      currentSlot.endMs,
      cycleNumber,
      currentIndex + 1,
      'base',
      nextSlotDurationMs
    );
  } else {
    const nextCycleNumber = cycleNumber + 1;
    const nextCycleTracks = generateCycleTracks(
      station.seed,
      'base',
      nextCycleNumber,
      station.playMode,
      station.rules,
      matchingTracks
    );
    const nextTrack = nextCycleTracks[0];
    const nextSlotDurationMs = getEffectiveSlotDurationMs(nextTrack.durationMs, station);
    nextSlot = toScheduledSlot(
      nextTrack,
      currentSlot.endMs,
      nextCycleNumber,
      0,
      'base',
      nextSlotDurationMs
    );
  }

  return {
    current: currentSlot,
    positionMs: Math.max(0, targetTimeMs - currentStartMs),
    previous: previousSlot,
    next: nextSlot,
  };
}

/**
 * Resolves all scheduled track slots overlapping the window `[fromMs, toMs]`
 * for the live EPG timeline and XMLTV export.
 */
export function resolveStationWindow(
  station: StationRecord,
  matchingTracks: readonly TrackRecord[],
  fromMs: number,
  toMs: number
): ScheduledTrackSlot[] {
  if (matchingTracks.length === 0 || toMs <= fromMs) {
    return [];
  }

  const cycleDurationMs = matchingTracks.reduce(
    (sum, t) => sum + getEffectiveSlotDurationMs(t.durationMs, station),
    0
  );
  if (cycleDurationMs <= 0) {
    return [];
  }

  const initial = resolveStationAtTime(station, matchingTracks, fromMs);
  if (!initial) return [];

  const slots: ScheduledTrackSlot[] = [];
  let cursorCycle = initial.current.cycleNumber;
  let cursorIndex = initial.current.indexInCycle;
  let cursorStartMs = initial.current.startMs;

  let currentCycleTracks = generateCycleTracks(
    station.seed,
    'base',
    cursorCycle,
    station.playMode,
    station.rules,
    matchingTracks
  );

  // Cap at 500 slots per window call as a safety guard
  while (cursorStartMs < toMs && slots.length < 500) {
    const track = currentCycleTracks[cursorIndex];
    const slotDurationMs = getEffectiveSlotDurationMs(track.durationMs, station);
    const slot = toScheduledSlot(
      track,
      cursorStartMs,
      cursorCycle,
      cursorIndex,
      'base',
      slotDurationMs
    );
    slots.push(slot);

    cursorStartMs = slot.endMs;
    cursorIndex += 1;

    if (cursorIndex >= currentCycleTracks.length) {
      cursorCycle += 1;
      cursorIndex = 0;
      currentCycleTracks = generateCycleTracks(
        station.seed,
        'base',
        cursorCycle,
        station.playMode,
        station.rules,
        matchingTracks
      );
    }
  }

  return slots;
}

