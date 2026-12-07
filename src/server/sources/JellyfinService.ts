// Jellyfin and Emby music servers.
//
// Jellyfin started as a fork of Emby, so the two still share most of their API: the same sign-in,
// library and item endpoints, and the same audio stream URL. They differ in how a client
// identifies itself and passes its access token, handled by authHeaders() and tokenParam().
//
// Libraries are stored as `jellyfin://<serverId>/<libraryId>`, songs as
// `jellyfin://<serverId>/<libraryId>/<itemId>` and artwork as `jellyfin://image/<itemId>/<tag>`,
// so nothing server-specific (address, token) is ever written into the track tables.
import crypto from 'node:crypto';
import path from 'node:path';
import {
  computeTrackEnergyLevel,
  extractCanonicalGenreDisplays,
  resolveTrackEraMetadata,
} from '../../shared/metadataNormalizer.ts';
import {
  JellyfinConfig,
  JellyfinProduct,
  JellyfinRemoteLibrary,
  LibraryInfo,
  SUPPORTED_EXTENSIONS,
} from '../../shared/types.ts';
import { getServerSettings, saveServerSettings } from '../routes/settings.ts';
import type { ScannedPlexTrackItem } from './PlexService.ts';

const CLIENT_NAME = 'Radiarr';
const CLIENT_VERSION = '1.0.0';
const PAGE_SIZE = 1000;
const TICKS_PER_MS = 10_000;
const SUPPORTED_EXT_SET = new Set<string>(SUPPORTED_EXTENSIONS);

export const JELLYFIN_SCHEME = 'jellyfin://';

function hashId(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex').slice(0, 16);
}

export function productLabel(product: JellyfinProduct | undefined): string {
  return product === 'emby' ? 'Emby' : 'Jellyfin';
}

export function ensureJellyfinDeviceId(): string {
  const current = getServerSettings().jellyfinConfig;
  if (current?.deviceId) return current.deviceId;
  const deviceId = `radiarr-${crypto.randomUUID()}`;
  saveServerSettings({ jellyfinConfig: { ...(current || {}), deviceId } });
  return deviceId;
}

function quote(value: string): string {
  return `"${encodeURIComponent(value)}"`;
}

/** Headers that identify Radiarr (and, once signed in, carry the access token). */
export function authHeaders(config: Pick<JellyfinConfig, 'deviceId' | 'product' | 'userId'>, token?: string): Record<string, string> {
  const parts = [
    `Client=${quote(CLIENT_NAME)}`,
    `Device=${quote(CLIENT_NAME)}`,
    `DeviceId=${quote(config.deviceId)}`,
    `Version=${quote(CLIENT_VERSION)}`,
  ];
  if (config.product === 'emby') {
    // Emby's own scheme. Jellyfin 10.12+ no longer accepts these X-Emby headers by default.
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Emby-Authorization': `Emby ${config.userId ? `UserId=${quote(config.userId)}, ` : ''}${parts.join(', ')}`,
    };
    if (token) headers['X-Emby-Token'] = token;
    return headers;
  }
  if (token) parts.unshift(`Token=${quote(token)}`);
  return { Accept: 'application/json', Authorization: `MediaBrowser ${parts.join(', ')}` };
}

function versionAtLeast(version: string | undefined, major: number, minor: number): boolean {
  const m = (version || '').match(/^(\d+)\.(\d+)/);
  if (!m) return true; // Unknown: assume a current server.
  const [maj, min] = [Number(m[1]), Number(m[2])];
  return maj > major || (maj === major && min >= minor);
}

/**
 * The query parameter carrying the token, for URLs handed to the audio player (which can't add
 * headers). Emby uses `api_key`; current Jellyfin uses `ApiKey` (`api_key` is switched off by
 * default from Jellyfin 10.12).
 */
function tokenParam(config: JellyfinConfig): string {
  if (config.product === 'emby') return 'api_key';
  return versionAtLeast(config.serverVersion, 10, 10) ? 'ApiKey' : 'api_key';
}

/** Tidy a typed server address: add http:// if missing, drop trailing slashes and `/web/...`. */
export function normaliseServerAddress(raw: string): string {
  let uri = raw.trim();
  if (!uri) throw new Error('Enter your server address.');
  if (!/^https?:\/\//i.test(uri)) uri = `http://${uri}`;
  const url = new URL(uri);
  let pathname = url.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/web(\/.*)?$/i, '');
  return `${url.protocol}//${url.host}${pathname}`;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface JellyfinServerInfo {
  serverUri: string;
  serverId: string;
  serverName: string;
  serverVersion: string;
  product: JellyfinProduct;
}

async function readPublicInfo(baseUri: string): Promise<JellyfinServerInfo | null> {
  try {
    const res = await fetchWithTimeout(`${baseUri}/System/Info/Public`, { headers: { Accept: 'application/json' } }, 8000);
    if (!res.ok) return null;
    const info = (await res.json()) as { Id?: string; ServerName?: string; Version?: string; ProductName?: string };
    if (!info?.Id) return null;
    const product: JellyfinProduct = /jellyfin/i.test(info.ProductName || '') ? 'jellyfin' : 'emby';
    return {
      serverUri: baseUri,
      serverId: info.Id,
      serverName: info.ServerName || productLabel(product),
      serverVersion: info.Version || '',
      product,
    };
  } catch {
    return null;
  }
}

/**
 * Find the server at a typed address: as typed, then on the default port (8096), then under
 * `/emby` (some Emby setups). Tells Jellyfin and Emby apart.
 */
export async function findJellyfinServer(rawAddress: string): Promise<JellyfinServerInfo> {
  const base = normaliseServerAddress(rawAddress);
  const candidates = [base];
  const url = new URL(base);
  const basePath = url.pathname.replace(/\/+$/, '');
  if (!url.port && url.protocol === 'http:') candidates.push(`${url.protocol}//${url.hostname}:8096${basePath}`);
  candidates.push(...candidates.map((c) => `${c}/emby`));
  for (const candidate of candidates) {
    const info = await readPublicInfo(candidate);
    if (info) return info;
  }
  throw new Error(`No Jellyfin or Emby server answered at ${base}. Check the address, and that this phone can reach it.`);
}

/** Sign in with a username and password, and remember the server and account. */
export async function signInToJellyfin(rawAddress: string, username: string, password: string): Promise<JellyfinConfig> {
  const server = await findJellyfinServer(rawAddress);
  const deviceId = ensureJellyfinDeviceId();
  const res = await fetchWithTimeout(`${server.serverUri}/Users/AuthenticateByName`, {
    method: 'POST',
    headers: { ...authHeaders({ deviceId, product: server.product }), 'Content-Type': 'application/json' },
    body: JSON.stringify({ Username: username, Pw: password }),
  });
  if (res.status === 401 || res.status === 403) throw new Error('Wrong username or password.');
  if (!res.ok) throw new Error(`${productLabel(server.product)} sign-in failed (HTTP ${res.status}).`);
  const data = (await res.json()) as { AccessToken?: string; User?: { Id?: string; Name?: string }; ServerId?: string };
  if (!data.AccessToken || !data.User?.Id) throw new Error(`${productLabel(server.product)} did not return a sign-in.`);
  const config: JellyfinConfig = {
    deviceId,
    product: server.product,
    serverUri: server.serverUri,
    serverId: data.ServerId || server.serverId,
    serverName: server.serverName,
    serverVersion: server.serverVersion,
    userId: data.User.Id,
    username: data.User.Name || username,
    accessToken: data.AccessToken,
  };
  saveServerSettings({ jellyfinConfig: config });
  return config;
}

/** Forget the account (the device id is kept, so the server sees the same device next time). */
export async function signOutOfJellyfin(): Promise<void> {
  const config = getServerSettings().jellyfinConfig;
  if (config?.serverUri && config.accessToken) {
    // Best effort: end the session on the server too.
    fetchWithTimeout(`${config.serverUri}/Sessions/Logout`, { method: 'POST', headers: authHeaders(config, config.accessToken) }, 5000).catch(() => {});
  }
  saveServerSettings({ jellyfinConfig: config?.deviceId ? { deviceId: config.deviceId } : undefined });
}

function connectedConfig(): JellyfinConfig & { serverUri: string; accessToken: string; userId: string } {
  const config = getServerSettings().jellyfinConfig;
  if (!config?.serverUri || !config.accessToken || !config.userId) {
    throw new Error('Jellyfin/Emby server is not connected.');
  }
  return config as JellyfinConfig & { serverUri: string; accessToken: string; userId: string };
}

async function getJson<T>(pathAndQuery: string): Promise<T> {
  const config = connectedConfig();
  const res = await fetchWithTimeout(`${config.serverUri}${pathAndQuery}`, { headers: authHeaders(config, config.accessToken) }, 60000);
  if (res.status === 401) throw new Error(`${productLabel(config.product)} sign-in has expired. Sign in again in Settings.`);
  if (!res.ok) throw new Error(`${productLabel(config.product)} request failed (HTTP ${res.status}).`);
  return (await res.json()) as T;
}

/** Use a different address for the same server (for example a home address versus a remote one). */
export async function setJellyfinServerAddress(rawAddress: string): Promise<JellyfinConfig> {
  const config = connectedConfig();
  const server = await findJellyfinServer(rawAddress);
  if (config.serverId && server.serverId !== config.serverId) {
    throw new Error('That address belongs to a different server. Sign out first to switch servers.');
  }
  const next = { ...config, serverUri: server.serverUri, serverVersion: server.serverVersion };
  saveServerSettings({ jellyfinConfig: next });
  return next;
}

interface ViewItem {
  Id: string;
  Name?: string;
  CollectionType?: string;
}

/** The server's music libraries, each marked with the Radiarr library it's imported as (if any). */
export async function fetchJellyfinMusicLibraries(existing: LibraryInfo[]): Promise<JellyfinRemoteLibrary[]> {
  const config = connectedConfig();
  let views: ViewItem[] | undefined;
  // Current Jellyfin: /UserViews. Emby and older Jellyfin: /Users/<id>/Views.
  const paths =
    config.product === 'emby'
      ? [`/Users/${encodeURIComponent(config.userId)}/Views`]
      : [`/UserViews?userId=${encodeURIComponent(config.userId)}`, `/Users/${encodeURIComponent(config.userId)}/Views`];
  let lastError: unknown;
  for (const p of paths) {
    try {
      views = (await getJson<{ Items?: ViewItem[] }>(p)).Items || [];
      break;
    } catch (err) {
      lastError = err;
    }
  }
  if (!views) throw lastError instanceof Error ? lastError : new Error('Could not list libraries.');
  const byPath = new Map(existing.map((l) => [l.path, l.id]));
  return views
    .filter((v) => (v.CollectionType || '').toLowerCase() === 'music')
    .map((v) => ({
      id: v.Id,
      title: v.Name || 'Music',
      connectedLibraryId: byPath.get(jellyfinLibraryPath(config.serverId || 'server', v.Id)) ?? null,
    }));
}

export function jellyfinLibraryPath(serverId: string, libraryId: string): string {
  return `${JELLYFIN_SCHEME}${serverId}/${libraryId}`;
}

/** `jellyfin://<serverId>/<libraryId>` -> library id. */
export function jellyfinLibraryIdFromPath(libraryPath: string): string {
  return libraryPath.slice(JELLYFIN_SCHEME.length).split('/')[1] || '';
}

interface AudioItem {
  Id: string;
  Name?: string;
  Album?: string;
  AlbumId?: string;
  AlbumArtist?: string;
  AlbumArtists?: Array<{ Name?: string; Id?: string }>;
  Artists?: string[];
  IndexNumber?: number;
  ParentIndexNumber?: number;
  ProductionYear?: number;
  PremiereDate?: string;
  RunTimeTicks?: number;
  Genres?: string[];
  Container?: string;
  Path?: string;
  DateCreated?: string;
  ImageTags?: { Primary?: string };
  AlbumPrimaryImageTag?: string;
  NormalizationGain?: number;
  MediaSources?: Array<{ Size?: number; Container?: string; Path?: string }>;
}

interface AlbumItem {
  Id: string;
  Name?: string;
  AlbumArtist?: string;
  ProductionYear?: number;
  PremiereDate?: string;
  Genres?: string[];
  ImageTags?: { Primary?: string };
}

interface ArtistItem {
  Id: string;
  Name?: string;
  ImageTags?: { Primary?: string };
}

async function fetchAllPages<T>(basePath: string): Promise<T[]> {
  const out: T[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const page = await getJson<{ Items?: T[]; TotalRecordCount?: number }>(`${basePath}&StartIndex=${start}&Limit=${PAGE_SIZE}`);
    const items = page.Items || [];
    out.push(...items);
    const total = typeof page.TotalRecordCount === 'number' ? page.TotalRecordCount : null;
    if (items.length < PAGE_SIZE || (total !== null && out.length >= total)) break;
  }
  return out;
}

const parseIsoYear = (iso?: string | null): number | null => {
  if (!iso || typeof iso !== 'string') return null;
  const m = iso.match(/\b(1\d{3}|20\d{2})\b/);
  return m ? parseInt(m[1], 10) : null;
};

const artRef = (itemId: string | undefined, tag: string | undefined): string | null =>
  itemId && tag ? `${JELLYFIN_SCHEME}image/${itemId}/${tag}` : null;

/**
 * Every song in a Jellyfin/Emby music library, in the same shape as a Plex import, so the scanner
 * stores both the same way. Includes Jellyfin's loudness analysis (NormalizationGain) when present.
 */
export async function fetchJellyfinLibraryCatalog(libraryId: string): Promise<{
  tracks: ScannedPlexTrackItem[];
  skippedByExt: Record<string, number>;
}> {
  const config = connectedConfig();
  const serverId = config.serverId || 'server';
  const user = encodeURIComponent(config.userId);
  const parent = encodeURIComponent(libraryId);

  // Albums first, for album-level genres, years and covers (tracks don't always carry them).
  const albums = new Map<string, AlbumItem>();
  try {
    const list = await fetchAllPages<AlbumItem>(
      `/Items?UserId=${user}&ParentId=${parent}&IncludeItemTypes=MusicAlbum&Recursive=true&Fields=Genres,PremiereDate,ProductionYear&EnableImageTypes=Primary&SortBy=SortName`
    );
    for (const a of list) albums.set(a.Id, a);
  } catch {
    // Non-fatal: songs carry most of the same details.
  }

  // Album artists, for artist photos (only those that actually have one).
  const artistArt = new Map<string, string>();
  try {
    const list = await fetchAllPages<ArtistItem>(
      `/Artists/AlbumArtists?UserId=${user}&ParentId=${parent}&EnableImageTypes=Primary&SortBy=SortName`
    );
    for (const a of list) {
      const ref = artRef(a.Id, a.ImageTags?.Primary);
      if (a.Name && ref) artistArt.set(a.Name.toLowerCase(), ref);
    }
  } catch {
    // Non-fatal: no artist photos.
  }

  const items = await fetchAllPages<AudioItem>(
    `/Items?UserId=${user}&ParentId=${parent}&IncludeItemTypes=Audio&Recursive=true` +
      `&Fields=Genres,Path,MediaSources,DateCreated,PremiereDate,ProductionYear&EnableImageTypes=Primary&SortBy=SortName`
  );

  const results: ScannedPlexTrackItem[] = [];
  const skippedByExt: Record<string, number> = {};

  for (const item of items) {
    if (!item?.Id) continue;
    const source = item.MediaSources?.[0];
    const filePathOnServer = item.Path || source?.Path || '';
    const rawExt =
      (filePathOnServer ? path.extname(filePathOnServer) : '') ||
      (item.Container ? `.${item.Container.split(',')[0]}` : '') ||
      (source?.Container ? `.${source.Container.split(',')[0]}` : '') ||
      '.mp3';
    const ext = rawExt.toLowerCase();
    if (!SUPPORTED_EXT_SET.has(ext)) {
      skippedByExt[ext] = (skippedByExt[ext] || 0) + 1;
      continue;
    }

    const album = item.AlbumId ? albums.get(item.AlbumId) : undefined;
    const albumTitle = (item.Album || album?.Name || 'Singles').trim();
    const albumArtist = (
      item.AlbumArtist ||
      item.AlbumArtists?.[0]?.Name ||
      album?.AlbumArtist ||
      item.Artists?.[0] ||
      'Unknown Artist'
    ).trim();
    const trackArtist = (item.Artists && item.Artists.length > 0 ? item.Artists.join(', ') : albumArtist).trim();
    const trackTitle = (item.Name || 'Untitled Track').trim();

    const albumYear = album?.ProductionYear ?? parseIsoYear(album?.PremiereDate) ?? null;
    const rawTrackYear = item.ProductionYear ?? parseIsoYear(item.PremiereDate) ?? albumYear;
    const eraMeta = resolveTrackEraMetadata({
      year: rawTrackYear,
      originalYear: null,
      albumYear,
      title: trackTitle,
      album: albumTitle,
      artist: trackArtist,
      albumArtist,
    });
    const trackYear = eraMeta.originalYear ?? eraMeta.effectiveYear;

    const effectiveGenres = item.Genres && item.Genres.length > 0 ? item.Genres : album?.Genres || [];
    const rawGenreStr = effectiveGenres.length > 0 ? effectiveGenres.join(', ') : null;
    const canonicalGenres = extractCanonicalGenreDisplays(rawGenreStr, eraMeta.isReissueOrComp);
    const genreStr = canonicalGenres.length > 0 ? canonicalGenres.join(', ') : rawGenreStr;

    const durationMs = Math.max(1000, Math.round(Number(item.RunTimeTicks || 0) / TICKS_PER_MS) || 180000);
    const energyLevel = computeTrackEnergyLevel({
      title: trackTitle,
      album: albumTitle,
      genre: genreStr,
      mood: null,
      bpm: null,
      durationMs,
    });

    const artPath =
      artRef(item.AlbumId, item.AlbumPrimaryImageTag) ||
      artRef(album?.Id, album?.ImageTags?.Primary) ||
      artRef(item.Id, item.ImageTags?.Primary);

    const albumId = hashId(`jellyfin::${serverId}::${albumArtist.toLowerCase()}::${albumTitle.toLowerCase()}`);
    const virtualFilePath = `${jellyfinLibraryPath(serverId, libraryId)}/${item.Id}`;

    const missingFields: string[] = [];
    if (!item.Name) missingFields.push('title');
    if (!item.AlbumArtist && !(item.Artists && item.Artists.length)) missingFields.push('artist');
    if (!item.Album) missingFields.push('album');

    const created = item.DateCreated ? Date.parse(item.DateCreated) : NaN;
    const gain = typeof item.NormalizationGain === 'number' && Number.isFinite(item.NormalizationGain) ? item.NormalizationGain : null;

    results.push({
      trackId: hashId(virtualFilePath),
      albumId,
      albumTitle,
      albumArtist,
      albumYear: eraMeta.originalYear ?? albumYear,
      artPath,
      artistArtPath: artistArt.get(albumArtist.toLowerCase()) ?? null,
      filePath: virtualFilePath,
      ext,
      fileSize: Number(source?.Size || 0),
      mtimeMs: Number.isFinite(created) ? created : 1,
      title: trackTitle,
      artist: trackArtist,
      trackNumber: Math.max(1, Number(item.IndexNumber || 1)),
      discNumber: Math.max(1, Number(item.ParentIndexNumber || 1)),
      year: trackYear,
      originalYear: eraMeta.originalYear,
      genre: genreStr,
      bpm: null,
      mood: null,
      energyLevel,
      isReissueOrComp: eraMeta.isReissueOrComp,
      durationMs,
      tagsIncomplete: missingFields.length > 0,
      missingFields,
      gainDb: gain,
    });
  }

  return { tracks: results, skippedByExt };
}

/** `jellyfin://<server>/<library>/<item>` -> the song's direct-play URL (original file, no conversion). */
export function resolveJellyfinStreamUrl(virtualFilePath: string): string | null {
  if (!virtualFilePath.startsWith(JELLYFIN_SCHEME) || virtualFilePath.startsWith(`${JELLYFIN_SCHEME}image/`)) return null;
  const config = getServerSettings().jellyfinConfig;
  if (!config?.serverUri || !config.accessToken) return null;
  const itemId = virtualFilePath.slice(JELLYFIN_SCHEME.length).split('/')[2];
  if (!itemId) return null;
  const url = new URL(`${config.serverUri}/Audio/${encodeURIComponent(itemId)}/stream`);
  url.searchParams.set('static', 'true');
  url.searchParams.set('deviceId', config.deviceId);
  url.searchParams.set(tokenParam(config), config.accessToken);
  return url.toString();
}

/** `jellyfin://image/<item>/<tag>` -> an image URL, resized by the server to `maxPx`. */
export function resolveJellyfinArtUrl(virtualArtPath: string, maxPx = 800): string | null {
  if (!virtualArtPath.startsWith(`${JELLYFIN_SCHEME}image/`)) return null;
  const config = getServerSettings().jellyfinConfig;
  if (!config?.serverUri) return null;
  const [itemId, tag] = virtualArtPath.slice(`${JELLYFIN_SCHEME}image/`.length).split('/');
  if (!itemId) return null;
  const url = new URL(`${config.serverUri}/Items/${encodeURIComponent(itemId)}/Images/Primary`);
  if (tag) url.searchParams.set('tag', tag);
  url.searchParams.set('maxWidth', String(maxPx));
  url.searchParams.set('maxHeight', String(maxPx));
  url.searchParams.set('quality', '90');
  return url.toString();
}
