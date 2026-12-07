import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCurationLibraryScope,
  partitionForScope,
} from '../shared/curationLibraryScope.ts';
import type { CurationMetadataOptions, LibraryInfo } from '../shared/types.ts';

const lib = (id: string, name: string): LibraryInfo => ({
  id,
  name,
  sourceType: 'plex',
  path: '',
  enabled: true,
  lastScannedAt: null,
  trackCount: 0,
  albumCount: 0,
  artistCount: 0,
  removable: true,
});

const options: CurationMetadataOptions = {
  libraries: [lib('music', 'Music'), lib('xmas', 'Christmas')],
  artists: ['Bing Crosby', 'Oasis', 'Mariah Carey'],
  albums: [
    { id: 'a1', title: 'White Christmas', artist: 'Bing Crosby' },
    { id: 'a2', title: 'Definitely Maybe', artist: 'Oasis' },
    { id: 'a3', title: 'Merry Christmas', artist: 'Mariah Carey' },
    { id: 'a4', title: 'Music Box', artist: 'Mariah Carey' },
  ],
  genres: ['Holiday', 'Rock', 'Pop'],
  yearMin: null,
  yearMax: null,
  libraryMembership: {
    artists: [[1], [0], [0, 1]],
    albums: [[1], [0], [1], [0]],
    genres: [[1], [0], [0, 1]],
  },
};

test('no libraries picked means no narrowing', () => {
  assert.equal(buildCurationLibraryScope(options, []), null);
  assert.equal(buildCurationLibraryScope(options, undefined), null);
});

test('older server without membership data means no narrowing', () => {
  const { libraryMembership: _drop, ...old } = options;
  assert.equal(buildCurationLibraryScope(old, ['xmas']), null);
});

test('picking Christmas narrows artists, albums and genres', () => {
  const scope = buildCurationLibraryScope(options, ['xmas'])!;
  assert.deepEqual([...scope.artists].sort(), ['bing crosby', 'mariah carey']);
  assert.deepEqual([...scope.albumIds].sort(), ['a1', 'a3']);
  assert.deepEqual([...scope.genres].sort(), ['holiday', 'pop']);
});

test('selected items outside the scope stay visible and are flagged', () => {
  const scope = buildCurationLibraryScope(options, ['xmas'])!;
  const selected = new Set(['Oasis']);
  const result = partitionForScope(
    options.artists,
    (a) => selected.has(a),
    (a) => scope.artists.has(a.toLowerCase())
  );
  assert.deepEqual(result.pinned, ['Oasis']);
  assert.deepEqual(result.others, ['Bing Crosby', 'Mariah Carey']);
  assert.ok(result.outOfScope.has('Oasis'));
});

test('ticking an item keeps it in place until the list is refreshed', () => {
  const pinnedAtOpen = new Set<string>(); // nothing ticked when the editor opened
  const selected = new Set(['Mariah Carey']); // ticked just now
  const result = partitionForScope(
    options.artists,
    (a) => selected.has(a),
    () => true,
    (a) => pinnedAtOpen.has(a)
  );
  assert.deepEqual(result.pinned, []);
  assert.deepEqual(result.others, ['Bing Crosby', 'Oasis', 'Mariah Carey']);
});

test('stale library ids do not hide everything', () => {
  assert.equal(buildCurationLibraryScope(options, ['deleted-lib']), null);
});
