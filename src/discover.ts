import { listLibrary, listQueue } from './db.ts';
import type {
  DiscoverFeedResponse,
  DiscoverItem,
  EngineConfig,
  ExternalApisConfig,
  LibraryItem,
  QueueItem,
  QueueStatus,
} from './types.ts';
import { validateEndpointUrl } from './urlGuard.ts';

interface CacheEntry {
  key: string;
  expiresAt: number;
  data: DiscoverFeedResponse;
}

let discoverCache: CacheEntry | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;

function stripHtmlTags(input?: string | null): string {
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

function formatIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function formatEpisodeCode(season?: number | null, number?: number | null): string | undefined {
  if (!Number.isFinite(season) || !Number.isFinite(number)) return undefined;
  return `S${String(season).padStart(2, '0')}E${String(number).padStart(2, '0')}`;
}

function isSafeYoutubeId(key?: string | null): key is string {
  return typeof key === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(key);
}

function isSafeMediaUrl(raw?: string | null): string | null {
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

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<T> {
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

interface TvmazeEpisodeRaw {
  id: number;
  name?: string;
  season?: number | null;
  number?: number | null;
  airdate?: string;
  airtime?: string;
  airstamp?: string;
  summary?: string | null;
  show?: {
    id: number;
    name?: string;
    type?: string;
    language?: string | null;
    premiered?: string | null;
    genres?: string[];
    rating?: { average?: number | null };
    network?: { name?: string } | null;
    webChannel?: { name?: string } | null;
    externals?: { imdb?: string | null };
    image?: { medium?: string; original?: string } | null;
    summary?: string | null;
  };
  _embedded?: {
    show?: {
      id: number;
      name?: string;
      type?: string;
      language?: string | null;
      premiered?: string | null;
      genres?: string[];
      rating?: { average?: number | null };
      network?: { name?: string } | null;
      webChannel?: { name?: string } | null;
      externals?: { imdb?: string | null };
      image?: { medium?: string; original?: string } | null;
      summary?: string | null;
    };
  };
}

const NOISE_SHOW_TYPES = new Set([
  'talk show',
  'news',
  'game show',
  'sports',
  'panel show',
  'variety',
]);

const NOISE_GENRES = new Set([
  'sports',
  'news',
  'talk',
  'talk show',
  'game-show',
  'game show',
  'soap',
  'daytime',
]);

const NOISE_TITLE_PATTERN =
  /\b(general hospital|days of our lives|young and the restless|bold and the beautiful|beyond the gates|coronation street|eastenders|emmerdale|hollyoaks|home and away|neighbours|shortland street|the view|the talk|kelly clarkson|drew barrymore|jennifer hudson|tamron hall|live with kelly|kelly and mark|today show|good morning america|cbs mornings|gma3|access hollywood|entertainment tonight|inside edition|people'?s court|judge judy|judge mathis|divorce court|hot bench|price is right|let'?s make a deal|wheel of fortune|jeopardy|family feud|deal or no deal|25 words or less|press your luck|nightly news|world news tonight|evening news|newshour|meet the press|face the nation|sportscenter|first take|undisputed|pat mcafee|pardon the interruption|around the horn|good morning football|nfl live|nba today|nhl tonight|mlb tonight|tonight show|late show with|jimmy kimmel|late night with|daily show|watch what happens live|gutfeld|bowl game|\bbowl\b|college football|college basketball|ncaa|nfl|nba|nhl|mlb|mls|ufc|wwe|aew|nascar|formula 1|premier league|champions league|la liga|bundesliga|serie a|pga tour|lpga|sunday night football|monday night football|thursday night football|football night|hockey night|friday night smackdown|monday night raw|aew dynamite|aew collision|wrestling|boxing|vs\.)\b/i;

function detectDaytimeNoise(
  item: Pick<DiscoverItem, 'mediaType' | 'title' | 'subtitle' | 'airTime' | 'genres' | 'network'>,
  showType?: string
): boolean {
  if (item.mediaType !== 'tv') return false;

  const typeNorm = (showType ?? '').trim().toLowerCase();
  if (typeNorm && NOISE_SHOW_TYPES.has(typeNorm)) {
    return true;
  }

  if (Array.isArray(item.genres)) {
    for (const g of item.genres) {
      if (NOISE_GENRES.has(g.trim().toLowerCase())) {
        return true;
      }
    }
  }

  const combinedText = `${item.title} ${item.subtitle ?? ''}`;
  if (NOISE_TITLE_PATTERN.test(combinedText)) {
    return true;
  }

  // Daytime broadcast heuristic (06:00–17:59) for non-scripted / non-animation network TV
  if (item.airTime && /^\d{2}:\d{2}/.test(item.airTime)) {
    const hour = Number(item.airTime.slice(0, 2));
    if (
      Number.isFinite(hour) &&
      hour >= 6 &&
      hour < 18 &&
      typeNorm !== 'scripted' &&
      typeNorm !== 'animation'
    ) {
      return true;
    }
  }

  return false;
}

function mapTvmazeEpisode(raw: TvmazeEpisodeRaw, fallbackDate: string): DiscoverItem | null {
  const show = raw.show ?? raw._embedded?.show;
  if (!show?.name) return null;

  const releaseDate = raw.airdate || fallbackDate;
  const epCode = formatEpisodeCode(raw.season, raw.number);
  const subtitle = epCode && raw.name ? `${epCode} · ${raw.name}` : raw.name || epCode;
  const network = show.network?.name || show.webChannel?.name || 'Broadcast';
  const year = show.premiered ? Number(show.premiered.slice(0, 4)) : undefined;
  const genres = Array.isArray(show.genres) ? show.genres.slice(0, 3) : undefined;
  const showType = show.type || undefined;

  const base: DiscoverItem = {
    id: `tvmaze-${raw.id}-${show.id}`,
    title: show.name,
    mediaType: 'tv',
    subtitle,
    episodeCode: epCode,
    releaseDate,
    airTime: raw.airtime || undefined,
    airStamp: raw.airstamp || undefined,
    showType,
    network,
    posterUrl: isSafeMediaUrl(show.image?.medium || show.image?.original),
    backdropUrl: isSafeMediaUrl(show.image?.original || show.image?.medium),
    overview: stripHtmlTags(raw.summary || show.summary) || undefined,
    rating: typeof show.rating?.average === 'number' ? show.rating.average : null,
    year: Number.isFinite(year) ? year : undefined,
    genres,
    imdbId: show.externals?.imdb ?? null,
    source: 'tvmaze',
  };

  return {
    ...base,
    isDaytimeNoise: detectDaytimeNoise(base, showType),
  };
}

function isPreferredWebEpisode(raw: TvmazeEpisodeRaw, country: string): boolean {
  const show = raw.show ?? raw._embedded?.show;
  if (!show) return false;
  if (['US', 'GB', 'CA', 'AU', 'NZ'].includes(country.toUpperCase())) {
    if (show.language && show.language.toLowerCase() !== 'english') {
      return false;
    }
  }
  return true;
}

function scoreTvShow(item: DiscoverItem, raw?: TvmazeEpisodeRaw): number {
  let score = 0;
  if (item.isDaytimeNoise) score -= 75;
  if (item.posterUrl) score += 25;
  if (item.rating) score += item.rating * 5;
  const showType = (raw?.show?.type ?? raw?._embedded?.show?.type ?? item.showType ?? '').toLowerCase();
  if (showType === 'scripted' || showType === 'animation') score += 35;
  if (showType === 'news' || showType === 'talk show' || showType === 'game show' || showType === 'sports') {
    score -= 40;
  }
  if (item.episodeCode?.endsWith('E01')) score += 15;
  return score;
}

async function fetchTvmazeFeeds(cfg: ExternalApisConfig['tvmaze'], todayDate: string) {
  const baseUrl = validateEndpointUrl(cfg.baseUrl || 'https://api.tvmaze.com', {
    allowLocalNetwork: true,
  });
  const origin = baseUrl.toString().replace(/\/+$/, '');
  const country = cfg.country || 'US';

  const baseDate = new Date(`${todayDate}T12:00:00Z`);
  const next7Dates = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(baseDate.getTime() + i * 86_400_000);
    return formatIsoDate(d);
  });

  const [rawWebToday, rawWebTomorrow, ...broadcastDays] = await Promise.all([
    fetchJsonWithTimeout<TvmazeEpisodeRaw[]>(`${origin}/schedule/web?date=${next7Dates[0]}`).catch(
      () => [] as TvmazeEpisodeRaw[]
    ),
    fetchJsonWithTimeout<TvmazeEpisodeRaw[]>(`${origin}/schedule/web?date=${next7Dates[1]}`).catch(
      () => [] as TvmazeEpisodeRaw[]
    ),
    ...next7Dates.map((date) =>
      fetchJsonWithTimeout<TvmazeEpisodeRaw[]>(
        `${origin}/schedule?country=${encodeURIComponent(country)}&date=${date}`
      ).catch(() => [] as TvmazeEpisodeRaw[])
    ),
  ]);

  const webToday = rawWebToday.filter((ep) => isPreferredWebEpisode(ep, country));
  const webTomorrow = rawWebTomorrow.filter((ep) => isPreferredWebEpisode(ep, country));

  const seenAiring = new Set<string>();
  const airingScored: Array<{ item: DiscoverItem; score: number }> = [];

  for (const ep of [...(broadcastDays[0] ?? []), ...webToday]) {
    const mapped = mapTvmazeEpisode(ep, next7Dates[0]);
    if (!mapped) continue;
    const dedupeKey = `${mapped.title.toLowerCase()}:${mapped.episodeCode ?? mapped.subtitle ?? ''}`;
    if (seenAiring.has(dedupeKey)) continue;
    seenAiring.add(dedupeKey);
    airingScored.push({ item: mapped, score: scoreTvShow(mapped, ep) });
  }

  airingScored.sort((a, b) => b.score - a.score);
  const airingToday = airingScored.slice(0, 40).map((x) => x.item);

  const upcomingShows: DiscoverItem[] = [];
  const comingSoonShows: DiscoverItem[] = [];
  const seenUpcoming = new Set<string>();
  const seenComingSoon = new Set<string>();

  broadcastDays.forEach((dayEpisodes, dayIndex) => {
    const dayDate = next7Dates[dayIndex];
    const combined =
      dayIndex === 0
        ? [...dayEpisodes, ...webToday]
        : dayIndex === 1
          ? [...dayEpisodes, ...webTomorrow]
          : dayEpisodes;

    const scored = combined
      .map((ep) => {
        const mapped = mapTvmazeEpisode(ep, dayDate);
        return mapped ? { item: mapped, score: scoreTvShow(mapped, ep) } : null;
      })
      .filter((x): x is { item: DiscoverItem; score: number } => Boolean(x))
      .sort((a, b) => b.score - a.score);

    for (const entry of scored.slice(0, 26)) {
      const key = `${dayDate}:${entry.item.title.toLowerCase()}:${entry.item.episodeCode ?? ''}`;
      if (!seenUpcoming.has(key)) {
        seenUpcoming.add(key);
        upcomingShows.push(entry.item);
      }

      if (
        dayIndex >= 1 &&
        !entry.item.isDaytimeNoise &&
        entry.item.posterUrl &&
        !seenComingSoon.has(entry.item.title.toLowerCase())
      ) {
        seenComingSoon.add(entry.item.title.toLowerCase());
        comingSoonShows.push(entry.item);
      }
    }
  });

  return {
    airingToday,
    upcomingShows,
    comingSoonShows: comingSoonShows.slice(0, 20),
  };
}

function buildTmdbRequest(
  pathWithQuery: string,
  apiKey: string
): { url: string; headers: Record<string, string> } {
  const isBearer = apiKey.length > 60 || apiKey.startsWith('eyJ');
  const url = new URL(`https://api.themoviedb.org/3${pathWithQuery}`);
  const headers: Record<string, string> = {};
  if (isBearer) {
    headers.Authorization = `Bearer ${apiKey}`;
  } else {
    url.searchParams.set('api_key', apiKey);
  }
  return { url: url.toString(), headers };
}

interface TmdbListResponse {
  results?: Array<{
    id: number;
    title?: string;
    name?: string;
    overview?: string;
    poster_path?: string | null;
    backdrop_path?: string | null;
    release_date?: string;
    first_air_date?: string;
    vote_average?: number;
  }>;
}

interface TmdbVideosResponse {
  results?: Array<{
    key?: string;
    site?: string;
    type?: string;
    official?: boolean;
    name?: string;
  }>;
}

async function fetchTmdbFeeds(cfg: ExternalApisConfig['tmdb'], todayDate: string) {
  const region = encodeURIComponent(cfg.region || 'US');
  const lang = encodeURIComponent(cfg.language || 'en-US');

  const upcomingReq = buildTmdbRequest(
    `/movie/upcoming?language=${lang}&region=${region}&page=1`,
    cfg.apiKey
  );
  const onAirReq = buildTmdbRequest(`/tv/on_the_air?language=${lang}&page=1`, cfg.apiKey);

  const [moviesData, tvData] = await Promise.all([
    fetchJsonWithTimeout<TmdbListResponse>(upcomingReq.url, { headers: upcomingReq.headers }),
    fetchJsonWithTimeout<TmdbListResponse>(onAirReq.url, { headers: onAirReq.headers }),
  ]);

  const rawMovies = (moviesData.results ?? []).slice(0, 18);
  const comingSoonMovies: DiscoverItem[] = rawMovies.map((m) => {
    const relDate = m.release_date || todayDate;
    return {
      id: `tmdb-movie-${m.id}`,
      title: m.title || 'Untitled Movie',
      mediaType: 'movie',
      subtitle: relDate > todayDate ? `In Theaters ${relDate}` : `Released ${relDate}`,
      releaseDate: relDate,
      posterUrl: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : null,
      backdropUrl: m.backdrop_path ? `https://image.tmdb.org/t/p/w780${m.backdrop_path}` : null,
      overview: m.overview || undefined,
      rating: typeof m.vote_average === 'number' && m.vote_average > 0 ? Number(m.vote_average.toFixed(1)) : null,
      year: relDate ? Number(relDate.slice(0, 4)) : undefined,
      tmdbId: m.id,
      source: 'tmdb',
    };
  });

  // Fetch official YouTube trailers for top 8 upcoming TMDB movies in parallel
  const trailerItems = await Promise.all(
    comingSoonMovies.slice(0, 8).map(async (movie) => {
      if (!movie.tmdbId) return movie;
      try {
        const vidReq = buildTmdbRequest(`/movie/${movie.tmdbId}/videos?language=${lang}`, cfg.apiKey);
        const vids = await fetchJsonWithTimeout<TmdbVideosResponse>(vidReq.url, {
          headers: vidReq.headers,
        });
        const yt =
          vids.results?.find(
            (v) => v.site === 'YouTube' && v.type === 'Trailer' && v.official && isSafeYoutubeId(v.key)
          ) ??
          vids.results?.find(
            (v) =>
              v.site === 'YouTube' &&
              (v.type === 'Trailer' || v.type === 'Teaser') &&
              isSafeYoutubeId(v.key)
          );
        if (yt && isSafeYoutubeId(yt.key)) {
          return {
            ...movie,
            trailerType: 'youtube' as const,
            trailerYoutubeKey: yt.key,
            trailerUrl: `https://www.youtube-nocookie.com/embed/${yt.key}?autoplay=1&rel=0`,
          };
        }
      } catch {
        // Ignore per-item video lookup error
      }
      return movie;
    })
  );

  const mergedMovies = [...trailerItems, ...comingSoonMovies.slice(8)];

  const comingSoonShows: DiscoverItem[] = (tvData.results ?? []).slice(0, 14).map((s) => {
    const relDate = s.first_air_date || todayDate;
    return {
      id: `tmdb-tv-${s.id}`,
      title: s.name || 'Untitled Series',
      mediaType: 'tv',
      subtitle: 'On The Air · TMDB',
      releaseDate: relDate,
      posterUrl: s.poster_path ? `https://image.tmdb.org/t/p/w500${s.poster_path}` : null,
      backdropUrl: s.backdrop_path ? `https://image.tmdb.org/t/p/w780${s.backdrop_path}` : null,
      overview: s.overview || undefined,
      rating: typeof s.vote_average === 'number' && s.vote_average > 0 ? Number(s.vote_average.toFixed(1)) : null,
      year: relDate ? Number(relDate.slice(0, 4)) : undefined,
      tmdbId: s.id,
      source: 'tmdb',
    };
  });

  return {
    comingSoonMovies: mergedMovies,
    comingSoonShows,
  };
}

interface WatchmodeReleasesResponse {
  releases?: Array<{
    id: number;
    title: string;
    type: string;
    tmdb_id?: number;
    imdb_id?: string;
    source_release_date?: string;
    source_name?: string;
    poster_url?: string;
  }>;
}

async function fetchWatchmodeFeeds(cfg: ExternalApisConfig['watchmode'], todayDate: string) {
  const url = new URL('https://api.watchmode.com/v1/releases/');
  url.searchParams.set('apiKey', cfg.apiKey);
  if (cfg.regions) url.searchParams.set('regions', cfg.regions);

  const data = await fetchJsonWithTimeout<WatchmodeReleasesResponse>(url.toString());
  const movies: DiscoverItem[] = [];
  const shows: DiscoverItem[] = [];

  for (const rel of (data.releases ?? []).slice(0, 30)) {
    const isTv = rel.type?.toLowerCase().includes('tv') || rel.type?.toLowerCase().includes('series');
    const item: DiscoverItem = {
      id: `watchmode-${rel.id}`,
      title: rel.title,
      mediaType: isTv ? 'tv' : 'movie',
      subtitle: rel.source_name ? `${rel.source_name} Release` : 'Streaming Release',
      releaseDate: rel.source_release_date || todayDate,
      network: rel.source_name || 'Watchmode',
      posterUrl: isSafeMediaUrl(rel.poster_url),
      imdbId: rel.imdb_id ?? null,
      tmdbId: rel.tmdb_id ?? null,
      year: rel.source_release_date ? Number(rel.source_release_date.slice(0, 4)) : undefined,
      source: 'watchmode',
    };
    if (isTv) shows.push(item);
    else movies.push(item);
  }

  return { movies, shows };
}

interface TraktAnticipatedMovie {
  list_count?: number;
  movie?: {
    title?: string;
    year?: number;
    ids?: { trakt?: number; imdb?: string; tmdb?: number };
  };
}

interface TraktAnticipatedShow {
  list_count?: number;
  show?: {
    title?: string;
    year?: number;
    ids?: { trakt?: number; imdb?: string; tmdb?: number };
  };
}

async function fetchTraktFeeds(cfg: ExternalApisConfig['trakt'], todayDate: string) {
  const headers = {
    'trakt-api-version': '2',
    'trakt-api-key': cfg.clientId,
  };
  const [moviesRaw, showsRaw] = await Promise.all([
    fetchJsonWithTimeout<TraktAnticipatedMovie[]>(
      'https://api.trakt.tv/movies/anticipated?limit=12',
      { headers }
    ),
    fetchJsonWithTimeout<TraktAnticipatedShow[]>(
      'https://api.trakt.tv/shows/anticipated?limit=12',
      { headers }
    ),
  ]);

  const movies: DiscoverItem[] = (moviesRaw ?? [])
    .filter((m) => m.movie?.title)
    .map((m, idx) => ({
      id: `trakt-movie-${m.movie?.ids?.trakt ?? idx}`,
      title: m.movie!.title!,
      mediaType: 'movie' as const,
      subtitle: m.list_count ? `${m.list_count.toLocaleString()} Trakt watchlists` : 'Anticipated on Trakt',
      releaseDate: todayDate,
      year: m.movie?.year,
      imdbId: m.movie?.ids?.imdb ?? null,
      tmdbId: m.movie?.ids?.tmdb ?? null,
      source: 'trakt' as const,
    }));

  const shows: DiscoverItem[] = (showsRaw ?? [])
    .filter((s) => s.show?.title)
    .map((s, idx) => ({
      id: `trakt-show-${s.show?.ids?.trakt ?? idx}`,
      title: s.show!.title!,
      mediaType: 'tv' as const,
      subtitle: s.list_count ? `${s.list_count.toLocaleString()} Trakt watchlists` : 'Anticipated Series',
      releaseDate: todayDate,
      year: s.show?.year,
      imdbId: s.show?.ids?.imdb ?? null,
      tmdbId: s.show?.ids?.tmdb ?? null,
      source: 'trakt' as const,
    }));

  return { movies, shows };
}

interface ItunesRssResponse {
  feed?: {
    entry?: Array<{
      id?: { attributes?: { 'im:id'?: string } };
      'im:name'?: { label?: string };
      'im:releaseDate'?: { label?: string; attributes?: { label?: string } };
      'im:image'?: Array<{ label?: string }>;
      category?: { attributes?: { label?: string } };
      summary?: { label?: string };
      link?:
        | { attributes?: { href?: string; type?: string } }
        | Array<{ attributes?: { href?: string; type?: string } }>;
    }>;
  };
}

async function fetchItunesMoviesAndTrailers(todayDate: string): Promise<DiscoverItem[]> {
  const data = await fetchJsonWithTimeout<ItunesRssResponse>(
    'https://itunes.apple.com/us/rss/topmovies/limit=25/json'
  );
  const entries = data.feed?.entry ?? [];
  const currentYear = Number(todayDate.slice(0, 4));

  const mapped: DiscoverItem[] = entries
    .map((entry, idx) => {
      const title = entry['im:name']?.label?.trim();
      if (!title) return null;
      const rawDate = entry['im:releaseDate']?.label?.slice(0, 10) || todayDate;
      const year = Number(rawDate.slice(0, 4));
      const rawPoster = entry['im:image']?.[2]?.label || entry['im:image']?.[0]?.label || '';
      const upscaledPoster = rawPoster
        ? rawPoster.replace(/\d+x\d+bb\.\w+$/, '400x600bb.jpg')
        : null;
      const links = Array.isArray(entry.link) ? entry.link : entry.link ? [entry.link] : [];
      const videoLink = links.find((l) => l?.attributes?.type?.includes('video'))?.attributes?.href;
      const safeTrailer = isSafeMediaUrl(videoLink);
      const genre = entry.category?.attributes?.label;

      const item: DiscoverItem = {
        id: `itunes-movie-${entry.id?.attributes?.['im:id'] ?? idx}`,
        title,
        mediaType: 'movie',
        subtitle:
          rawDate > todayDate
            ? `Coming ${entry['im:releaseDate']?.attributes?.label || rawDate}`
            : genre || 'Featured Movie & Trailer',
        releaseDate: rawDate,
        network: genre || 'Apple Cinema',
        posterUrl: isSafeMediaUrl(upscaledPoster),
        overview: entry.summary?.label?.trim() || undefined,
        year: Number.isFinite(year) ? year : undefined,
        genres: genre ? [genre] : undefined,
        source: 'itunes',
        trailerUrl: safeTrailer,
        trailerType: safeTrailer ? 'video' : null,
      };
      return item;
    })
    .filter((x): x is DiscoverItem => Boolean(x));

  // Prioritize upcoming and recent theatrical/2025-2026 releases first
  mapped.sort((a, b) => {
    const aRecent = (a.year ?? 0) >= currentYear - 1 ? 1 : 0;
    const bRecent = (b.year ?? 0) >= currentYear - 1 ? 1 : 0;
    if (aRecent !== bRecent) return bRecent - aRecent;
    return (b.releaseDate || '').localeCompare(a.releaseDate || '');
  });

  return mapped;
}

async function fetchCustomMoviegasmFeed(
  cfg: ExternalApisConfig['moviegasm'],
  todayDate: string
): Promise<{ movies: DiscoverItem[]; shows: DiscoverItem[]; trailers: DiscoverItem[] }> {
  const url = validateEndpointUrl(cfg.baseUrl, { allowLocalNetwork: true });
  const headers: Record<string, string> = {};
  if (cfg.apiKey) {
    headers.Authorization = `Bearer ${cfg.apiKey}`;
    headers['X-API-Key'] = cfg.apiKey;
  }

  const raw = await fetchJsonWithTimeout<unknown>(url.toString(), { headers });
  const movies: DiscoverItem[] = [];
  const shows: DiscoverItem[] = [];
  const trailers: DiscoverItem[] = [];

  const normalizeRaw = (entry: Record<string, unknown>, fallbackType: 'movie' | 'tv', idx: number): DiscoverItem | null => {
    const title = typeof entry.title === 'string' ? entry.title : typeof entry.name === 'string' ? entry.name : '';
    if (!title.trim()) return null;
    const rawType = typeof entry.mediaType === 'string' ? entry.mediaType : typeof entry.type === 'string' ? entry.type : fallbackType;
    const mediaType: 'movie' | 'tv' = rawType.toLowerCase().includes('tv') || rawType.toLowerCase().includes('show') ? 'tv' : 'movie';
    const releaseDate =
      (typeof entry.releaseDate === 'string' && entry.releaseDate.slice(0, 10)) ||
      (typeof entry.release_date === 'string' && entry.release_date.slice(0, 10)) ||
      todayDate;
    const ytKey =
      typeof entry.trailerYoutubeKey === 'string' && isSafeYoutubeId(entry.trailerYoutubeKey)
        ? entry.trailerYoutubeKey
        : typeof entry.youtube_key === 'string' && isSafeYoutubeId(entry.youtube_key)
          ? entry.youtube_key
          : null;
    const rawTrailer = typeof entry.trailerUrl === 'string' ? entry.trailerUrl : typeof entry.trailer === 'string' ? entry.trailer : null;
    const safeTrailer = ytKey
      ? `https://www.youtube-nocookie.com/embed/${ytKey}?autoplay=1&rel=0`
      : isSafeMediaUrl(rawTrailer);

    return {
      id: `moviegasm-${idx}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title: title.trim(),
      mediaType,
      subtitle: typeof entry.subtitle === 'string' ? entry.subtitle : cfg.name,
      releaseDate,
      posterUrl: isSafeMediaUrl(
        (typeof entry.posterUrl === 'string' && entry.posterUrl) ||
          (typeof entry.poster === 'string' && entry.poster) ||
          null
      ),
      overview: typeof entry.overview === 'string' ? entry.overview : undefined,
      year: releaseDate ? Number(releaseDate.slice(0, 4)) : undefined,
      source: 'moviegasm',
      trailerUrl: safeTrailer,
      trailerType: ytKey ? 'youtube' : safeTrailer ? 'video' : null,
      trailerYoutubeKey: ytKey,
    };
  };

  if (Array.isArray(raw)) {
    raw.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') return;
      const mapped = normalizeRaw(entry as Record<string, unknown>, 'movie', idx);
      if (!mapped) return;
      if (mapped.mediaType === 'tv') shows.push(mapped);
      else movies.push(mapped);
      if (mapped.trailerUrl) trailers.push(mapped);
    });
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const movieList = Array.isArray(obj.movies) ? obj.movies : Array.isArray(obj.results) ? obj.results : [];
    const showList = Array.isArray(obj.shows) ? obj.shows : [];
    const trailerList = Array.isArray(obj.trailers) ? obj.trailers : [];

    movieList.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') return;
      const mapped = normalizeRaw(entry as Record<string, unknown>, 'movie', idx);
      if (mapped) movies.push(mapped);
    });
    showList.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') return;
      const mapped = normalizeRaw(entry as Record<string, unknown>, 'tv', idx);
      if (mapped) shows.push(mapped);
    });
    trailerList.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') return;
      const mapped = normalizeRaw(entry as Record<string, unknown>, 'movie', idx);
      if (mapped && mapped.trailerUrl) trailers.push(mapped);
    });
  }

  return { movies, shows, trailers };
}

export function clearDiscoverCache(): void {
  discoverCache = null;
}

function normalizeMatchTitle(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const ACTIVE_QUEUE_STATUSES = new Set<QueueStatus>([
  'queued',
  'downloading',
  'moving',
  'copying',
  'seeding',
  'retrying',
]);

function enrichWithVaultState(
  items: DiscoverItem[],
  library: LibraryItem[],
  queue: QueueItem[]
): DiscoverItem[] {
  const libraryByTitle = new Map<string, LibraryItem>();
  for (const lib of library) {
    libraryByTitle.set(normalizeMatchTitle(lib.title), lib);
  }

  const normalizedQueue = queue.map((q) => ({
    raw: q,
    normTitle: normalizeMatchTitle(q.title),
  }));

  return items.map((item) => {
    const normTitle = normalizeMatchTitle(item.title);
    const libMatch = libraryByTitle.get(normTitle);

    let matchedQueueStatus: QueueStatus | null = null;
    let completedOnVault = false;

    if (normTitle.length >= 2) {
      const escaped = normTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const titleRe = new RegExp(`(^|\\s)${escaped}(\\s|$)`, 'i');

      for (const q of normalizedQueue) {
        if (!titleRe.test(q.normTitle)) continue;
        if (ACTIVE_QUEUE_STATUSES.has(q.raw.status)) {
          matchedQueueStatus = q.raw.status;
          break;
        }
        if (q.raw.status === 'completed' && q.raw.vault_path) {
          completedOnVault = true;
        }
      }
    }

    const onVault = Boolean(
      completedOnVault ||
        (libMatch &&
          (libMatch.status === 'available' ||
            Boolean(libMatch.vault_path) ||
            (libMatch.media_type === 'movie' && libMatch.episodes_have > 0)))
    );

    return {
      ...item,
      isDaytimeNoise: item.isDaytimeNoise ?? detectDaytimeNoise(item, item.showType),
      inLibrary: Boolean(libMatch),
      libraryStatus: libMatch?.status ?? null,
      onVault,
      queueStatus: matchedQueueStatus,
    };
  });
}

export async function getDiscoverFeed(
  config: EngineConfig,
  options: { forceRefresh?: boolean } = {}
): Promise<DiscoverFeedResponse> {
  const todayDate = formatIsoDate(new Date());
  const cacheKey = JSON.stringify({
    todayDate,
    apis: {
      tvmaze: [config.apis.tvmaze.enabled, config.apis.tvmaze.baseUrl, config.apis.tvmaze.country],
      tmdb: [config.apis.tmdb.enabled, Boolean(config.apis.tmdb.apiKey), config.apis.tmdb.region],
      watchmode: [config.apis.watchmode.enabled, Boolean(config.apis.watchmode.apiKey), config.apis.watchmode.regions],
      trakt: [config.apis.trakt.enabled, Boolean(config.apis.trakt.clientId)],
      moviegasm: [config.apis.moviegasm.enabled, config.apis.moviegasm.baseUrl],
    },
  });

  const libraryRows = listLibrary({});
  const queueRows = listQueue({});
  const tagVault = (items: DiscoverItem[]) => enrichWithVaultState(items, libraryRows, queueRows);

  if (
    !options.forceRefresh &&
    discoverCache &&
    discoverCache.key === cacheKey &&
    discoverCache.expiresAt > Date.now()
  ) {
    return {
      ...discoverCache.data,
      airingToday: tagVault(discoverCache.data.airingToday),
      upcomingShows: tagVault(discoverCache.data.upcomingShows),
      comingSoonShows: tagVault(discoverCache.data.comingSoonShows),
      comingSoonMovies: tagVault(discoverCache.data.comingSoonMovies),
      trailers: tagVault(discoverCache.data.trailers),
    };
  }

  const sources: DiscoverFeedResponse['sources'] = [];
  let airingToday: DiscoverItem[] = [];
  let upcomingShows: DiscoverItem[] = [];
  let comingSoonShows: DiscoverItem[] = [];
  let comingSoonMovies: DiscoverItem[] = [];
  let trailers: DiscoverItem[] = [];

  const tasks: Array<Promise<void>> = [];

  // 1. TVmaze (live public schedule)
  if (config.apis.tvmaze.enabled) {
    tasks.push(
      fetchTvmazeFeeds(config.apis.tvmaze, todayDate)
        .then((res) => {
          airingToday = [...airingToday, ...res.airingToday];
          upcomingShows = [...upcomingShows, ...res.upcomingShows];
          comingSoonShows = [...comingSoonShows, ...res.comingSoonShows];
          sources.push({
            id: 'tvmaze',
            name: 'TVmaze',
            status: 'live',
            message: `${res.airingToday.length} airing · ${res.upcomingShows.length} scheduled`,
          });
        })
        .catch((err) => {
          sources.push({
            id: 'tvmaze',
            name: 'TVmaze',
            status: 'error',
            message: err instanceof Error ? err.message : 'TVmaze unavailable',
          });
        })
    );
  } else {
    sources.push({ id: 'tvmaze', name: 'TVmaze', status: 'disabled', message: 'Disabled in APIs' });
  }

  // 2. TMDB (Coming soon movies, trailers, on-the-air TV)
  if (config.apis.tmdb.enabled && config.apis.tmdb.apiKey) {
    tasks.push(
      fetchTmdbFeeds(config.apis.tmdb, todayDate)
        .then((res) => {
          comingSoonMovies = [...res.comingSoonMovies, ...comingSoonMovies];
          comingSoonShows = [...res.comingSoonShows, ...comingSoonShows];
          trailers = [...res.comingSoonMovies.filter((m) => m.trailerUrl), ...trailers];
          sources.push({
            id: 'tmdb',
            name: 'TMDB',
            status: 'live',
            message: `${res.comingSoonMovies.length} movies · ${res.comingSoonShows.length} shows`,
          });
        })
        .catch((err) => {
          sources.push({
            id: 'tmdb',
            name: 'TMDB',
            status: 'error',
            message: err instanceof Error ? err.message : 'TMDB error',
          });
        })
    );
  } else {
    sources.push({
      id: 'tmdb',
      name: 'TMDB',
      status: 'disabled',
      message: config.apis.tmdb.enabled ? 'API key required' : 'Not configured',
    });
  }

  // 3. Watchmode
  if (config.apis.watchmode.enabled && config.apis.watchmode.apiKey) {
    tasks.push(
      fetchWatchmodeFeeds(config.apis.watchmode, todayDate)
        .then((res) => {
          comingSoonMovies = [...comingSoonMovies, ...res.movies];
          comingSoonShows = [...comingSoonShows, ...res.shows];
          sources.push({
            id: 'watchmode',
            name: 'Watchmode',
            status: 'live',
            message: `${res.movies.length + res.shows.length} releases`,
          });
        })
        .catch((err) => {
          sources.push({
            id: 'watchmode',
            name: 'Watchmode',
            status: 'error',
            message: err instanceof Error ? err.message : 'Watchmode error',
          });
        })
    );
  }

  // 4. Trakt
  if (config.apis.trakt.enabled && config.apis.trakt.clientId) {
    tasks.push(
      fetchTraktFeeds(config.apis.trakt, todayDate)
        .then((res) => {
          comingSoonMovies = [...comingSoonMovies, ...res.movies];
          comingSoonShows = [...comingSoonShows, ...res.shows];
          sources.push({
            id: 'trakt',
            name: 'Trakt',
            status: 'live',
            message: `${res.movies.length + res.shows.length} anticipated`,
          });
        })
        .catch((err) => {
          sources.push({
            id: 'trakt',
            name: 'Trakt',
            status: 'error',
            message: err instanceof Error ? err.message : 'Trakt error',
          });
        })
    );
  }

  // 5. Custom Phoenikz / MovieGasm JSON feed
  if (config.apis.moviegasm.enabled && config.apis.moviegasm.baseUrl) {
    tasks.push(
      fetchCustomMoviegasmFeed(config.apis.moviegasm, todayDate)
        .then((res) => {
          comingSoonMovies = [...res.movies, ...comingSoonMovies];
          comingSoonShows = [...res.shows, ...comingSoonShows];
          trailers = [...res.trailers, ...trailers];
          sources.push({
            id: 'moviegasm',
            name: config.apis.moviegasm.name || 'MovieGasm',
            status: 'live',
            message: `${res.movies.length + res.shows.length} titles`,
          });
        })
        .catch((err) => {
          sources.push({
            id: 'moviegasm',
            name: config.apis.moviegasm.name || 'MovieGasm',
            status: 'error',
            message: err instanceof Error ? err.message : 'Feed unreachable',
          });
        })
    );
  }

  // 6. Live Apple iTunes Movies & Trailers feed (always enriches movie trailers when TMDB/Watchmode aren't set)
  tasks.push(
    fetchItunesMoviesAndTrailers(todayDate)
      .then((itunesMovies) => {
        if (comingSoonMovies.length < 8) {
          const existingTitles = new Set(comingSoonMovies.map((m) => m.title.toLowerCase()));
          for (const m of itunesMovies) {
            if (!existingTitles.has(m.title.toLowerCase())) {
              comingSoonMovies.push(m);
            }
          }
        }
        const existingTrailerTitles = new Set(trailers.map((t) => t.title.toLowerCase()));
        for (const m of itunesMovies) {
          if (m.trailerUrl && !existingTrailerTitles.has(m.title.toLowerCase())) {
            trailers.push(m);
          }
        }
        sources.push({
          id: 'itunes',
          name: 'MovieGasm Trailers',
          status: 'live',
          message: `${itunesMovies.filter((m) => m.trailerUrl).length} playable trailers`,
        });
      })
      .catch(() => {
        // Optional fallback; ignore quietly if blocked
      })
  );

  await Promise.all(tasks);

  // Deduplicate movies & trailers by normalized title
  const dedupeByTitle = (list: DiscoverItem[]) => {
    const seen = new Set<string>();
    return list.filter((item) => {
      const k = `${item.mediaType}:${item.title.toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  const payload: DiscoverFeedResponse = {
    generatedAt: new Date().toISOString(),
    todayDate,
    sources,
    airingToday: airingToday.slice(0, 40),
    upcomingShows: upcomingShows.slice(0, 160),
    comingSoonShows: dedupeByTitle(comingSoonShows).slice(0, 24),
    comingSoonMovies: dedupeByTitle(comingSoonMovies).slice(0, 24),
    trailers: dedupeByTitle(trailers).slice(0, 18),
  };

  discoverCache = {
    key: cacheKey,
    expiresAt: Date.now() + CACHE_TTL_MS,
    data: payload,
  };

  return {
    ...payload,
    airingToday: tagVault(payload.airingToday),
    upcomingShows: tagVault(payload.upcomingShows),
    comingSoonShows: tagVault(payload.comingSoonShows),
    comingSoonMovies: tagVault(payload.comingSoonMovies),
    trailers: tagVault(payload.trailers),
  };
}

export async function lookupItemTrailer(
  config: EngineConfig,
  params: { title: string; mediaType: 'movie' | 'tv'; tmdbId?: number }
): Promise<{
  ok: boolean;
  trailerUrl?: string;
  trailerType?: 'youtube' | 'video';
  trailerYoutubeKey?: string;
  message?: string;
}> {
  // 1. Try TMDB videos if TMDB is enabled and we have an API key
  if (config.apis.tmdb.enabled && config.apis.tmdb.apiKey) {
    try {
      let tmdbId = params.tmdbId;
      const lang = encodeURIComponent(config.apis.tmdb.language || 'en-US');

      if (!tmdbId && params.title.trim()) {
        const searchReq = buildTmdbRequest(
          `/search/${params.mediaType}?query=${encodeURIComponent(params.title.trim())}&language=${lang}`,
          config.apis.tmdb.apiKey
        );
        const searchRes = await fetchJsonWithTimeout<TmdbListResponse>(searchReq.url, {
          headers: searchReq.headers,
        });
        tmdbId = searchRes.results?.[0]?.id;
      }

      if (tmdbId) {
        const vidReq = buildTmdbRequest(
          `/${params.mediaType}/${tmdbId}/videos?language=${lang}`,
          config.apis.tmdb.apiKey
        );
        const vids = await fetchJsonWithTimeout<TmdbVideosResponse>(vidReq.url, {
          headers: vidReq.headers,
        });
        const yt =
          vids.results?.find(
            (v) => v.site === 'YouTube' && v.type === 'Trailer' && v.official && isSafeYoutubeId(v.key)
          ) ??
          vids.results?.find(
            (v) =>
              v.site === 'YouTube' &&
              (v.type === 'Trailer' || v.type === 'Teaser') &&
              isSafeYoutubeId(v.key)
          );
        if (yt && isSafeYoutubeId(yt.key)) {
          return {
            ok: true,
            trailerType: 'youtube',
            trailerYoutubeKey: yt.key,
            trailerUrl: `https://www.youtube-nocookie.com/embed/${yt.key}?autoplay=1&rel=0`,
          };
        }
      }
    } catch {
      // Fall through to iTunes trailer lookup
    }
  }

  // 2. Fallback to Apple iTunes Search API for playable video previews (free, no key needed)
  if (params.title.trim()) {
    try {
      const entity = params.mediaType === 'tv' ? 'tvEpisode' : 'movie';
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(params.title.trim())}&media=${params.mediaType === 'tv' ? 'tvShow' : 'movie'}&entity=${entity}&limit=5`;
      const res = await fetchJsonWithTimeout<{
        results?: Array<{ previewUrl?: string; trackName?: string; collectionName?: string }>;
      }>(url);
      const match = res.results?.find((r) => isSafeMediaUrl(r.previewUrl));
      const safePreview = isSafeMediaUrl(match?.previewUrl);
      if (safePreview) {
        return {
          ok: true,
          trailerType: 'video',
          trailerUrl: safePreview,
        };
      }
    } catch {
      // Ignore
    }
  }

  return {
    ok: false,
    message:
      'No direct trailer stream found yet. Add a TMDB API key in the APIs section for full YouTube official trailers.',
  };
}

export async function testExternalApi(
  provider: keyof ExternalApisConfig,
  apis: ExternalApisConfig
): Promise<{ ok: boolean; message: string }> {
  try {
    switch (provider) {
      case 'tvmaze': {
        const base = validateEndpointUrl(apis.tvmaze.baseUrl || 'https://api.tvmaze.com', {
          allowLocalNetwork: true,
        });
        const origin = base.toString().replace(/\/+$/, '');
        const today = formatIsoDate(new Date());
        const data = await fetchJsonWithTimeout<TvmazeEpisodeRaw[]>(
          `${origin}/schedule?country=${encodeURIComponent(apis.tvmaze.country || 'US')}&date=${today}`
        );
        return {
          ok: true,
          message: `Connected to TVmaze (${Array.isArray(data) ? data.length : 0} ${apis.tvmaze.country || 'US'} episodes scheduled today).`,
        };
      }

      case 'tmdb': {
        if (!apis.tmdb.apiKey.trim()) {
          return { ok: false, message: 'Enter a TMDB v3 API Key or v4 Read Access Token first.' };
        }
        const req = buildTmdbRequest('/configuration', apis.tmdb.apiKey.trim());
        await fetchJsonWithTimeout<Record<string, unknown>>(req.url, { headers: req.headers });
        return {
          ok: true,
          message: `Authenticated with TMDB (${apis.tmdb.region || 'US'} · ${apis.tmdb.language || 'en-US'}).`,
        };
      }

      case 'watchmode': {
        if (!apis.watchmode.apiKey.trim()) {
          return { ok: false, message: 'Enter a Watchmode API key first.' };
        }
        const url = new URL('https://api.watchmode.com/v1/releases/');
        url.searchParams.set('apiKey', apis.watchmode.apiKey.trim());
        url.searchParams.set('limit', '1');
        const data = await fetchJsonWithTimeout<WatchmodeReleasesResponse>(url.toString());
        return {
          ok: true,
          message: `Authenticated with Watchmode (${data.releases?.length ?? 0} sample release verified).`,
        };
      }

      case 'trakt': {
        if (!apis.trakt.clientId.trim()) {
          return { ok: false, message: 'Enter a Trakt Client ID first.' };
        }
        const data = await fetchJsonWithTimeout<TraktAnticipatedMovie[]>(
          'https://api.trakt.tv/movies/anticipated?limit=1',
          {
            headers: {
              'trakt-api-version': '2',
              'trakt-api-key': apis.trakt.clientId.trim(),
            },
          }
        );
        return {
          ok: true,
          message: `Authenticated with Trakt (${Array.isArray(data) ? data.length : 0} sample item verified).`,
        };
      }

      case 'omdb': {
        if (!apis.omdb.apiKey.trim()) {
          return { ok: false, message: 'Enter an OMDb API key first.' };
        }
        const url = new URL('https://www.omdbapi.com/');
        url.searchParams.set('apikey', apis.omdb.apiKey.trim());
        url.searchParams.set('i', 'tt15239678');
        const data = await fetchJsonWithTimeout<{ Response?: string; Error?: string; Title?: string }>(
          url.toString()
        );
        if (data.Response === 'False') {
          return { ok: false, message: data.Error || 'OMDb rejected the API key.' };
        }
        return {
          ok: true,
          message: `Authenticated with OMDb (verified lookup: ${data.Title || 'OK'}).`,
        };
      }

      case 'moviegasm': {
        if (!apis.moviegasm.baseUrl.trim()) {
          return { ok: false, message: 'Enter a custom Phoenikz / MovieGasm JSON endpoint URL first.' };
        }
        const url = validateEndpointUrl(apis.moviegasm.baseUrl.trim(), { allowLocalNetwork: true });
        const headers: Record<string, string> = {};
        if (apis.moviegasm.apiKey.trim()) {
          headers.Authorization = `Bearer ${apis.moviegasm.apiKey.trim()}`;
          headers['X-API-Key'] = apis.moviegasm.apiKey.trim();
        }
        const raw = await fetchJsonWithTimeout<unknown>(url.toString(), { headers });
        const count = Array.isArray(raw)
          ? raw.length
          : raw && typeof raw === 'object'
            ? Object.keys(raw as Record<string, unknown>).length
            : 0;
        return {
          ok: true,
          message: `Connected to ${apis.moviegasm.name || 'Custom Feed'} (JSON verified · ${count} top-level entries).`,
        };
      }
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error && err.message.trim() ? err.message : 'Connection test failed.',
    };
  }
}
