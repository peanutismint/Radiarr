import { ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { CurationMetadataOptions, ExcludeRules } from '../../shared/types.ts';

type Kind = 'genres' | 'artists' | 'albums';
const KIND_LABEL: Record<Kind, string> = { genres: 'Genre', artists: 'Artist', albums: 'Album' };
const PER_KIND = 12;

export function countExcluded(ex: ExcludeRules | undefined): number {
  return (
    (ex?.libraryIds?.length || 0) +
    (ex?.genres?.length || 0) +
    (ex?.artists?.length || 0) +
    (ex?.albums?.length || 0)
  );
}

/** Drops empty lists, so "nothing excluded" is always stored the same way (no exclude at all). */
export function cleanExclude(ex: ExcludeRules | undefined): ExcludeRules | undefined {
  if (!ex || countExcluded(ex) === 0) return undefined;
  const out: ExcludeRules = {};
  if (ex.libraryIds?.length) out.libraryIds = ex.libraryIds;
  if (ex.artists?.length) out.artists = ex.artists;
  if (ex.albums?.length) out.albums = ex.albums;
  if (ex.genres?.length) out.genres = ex.genres;
  return out;
}

/** The station editor's "Exclude" section: music to leave out whatever else matches. */
export function ExcludeEditor({
  value,
  options,
  onChange,
}: {
  value: ExcludeRules | undefined;
  options: CurationMetadataOptions | null;
  onChange: (next: ExcludeRules | undefined) => void;
}) {
  const count = countExcluded(value);
  const [open, setOpen] = useState<boolean>(() => count > 0);
  const [query, setQuery] = useState<string>('');

  const toggle = (field: keyof ExcludeRules, item: string) => {
    const current = value?.[field] || [];
    onChange(
      cleanExclude({
        ...value,
        [field]: current.includes(item) ? current.filter((x) => x !== item) : [...current, item],
      })
    );
  };

  const albumLabel = (id: string) => {
    const album = options?.albums.find((a) => a.id === id || a.title === id);
    return album ? `${album.title} (${album.artist})` : id;
  };

  const chosen: Array<{ kind: Kind; value: string; label: string }> = [
    ...(value?.genres || []).map((v) => ({ kind: 'genres' as const, value: v, label: v })),
    ...(value?.artists || []).map((v) => ({ kind: 'artists' as const, value: v, label: v })),
    ...(value?.albums || []).map((v) => ({ kind: 'albums' as const, value: v, label: albumLabel(v) })),
  ];

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !options) return [];
    const has = (s: string) => s.toLowerCase().includes(q);
    return [
      ...options.genres.filter(has).slice(0, PER_KIND).map((g) => ({ kind: 'genres' as Kind, value: g, label: g })),
      ...options.artists.filter(has).slice(0, PER_KIND).map((a) => ({ kind: 'artists' as Kind, value: a, label: a })),
      ...options.albums
        .filter((a) => has(a.title) || has(a.artist))
        .slice(0, PER_KIND)
        .map((a) => ({ kind: 'albums' as Kind, value: a.id, label: `${a.title} (${a.artist})` })),
    ].filter((h) => !(value?.[h.kind] || []).includes(h.value));
  }, [query, options, value]);

  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full px-3.5 py-2.5 bg-zinc-50 dark:bg-zinc-950/50 flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span>Exclude</span>
          <span className="text-[10px] px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-semibold">
            {count === 0 ? 'Nothing' : `${count} left out`}
          </span>
        </div>
        {open ? <ChevronDown className="w-4 h-4 shrink-0" /> : <ChevronRight className="w-4 h-4 shrink-0" />}
      </button>
      {open && (
        <div className="p-3.5 bg-white dark:bg-zinc-900 space-y-3">
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Never play this music here, even if it matches the rules above. For example, keep a Christmas library out of an all-music shuffle.
          </p>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Libraries</div>
            <div className="flex flex-wrap gap-2">
              {options?.libraries
                .filter((l) => l.enabled || value?.libraryIds?.includes(l.id))
                .map((lib) => {
                  const on = !!value?.libraryIds?.includes(lib.id);
                  return (
                    <button
                      key={lib.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle('libraryIds', lib.id)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
                        on
                          ? 'border-rose-600 bg-rose-600 text-white'
                          : 'border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      {lib.name}
                    </button>
                  );
                })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Genres, artists and albums</div>
            {chosen.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {chosen.map((c) => (
                  <button
                    key={`${c.kind}:${c.value}`}
                    type="button"
                    onClick={() => toggle(c.kind, c.value)}
                    title={`${KIND_LABEL[c.kind]}. Click to stop excluding it.`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-rose-600 text-white cursor-pointer"
                  >
                    {c.label}
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search for something to leave out..."
                aria-label="Search for music to exclude"
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-zinc-900 dark:text-zinc-100"
              />
            </div>
            {query.trim() && (
              <div className="max-h-44 overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800">
                {hits.length === 0 ? (
                  <div className="px-3 py-2 text-[11px] text-zinc-500 dark:text-zinc-400">Nothing else in your library matches.</div>
                ) : (
                  hits.map((h) => (
                    <button
                      key={`${h.kind}:${h.value}`}
                      type="button"
                      onClick={() => toggle(h.kind, h.value)}
                      className="w-full px-3 py-1.5 flex items-center justify-between gap-3 text-left text-xs text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <span className="truncate">{h.label}</span>
                      <span className="text-[10px] text-zinc-400 shrink-0">{KIND_LABEL[h.kind]}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
