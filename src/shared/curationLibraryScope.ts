import type { CurationMetadataOptions } from './types.ts';

/**
 * The artists / albums / genres that exist inside a chosen set of source libraries.
 * Used by the station editor so picking a library narrows the lists below it.
 */
export interface CurationLibraryScope {
  artists: Set<string>; // lower-cased names
  albumIds: Set<string>;
  albumTitles: Set<string>; // lower-cased titles (station rules match albums by title)
  genres: Set<string>; // lower-cased names
}

/**
 * Returns null when no narrowing applies: no libraries picked, or a server too old
 * to send library membership. Otherwise returns what is inside the picked libraries.
 */
export function buildCurationLibraryScope(
  options: CurationMetadataOptions | null | undefined,
  libraryIds: string[] | undefined
): CurationLibraryScope | null {
  if (!options || !options.libraryMembership || !libraryIds || libraryIds.length === 0) {
    return null;
  }
  const wanted = new Set<number>();
  options.libraries.forEach((lib, idx) => {
    if (libraryIds.includes(lib.id)) wanted.add(idx);
  });
  // Picked libraries no longer exist: don't hide everything.
  if (wanted.size === 0) return null;

  const m = options.libraryMembership;
  const inScope = (libs: number[] | undefined) => !!libs && libs.some((i) => wanted.has(i));

  const scope: CurationLibraryScope = {
    artists: new Set(),
    albumIds: new Set(),
    albumTitles: new Set(),
    genres: new Set(),
  };
  options.artists.forEach((a, i) => {
    if (inScope(m.artists[i])) scope.artists.add(a.toLowerCase());
  });
  options.albums.forEach((alb, i) => {
    if (inScope(m.albums[i])) {
      scope.albumIds.add(alb.id);
      scope.albumTitles.add(alb.title.toLowerCase());
    }
  });
  options.genres.forEach((g, i) => {
    if (inScope(m.genres[i])) scope.genres.add(g.toLowerCase());
  });
  return scope;
}

/**
 * Splits a (search-filtered) list into what to show:
 * selected items always stay visible at the top, flagged if outside the scope;
 * unselected items are only shown if inside the scope.
 */
export function partitionForScope<T>(
  filtered: T[],
  isSelected: (item: T) => boolean,
  isInScope: (item: T) => boolean
): { selected: T[]; unselected: T[]; outOfScope: Set<T> } {
  const selected: T[] = [];
  const unselected: T[] = [];
  const outOfScope = new Set<T>();
  for (const item of filtered) {
    const inScope = isInScope(item);
    if (isSelected(item)) {
      selected.push(item);
      if (!inScope) outOfScope.add(item);
    } else if (inScope) {
      unselected.push(item);
    }
  }
  return { selected, unselected, outOfScope };
}
