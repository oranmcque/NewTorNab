import type {
  CatalogBrowseResponse,
  CatalogDetailResponse,
  CatalogEpisode,
  CatalogItem,
  CatalogSeason,
  EngineConfig,
} from './types.ts';
import { validateEndpointUrl } from './urlGuard.ts';

interface TvmazeShowRaw {
  id: number;
  name?: string;
  type?: string;
  language?: string | null;
  genres?: string[];
  status?: string | null;
  runtime?: number | null;
  averageRuntime?: number | null;
  premiered?: string | null;
  ended?: string | null;
  weight?: number | null;
  schedule?: { time?: string; days?: string[] };
  rating?: { average?: number | null };
  network?: { name?: string } | null;
  webChannel?: { name?: string } | null;
  externals?: { imdb?: string | null };
  image?: { medium?: string; original?: string } | null;
  summary?: string | null;
  _embedded?: {
    episodes?: Array<{
      id: number;
      name?: string;
      season?: number;
      number?: number;
      airdate?: string;
      airtime?: string;
      runtime?: number | null;
      summary?: string | null;
    }>;
    seasons?: Array<{
      id: number;
      number?: number;
      episodeOrder?: number | null;
      premiereDate?: string | null;
      endDate?: string | null;
    }>;
  };
}

interface TmdbListItemRaw {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  popularity?: number;
  genre_ids?: number[];
}

interface TmdbListResponse {
  results?: TmdbListItemRaw[];
}

interface TmdbMovieDetailRaw {
  id: number;
  title?: string;
  tagline?: string;
  overview?: string;
  status?: string;
  runtime?: number | null;
  release_date?: string;
  vote_average?: number;
  imdb_id?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: Array<{ id: number; name: string }>;
  production_companies?: Array<{ id: number; name: string }>;
}

interface TmdbTvDetailRaw {
  id: number;
  name?: string;
  tagline?: string;
  overview?: string;
  status?: string;
  episode_run_time?: number[];
  first_air_date?: string;
  vote_average?: number;
  number_of_seasons?: number;
  number_of_episodes?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: Array<{ id: number; name: string }>;
  networks?: Array<{ id: number; name: string }>;
  seasons?: Array<{
    season_number: number;
    episode_count?: number;
    air_date?: string | null;
  }>;
  external_ids?: { imdb_id?: string | null };
}

const TMDB_GENRE_MAP: Record<number, string> = {
  28: 'Action',
  12: 'Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  14: 'Fantasy',
  36: 'History',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Romance',
  878: 'Sci-Fi',
  10770: 'TV Movie',
  53: 'Thriller',
  10752: 'War',
  37: 'Western',
  10759: 'Action & Adventure',
  10762: 'Kids',
  10763: 'News',
  10764: 'Reality',
  10765: 'Sci-Fi & Fantasy',
  10766: 'Soap',
  10767: 'Talk',
  10768: 'War & Politics',
};

const TVMAZE_NOISE_TYPES = new Set(['talk show', 'news', 'game show', 'sports', 'panel show', 'variety']);

const TVMAZE_PAGES_CACHE_TTL_MS = 20 * 60 * 1000;
const BROWSE_CACHE_TTL_MS = 10 * 60 * 1000;

let tvmazeIndexCache: { origin: string; expiresAt: number; shows: TvmazeShowRaw[] } | null = null;
const browseCache = new Map<string, { expiresAt: number; data: CatalogBrowseResponse }>();

function stripHtml(input?: string | null): string {
  if (!input) return '';
  return input
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeImageUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeKey(title: string, mediaType: 'movie' | 'tv'): string {
  return `${mediaType}:${title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
}

function buildTmdbRequest(
  pathWithQuery: string,
  apiKey: string
): { url: string; headers: Record<string, string> } {
  const trimmed = apiKey.trim();
  const isBearer = trimmed.startsWith('eyJ') || trimmed.length > 60;
  const base = `https://api.themoviedb.org/3${pathWithQuery}`;
  if (isBearer) {
    return {
      url: base,
      headers: { Authorization: `Bearer ${trimmed}` },
    };
  }
  const url = new URL(base);
  url.searchParams.set('api_key', trimmed);
  return { url: url.toString(), headers: {} };
}

async function fetchJson<T>(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'VaultEngine/1.0',
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function getTvmazeOrigin(config: EngineConfig): string {
  const base = validateEndpointUrl(config.apis.tvmaze.baseUrl || 'https://api.tvmaze.com', {
    allowLocalNetwork: true,
  });
  return base.toString().replace(/\/+$/, '');
}

function mapTvmazeShow(show: TvmazeShowRaw): CatalogItem | null {
  if (!show.name) return null;
  const year = show.premiered ? Number(show.premiered.slice(0, 4)) : undefined;
  const network = show.network?.name || show.webChannel?.name || undefined;
  return {
    id: `tvmaze-show-${show.id}`,
    title: show.name,
    mediaType: 'tv',
    year: Number.isFinite(year) ? year : undefined,
    releaseDate: show.premiered || undefined,
    network,
    status: show.status || undefined,
    rating: typeof show.rating?.average === 'number' ? Number(show.rating.average.toFixed(1)) : null,
    popularity: typeof show.weight === 'number' ? show.weight : 0,
    genres: Array.isArray(show.genres) && show.genres.length > 0 ? show.genres : undefined,
    overview: stripHtml(show.summary) || undefined,
    posterUrl: safeImageUrl(show.image?.medium || show.image?.original),
    backdropUrl: safeImageUrl(show.image?.original || show.image?.medium),
    imdbId: show.externals?.imdb ?? null,
    tvmazeId: show.id,
    runtime: show.averageRuntime ?? show.runtime ?? null,
    source: 'tvmaze',
  };
}

function mapTmdbItem(raw: TmdbListItemRaw, mediaType: 'movie' | 'tv'): CatalogItem | null {
  const title = mediaType === 'movie' ? raw.title : raw.name;
  if (!title) return null;
  const relDate = mediaType === 'movie' ? raw.release_date : raw.first_air_date;
  const year = relDate ? Number(relDate.slice(0, 4)) : undefined;
  const genres = Array.isArray(raw.genre_ids)
    ? raw.genre_ids.map((id) => TMDB_GENRE_MAP[id]).filter((g): g is string => Boolean(g))
    : undefined;
  return {
    id: `tmdb-${mediaType}-${raw.id}`,
    title,
    mediaType,
    year: Number.isFinite(year) ? year : undefined,
    releaseDate: relDate || undefined,
    rating:
      typeof raw.vote_average === 'number' && raw.vote_average > 0
        ? Number(raw.vote_average.toFixed(1))
        : null,
    popularity: typeof raw.popularity === 'number' ? raw.popularity : 0,
    genres: genres && genres.length > 0 ? genres : undefined,
    overview: raw.overview?.trim() || undefined,
    posterUrl: raw.poster_path ? `https://image.tmdb.org/t/p/w500${raw.poster_path}` : null,
    backdropUrl: raw.backdrop_path ? `https://image.tmdb.org/t/p/w780${raw.backdrop_path}` : null,
    tmdbId: raw.id,
    source: 'tmdb',
  };
}

async function getTvmazeCatalogIndex(origin: string): Promise<TvmazeShowRaw[]> {
  if (tvmazeIndexCache && tvmazeIndexCache.origin === origin && tvmazeIndexCache.expiresAt > Date.now()) {
    return tvmazeIndexCache.shows;
  }

  // Fetch two index pages (~480 shows) in parallel for a rich, fast browseable catalog without an API key
  const settled = await Promise.allSettled([
    fetchJson<TvmazeShowRaw[]>(`${origin}/shows?page=0`, {}, 9000),
    fetchJson<TvmazeShowRaw[]>(`${origin}/shows?page=1`, {}, 9000),
  ]);

  const shows: TvmazeShowRaw[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      shows.push(...res.value);
    }
  }

  if (shows.length > 0) {
    tvmazeIndexCache = {
      origin,
      expiresAt: Date.now() + TVMAZE_PAGES_CACHE_TTL_MS,
      shows,
    };
  }
  return shows;
}

async function fetchItunesTopMovies(limit = 36): Promise<CatalogItem[]> {
  try {
    const data = await fetchJson<{
      feed?: {
        entry?: Array<{
          id?: { attributes?: { 'im:id'?: string } };
          'im:name'?: { label?: string };
          'im:image'?: Array<{ label?: string }>;
          'im:releaseDate'?: { label?: string };
          category?: { attributes?: { label?: string } };
          summary?: { label?: string };
          'im:artist'?: { label?: string };
        }>;
      };
    }>(`https://itunes.apple.com/us/rss/topmovies/limit=${limit}/json`, {}, 8000);

    const entries = data.feed?.entry ?? [];
    const results: CatalogItem[] = [];
    for (let idx = 0; idx < entries.length; idx++) {
      const e = entries[idx];
      const title = e['im:name']?.label?.trim();
      if (!title) continue;
      const images = e['im:image'] ?? [];
      const rawImg = images[images.length - 1]?.label;
      const upgradedPoster = rawImg
        ? rawImg.replace(/\d+x\d+bb\./i, '600x900bb.')
        : null;
      const relIso = e['im:releaseDate']?.label?.slice(0, 10);
      const year = relIso ? Number(relIso.slice(0, 4)) : undefined;
      const genre = e.category?.attributes?.label?.trim();
      const idNum = e.id?.attributes?.['im:id'] || String(idx);
      results.push({
        id: `itunes-movie-${idNum}`,
        title,
        mediaType: 'movie',
        year: Number.isFinite(year) ? year : undefined,
        releaseDate: relIso || undefined,
        network: e['im:artist']?.label?.trim() || 'Apple TV / Theatrical',
        genres: genre ? [genre] : undefined,
        overview: e.summary?.label?.trim() || undefined,
        posterUrl: safeImageUrl(upgradedPoster),
        backdropUrl: safeImageUrl(upgradedPoster),
        popularity: Math.max(10, 100 - idx * 2),
        source: 'itunes',
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function searchItunesMovies(query: string, limit = 14): Promise<CatalogItem[]> {
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=movie&entity=movie&limit=${limit}`;
    const data = await fetchJson<{
      results?: Array<{
        trackId?: number;
        trackName?: string;
        releaseDate?: string;
        primaryGenreName?: string;
        longDescription?: string;
        shortDescription?: string;
        artworkUrl100?: string;
        artistName?: string;
        trackTimeMillis?: number;
      }>;
    }>(url, {}, 8000);

    const items: CatalogItem[] = [];
    for (const r of data.results ?? []) {
      if (!r.trackName) continue;
      const relIso = r.releaseDate?.slice(0, 10);
      const year = relIso ? Number(relIso.slice(0, 4)) : undefined;
      const poster = r.artworkUrl100
        ? r.artworkUrl100.replace(/100x100bb\./i, '600x900bb.')
        : null;
      items.push({
        id: `itunes-movie-${r.trackId ?? r.trackName}`,
        title: r.trackName,
        mediaType: 'movie',
        year: Number.isFinite(year) ? year : undefined,
        releaseDate: relIso || undefined,
        network: r.artistName || 'Film',
        genres: r.primaryGenreName ? [r.primaryGenreName] : undefined,
        overview: (r.longDescription || r.shortDescription || '').trim() || undefined,
        posterUrl: safeImageUrl(poster),
        backdropUrl: safeImageUrl(poster),
        runtime: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 60000) : null,
        source: 'itunes',
      });
    }
    return items;
  } catch {
    return [];
  }
}

function mergeCatalogItems(primary: CatalogItem[], secondary: CatalogItem[]): CatalogItem[] {
  const map = new Map<string, CatalogItem>();
  for (const item of primary) {
    map.set(normalizeKey(item.title, item.mediaType), item);
  }
  for (const item of secondary) {
    const key = normalizeKey(item.title, item.mediaType);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, item);
    } else {
      map.set(key, {
        ...existing,
        posterUrl: existing.posterUrl || item.posterUrl,
        backdropUrl: existing.backdropUrl || item.backdropUrl,
        overview: existing.overview || item.overview,
        rating: existing.rating ?? item.rating,
        network: existing.network || item.network,
        status: existing.status || item.status,
        imdbId: existing.imdbId || item.imdbId,
        tvmazeId: existing.tvmazeId ?? item.tvmazeId,
        tmdbId: existing.tmdbId ?? item.tmdbId,
        genres: existing.genres?.length ? existing.genres : item.genres,
      });
    }
  }
  return Array.from(map.values());
}

export async function searchCatalog(
  config: EngineConfig,
  params: { query: string; type?: 'all' | 'tv' | 'movie' }
): Promise<{ items: CatalogItem[]; sources: string[] }> {
  const query = params.query.trim();
  const type = params.type ?? 'all';
  if (!query) return { items: [], sources: [] };

  const sources: string[] = [];
  const tmdbEnabled = Boolean(config.apis.tmdb.enabled && config.apis.tmdb.apiKey.trim());
  const tvmazeEnabled = config.apis.tvmaze.enabled;
  const lang = encodeURIComponent(config.apis.tmdb.language || 'en-US');

  const tasks: Array<Promise<{ source: string; items: CatalogItem[] }>> = [];

  if ((type === 'all' || type === 'tv') && tvmazeEnabled) {
    tasks.push(
      (async () => {
        try {
          const origin = getTvmazeOrigin(config);
          const raw = await fetchJson<Array<{ score?: number; show?: TvmazeShowRaw }>>(
            `${origin}/search/shows?q=${encodeURIComponent(query)}`
          );
          const mapped = raw
            .map((entry) => (entry.show ? mapTvmazeShow(entry.show) : null))
            .filter((x): x is CatalogItem => Boolean(x))
            .slice(0, 20);
          return { source: 'TVmaze', items: mapped };
        } catch {
          return { source: 'TVmaze', items: [] };
        }
      })()
    );
  }

  if (tmdbEnabled) {
    if (type === 'all' || type === 'tv') {
      tasks.push(
        (async () => {
          try {
            const req = buildTmdbRequest(
              `/search/tv?query=${encodeURIComponent(query)}&language=${lang}&include_adult=false`,
              config.apis.tmdb.apiKey
            );
            const data = await fetchJson<TmdbListResponse>(req.url, { headers: req.headers });
            const mapped = (data.results ?? [])
              .slice(0, 16)
              .map((r) => mapTmdbItem(r, 'tv'))
              .filter((x): x is CatalogItem => Boolean(x));
            return { source: 'TMDB', items: mapped };
          } catch {
            return { source: 'TMDB', items: [] };
          }
        })()
      );
    }

    if (type === 'all' || type === 'movie') {
      tasks.push(
        (async () => {
          try {
            const req = buildTmdbRequest(
              `/search/movie?query=${encodeURIComponent(query)}&language=${lang}&include_adult=false`,
              config.apis.tmdb.apiKey
            );
            const data = await fetchJson<TmdbListResponse>(req.url, { headers: req.headers });
            const mapped = (data.results ?? [])
              .slice(0, 16)
              .map((r) => mapTmdbItem(r, 'movie'))
              .filter((x): x is CatalogItem => Boolean(x));
            return { source: 'TMDB', items: mapped };
          } catch {
            return { source: 'TMDB', items: [] };
          }
        })()
      );
    }
  } else if (type === 'all' || type === 'movie') {
    tasks.push(
      (async () => {
        const items = await searchItunesMovies(query, 14);
        return { source: 'Apple TV Catalog', items };
      })()
    );
  }

  const settled = await Promise.all(tasks);
  let merged: CatalogItem[] = [];
  for (const res of settled) {
    if (res.items.length > 0 && !sources.includes(res.source)) {
      sources.push(res.source);
    }
    merged = mergeCatalogItems(merged, res.items);
  }

  // Prioritize exact/starts-with title matches, then poster availability + rating
  const qLower = query.toLowerCase();
  merged.sort((a, b) => {
    const aExact = a.title.toLowerCase() === qLower ? 2 : a.title.toLowerCase().startsWith(qLower) ? 1 : 0;
    const bExact = b.title.toLowerCase() === qLower ? 2 : b.title.toLowerCase().startsWith(qLower) ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    const aPoster = a.posterUrl ? 1 : 0;
    const bPoster = b.posterUrl ? 1 : 0;
    if (aPoster !== bPoster) return bPoster - aPoster;
    return (b.rating ?? 0) - (a.rating ?? 0);
  });

  return { items: merged.slice(0, 40), sources };
}

export async function browseCatalog(
  config: EngineConfig,
  params: {
    category?: 'trending' | 'popular' | 'top_rated';
    type?: 'all' | 'tv' | 'movie';
  }
): Promise<CatalogBrowseResponse> {
  const category = params.category ?? 'trending';
  const type = params.type ?? 'tv';
  const tmdbEnabled = Boolean(config.apis.tmdb.enabled && config.apis.tmdb.apiKey.trim());
  const cacheKey = `${category}:${type}:${tmdbEnabled ? 'tmdb' : 'notmdb'}:${config.apis.tmdb.language}`;

  const cached = browseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const sources: string[] = [];
  let tvItems: CatalogItem[] = [];
  let movieItems: CatalogItem[] = [];
  const lang = encodeURIComponent(config.apis.tmdb.language || 'en-US');

  const tasks: Promise<void>[] = [];

  if (type === 'tv' || type === 'all') {
    tasks.push(
      (async () => {
        let fromTmdb: CatalogItem[] = [];
        let fromTvmaze: CatalogItem[] = [];

        if (tmdbEnabled) {
          try {
            const endpoint =
              category === 'trending'
                ? `/trending/tv/week?language=${lang}`
                : category === 'top_rated'
                  ? `/tv/top_rated?language=${lang}`
                  : `/tv/popular?language=${lang}`;
            const req = buildTmdbRequest(endpoint, config.apis.tmdb.apiKey);
            const data = await fetchJson<TmdbListResponse>(req.url, { headers: req.headers });
            fromTmdb = (data.results ?? [])
              .map((r) => mapTmdbItem(r, 'tv'))
              .filter((x): x is CatalogItem => Boolean(x));
            if (fromTmdb.length > 0) sources.push('TMDB');
          } catch {
            // Fall back cleanly to TVmaze
          }
        }

        if (config.apis.tvmaze.enabled) {
          try {
            const origin = getTvmazeOrigin(config);
            const rawShows = await getTvmazeCatalogIndex(origin);
            const filtered = rawShows.filter((s) => {
              if (!s.name) return false;
              const typeLower = (s.type ?? '').toLowerCase();
              if (TVMAZE_NOISE_TYPES.has(typeLower)) return false;
              return true;
            });

            const sorted = [...filtered].sort((a, b) => {
              if (category === 'top_rated') {
                const aScore = (a.rating?.average ?? 0) * ((a.weight ?? 0) >= 60 ? 1 : 0.7);
                const bScore = (b.rating?.average ?? 0) * ((b.weight ?? 0) >= 60 ? 1 : 0.7);
                return bScore - aScore;
              }
              if (category === 'trending') {
                const aRunning = a.status === 'Running' ? 28 : 0;
                const bRunning = b.status === 'Running' ? 28 : 0;
                const aRecent = a.premiered && a.premiered >= '2016-01-01' ? 14 : 0;
                const bRecent = b.premiered && b.premiered >= '2016-01-01' ? 14 : 0;
                const aScore = aRunning + aRecent + (a.weight ?? 0) * 0.75 + (a.rating?.average ?? 0) * 4;
                const bScore = bRunning + bRecent + (b.weight ?? 0) * 0.75 + (b.rating?.average ?? 0) * 4;
                return bScore - aScore;
              }
              // popular
              const aScore = (a.weight ?? 0) * 1.1 + (a.rating?.average ?? 0) * 5;
              const bScore = (b.weight ?? 0) * 1.1 + (b.rating?.average ?? 0) * 5;
              return bScore - aScore;
            });

            fromTvmaze = sorted
              .slice(0, 72)
              .map(mapTvmazeShow)
              .filter((x): x is CatalogItem => Boolean(x));
            if (fromTvmaze.length > 0 && !sources.includes('TVmaze')) {
              sources.push('TVmaze');
            }
          } catch {
            // Ignore TVmaze error if TMDB succeeded
          }
        }

        tvItems = mergeCatalogItems(fromTmdb, fromTvmaze);
      })()
    );
  }

  if (type === 'movie' || type === 'all') {
    tasks.push(
      (async () => {
        if (tmdbEnabled) {
          try {
            const endpoint =
              category === 'trending'
                ? `/trending/movie/week?language=${lang}`
                : category === 'top_rated'
                  ? `/movie/top_rated?language=${lang}`
                  : `/movie/popular?language=${lang}`;
            const req = buildTmdbRequest(endpoint, config.apis.tmdb.apiKey);
            const data = await fetchJson<TmdbListResponse>(req.url, { headers: req.headers });
            movieItems = (data.results ?? [])
              .map((r) => mapTmdbItem(r, 'movie'))
              .filter((x): x is CatalogItem => Boolean(x));
            if (movieItems.length > 0 && !sources.includes('TMDB')) {
              sources.push('TMDB');
            }
          } catch {
            // Fallback to Apple TV feed
          }
        }

        if (movieItems.length === 0) {
          movieItems = await fetchItunesTopMovies(36);
          if (movieItems.length > 0 && !sources.includes('Apple TV Catalog')) {
            sources.push('Apple TV Catalog');
          }
        }
      })()
    );
  }

  await Promise.all(tasks);

  let combined: CatalogItem[] = [];
  if (type === 'tv') {
    combined = tvItems;
  } else if (type === 'movie') {
    combined = movieItems;
  } else {
    // Interleave TV & Movies cleanly when browsing All
    const maxLen = Math.max(tvItems.length, movieItems.length);
    for (let i = 0; i < maxLen; i++) {
      if (tvItems[i]) combined.push(tvItems[i]);
      if (movieItems[i]) combined.push(movieItems[i]);
    }
  }

  const genreCounts = new Map<string, number>();
  const networkCounts = new Map<string, number>();
  for (const item of combined) {
    for (const g of item.genres ?? []) {
      const clean = g.trim();
      if (clean) genreCounts.set(clean, (genreCounts.get(clean) ?? 0) + 1);
    }
    if (item.network?.trim()) {
      const net = item.network.trim();
      networkCounts.set(net, (networkCounts.get(net) ?? 0) + 1);
    }
  }

  const availableGenres = Array.from(genreCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 18)
    .map(([g]) => g);

  const availableNetworks = Array.from(networkCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 18)
    .map(([n]) => n);

  const data: CatalogBrowseResponse = {
    items: combined.slice(0, 72),
    availableGenres,
    availableNetworks,
    sources,
    tmdbConfigured: tmdbEnabled,
  };

  browseCache.set(cacheKey, { expiresAt: Date.now() + BROWSE_CACHE_TTL_MS, data });
  return data;
}

export async function getCatalogDetails(
  config: EngineConfig,
  params: {
    title: string;
    mediaType: 'movie' | 'tv';
    tvmazeId?: number;
    tmdbId?: number;
  }
): Promise<CatalogDetailResponse> {
  const { title, mediaType, tvmazeId, tmdbId } = params;
  const tmdbEnabled = Boolean(config.apis.tmdb.enabled && config.apis.tmdb.apiKey.trim());
  const lang = encodeURIComponent(config.apis.tmdb.language || 'en-US');

  let baseItem: CatalogItem = {
    id: `${mediaType}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    title,
    mediaType,
    tvmazeId: tvmazeId ?? null,
    tmdbId: tmdbId ?? null,
    source: mediaType === 'tv' ? 'tvmaze' : 'tmdb',
  };
  let schedule: string | undefined;
  let tagline: string | undefined;
  let seasonsCount: number | undefined;
  let episodesCount: number | undefined;
  let seasons: CatalogSeason[] = [];
  let episodes: CatalogEpisode[] = [];

  if (mediaType === 'tv' && config.apis.tvmaze.enabled) {
    try {
      const origin = getTvmazeOrigin(config);
      let showData: TvmazeShowRaw | null = null;
      if (tvmazeId) {
        showData = await fetchJson<TvmazeShowRaw>(
          `${origin}/shows/${tvmazeId}?embed[]=episodes&embed[]=seasons`
        );
      } else if (title.trim()) {
        showData = await fetchJson<TvmazeShowRaw>(
          `${origin}/singlesearch/shows?q=${encodeURIComponent(title.trim())}&embed[]=episodes&embed[]=seasons`
        );
      }

      if (showData) {
        const mapped = mapTvmazeShow(showData);
        if (mapped) {
          baseItem = { ...baseItem, ...mapped };
        }
        if (showData.schedule?.days?.length || showData.schedule?.time) {
          const days = (showData.schedule.days ?? []).join(', ');
          const time = showData.schedule.time ?? '';
          schedule = [days, time].filter(Boolean).join(' at ');
        }

        const rawEpisodes = showData._embedded?.episodes ?? [];
        const epCountsBySeason = new Map<number, number>();
        episodes = rawEpisodes
          .filter((ep) => typeof ep.season === 'number' && typeof ep.number === 'number')
          .map((ep) => {
            const s = ep.season ?? 1;
            const n = ep.number ?? 1;
            epCountsBySeason.set(s, (epCountsBySeason.get(s) ?? 0) + 1);
            return {
              id: `tvmaze-ep-${ep.id}`,
              season: s,
              number: n,
              code: `S${String(s).padStart(2, '0')}E${String(n).padStart(2, '0')}`,
              name: ep.name || `Episode ${n}`,
              airdate: ep.airdate || undefined,
              airtime: ep.airtime || undefined,
              runtime: ep.runtime ?? null,
              summary: stripHtml(ep.summary) || undefined,
            };
          });

        const rawSeasons = showData._embedded?.seasons ?? [];
        if (rawSeasons.length > 0) {
          seasons = rawSeasons
            .filter((s) => typeof s.number === 'number' && s.number > 0)
            .map((s) => ({
              number: s.number!,
              episodeCount: epCountsBySeason.get(s.number!) ?? s.episodeOrder ?? 0,
              premiereDate: s.premiereDate || undefined,
              endDate: s.endDate || undefined,
            }));
        } else if (epCountsBySeason.size > 0) {
          seasons = Array.from(epCountsBySeason.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([num, count]) => ({ number: num, episodeCount: count }));
        }

        seasonsCount = seasons.length || undefined;
        episodesCount = episodes.length || undefined;
      }
    } catch {
      // Fall through to TMDB if available
    }
  }

  if (tmdbEnabled) {
    try {
      let resolvedTmdbId = tmdbId;
      if (!resolvedTmdbId && title.trim()) {
        const searchReq = buildTmdbRequest(
          `/search/${mediaType}?query=${encodeURIComponent(title.trim())}&language=${lang}`,
          config.apis.tmdb.apiKey
        );
        const searchRes = await fetchJson<TmdbListResponse>(searchReq.url, {
          headers: searchReq.headers,
        });
        resolvedTmdbId = searchRes.results?.[0]?.id;
      }

      if (resolvedTmdbId) {
        if (mediaType === 'movie') {
          const req = buildTmdbRequest(`/movie/${resolvedTmdbId}?language=${lang}`, config.apis.tmdb.apiKey);
          const detail = await fetchJson<TmdbMovieDetailRaw>(req.url, { headers: req.headers });
          tagline = detail.tagline?.trim() || undefined;
          baseItem = {
            ...baseItem,
            id: `tmdb-movie-${detail.id}`,
            title: detail.title || baseItem.title,
            tmdbId: detail.id,
            imdbId: detail.imdb_id ?? baseItem.imdbId,
            year: detail.release_date ? Number(detail.release_date.slice(0, 4)) : baseItem.year,
            releaseDate: detail.release_date || baseItem.releaseDate,
            status: detail.status || baseItem.status,
            runtime: detail.runtime ?? baseItem.runtime,
            rating:
              typeof detail.vote_average === 'number' && detail.vote_average > 0
                ? Number(detail.vote_average.toFixed(1))
                : baseItem.rating,
            genres: detail.genres?.map((g) => g.name) ?? baseItem.genres,
            network: detail.production_companies?.[0]?.name || baseItem.network,
            overview: detail.overview?.trim() || baseItem.overview,
            posterUrl: detail.poster_path
              ? `https://image.tmdb.org/t/p/w500${detail.poster_path}`
              : baseItem.posterUrl,
            backdropUrl: detail.backdrop_path
              ? `https://image.tmdb.org/t/p/w1280${detail.backdrop_path}`
              : baseItem.backdropUrl,
            source: 'tmdb',
          };
        } else {
          const req = buildTmdbRequest(
            `/tv/${resolvedTmdbId}?language=${lang}&append_to_response=external_ids`,
            config.apis.tmdb.apiKey
          );
          const detail = await fetchJson<TmdbTvDetailRaw>(req.url, { headers: req.headers });
          tagline = detail.tagline?.trim() || undefined;
          baseItem = {
            ...baseItem,
            tmdbId: detail.id,
            imdbId: baseItem.imdbId || detail.external_ids?.imdb_id || null,
            year: baseItem.year ?? (detail.first_air_date ? Number(detail.first_air_date.slice(0, 4)) : undefined),
            releaseDate: baseItem.releaseDate || detail.first_air_date,
            status: baseItem.status || detail.status,
            runtime: baseItem.runtime ?? detail.episode_run_time?.[0] ?? null,
            rating:
              baseItem.rating ??
              (typeof detail.vote_average === 'number' && detail.vote_average > 0
                ? Number(detail.vote_average.toFixed(1))
                : null),
            genres: baseItem.genres?.length ? baseItem.genres : detail.genres?.map((g) => g.name),
            network: baseItem.network || detail.networks?.[0]?.name,
            overview: baseItem.overview || detail.overview?.trim() || undefined,
            posterUrl:
              baseItem.posterUrl ||
              (detail.poster_path ? `https://image.tmdb.org/t/p/w500${detail.poster_path}` : null),
            backdropUrl:
              detail.backdrop_path
                ? `https://image.tmdb.org/t/p/w1280${detail.backdrop_path}`
                : baseItem.backdropUrl,
          };
          if (!seasonsCount && detail.number_of_seasons) {
            seasonsCount = detail.number_of_seasons;
          }
          if (!episodesCount && detail.number_of_episodes) {
            episodesCount = detail.number_of_episodes;
          }
          if (seasons.length === 0 && Array.isArray(detail.seasons)) {
            seasons = detail.seasons
              .filter((s) => s.season_number > 0)
              .map((s) => ({
                number: s.season_number,
                episodeCount: s.episode_count ?? 0,
                premiereDate: s.air_date || undefined,
              }));
          }
        }
      }
    } catch {
      // Non-fatal; return TVmaze or partial info
    }
  } else if (mediaType === 'movie' && !baseItem.overview && title.trim()) {
    const itunesMatches = await searchItunesMovies(title.trim(), 3);
    if (itunesMatches[0]) {
      baseItem = {
        ...itunesMatches[0],
        ...baseItem,
        overview: baseItem.overview || itunesMatches[0].overview,
        posterUrl: baseItem.posterUrl || itunesMatches[0].posterUrl,
        backdropUrl: baseItem.backdropUrl || itunesMatches[0].backdropUrl,
        genres: baseItem.genres?.length ? baseItem.genres : itunesMatches[0].genres,
        runtime: baseItem.runtime ?? itunesMatches[0].runtime,
        network: baseItem.network || itunesMatches[0].network,
      };
    }
  }

  return {
    item: baseItem,
    schedule,
    tagline,
    seasonsCount,
    episodesCount,
    seasons,
    episodes,
  };
}
