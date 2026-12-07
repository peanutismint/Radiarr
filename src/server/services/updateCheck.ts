import fs from 'node:fs';
import path from 'node:path';
import { APP_VERSION, type UpdateStatus } from '../../shared/types.ts';

/**
 * Checks GitHub Releases for a newer Radiarr. The result is cached for a few hours, so
 * GitHub is asked at most a handful of times a day however often the web UI loads.
 */

const RELEASES_URL = 'https://api.github.com/repos/peanutismint/Radiarr/releases/latest';
const CACHE_MS = 6 * 60 * 60 * 1000; // 6 hours
const ERROR_RETRY_MS = 30 * 60 * 1000; // try again after 30 minutes if GitHub can't be reached

let cached: UpdateStatus | null = null;
let cachedAt = 0;
let inFlight: Promise<UpdateStatus> | null = null;

/** The running version: from the desktop app, else package.json, else the built-in constant. */
export function getRunningVersion(): string {
  if (process.env.RADIARR_VERSION) return process.env.RADIARR_VERSION;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
      name?: string;
      version?: string;
    };
    if (pkg.version && (!pkg.name || pkg.name.toLowerCase().includes('radiarr'))) {
      return pkg.version;
    }
  } catch {
    // fall through
  }
  return APP_VERSION;
}

/** How this copy was installed, which decides how it can be updated. */
export function getInstallType(): UpdateStatus['installType'] {
  if (process.env.RADIARR_DESKTOP === '1') return 'desktop';
  if (process.env.RADIARR_BUILD === 'ghcr') return 'docker-image';
  if (process.env.RADIARR_BUILD === 'source' || fs.existsSync('/.dockerenv')) return 'docker-source';
  return 'source';
}

/** Compares dotted versions ("0.8.10" > "0.8.9"). Ignores a leading "v". */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .slice(0, 3)
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

async function fetchLatest(): Promise<UpdateStatus> {
  const currentVersion = getRunningVersion();
  const base: UpdateStatus = {
    currentVersion,
    latestVersion: null,
    available: false,
    releaseUrl: null,
    releaseNotes: null,
    publishedAt: null,
    installType: getInstallType(),
    checkedAt: Date.now(),
    error: null,
  };
  try {
    const res = await fetch(RELEASES_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Radiarr/${currentVersion}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { ...base, error: `GitHub answered ${res.status}` };
    }
    const release = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string | null;
      published_at?: string | null;
      draft?: boolean;
      prerelease?: boolean;
    };
    const latestVersion = (release.tag_name || '').replace(/^v/i, '') || null;
    const notes = (release.body || '').trim();
    return {
      ...base,
      latestVersion,
      available: !!latestVersion && compareVersions(latestVersion, currentVersion) > 0,
      releaseUrl: release.html_url || null,
      releaseNotes: notes ? notes.slice(0, 4000) : null,
      publishedAt: release.published_at || null,
    };
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function getUpdateStatus(force = false): Promise<UpdateStatus> {
  const age = Date.now() - cachedAt;
  const maxAge = cached?.error ? ERROR_RETRY_MS : CACHE_MS;
  if (!force && cached && age < maxAge) return cached;
  if (!inFlight) {
    inFlight = fetchLatest().finally(() => {
      inFlight = null;
    });
  }
  const result = await inFlight;
  // Keep the last good answer if a forced re-check fails.
  if (result.error && cached && !cached.error) {
    return { ...cached, error: result.error };
  }
  cached = result;
  cachedAt = Date.now();
  return result;
}
