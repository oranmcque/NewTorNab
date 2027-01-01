export type IndexerProtocol = 'newznab' | 'torznab';
export type DownloadProtocol = 'usenet' | 'torrent';
export type MediaType = 'movie' | 'tv' | 'other';
export type ReleaseTargetCategory = 'movies' | 'series';

export type QueueStatus =
  | 'queued'
  | 'downloading'
  | 'moving'
  | 'copying'
  | 'seeding'
  | 'completed'
  | 'failed'
  | 'retrying'
  | 'blocked';

export type SeedStatus = 'none' | 'seeding' | 'ratio_met' | 'time_met' | 'cleared';
export type SeedGateMode = 'all' | 'any';

export interface IndexerConfig {
  id: string;
  name: string;
  url: string;
  apiKey: string;
  protocol: IndexerProtocol;
  enabled: boolean;
  priority: number;
  rssOnly?: boolean;
  rssUrl?: string;
  notes?: string;
}

export interface NZBGetConfig {
  url: string;
  username: string;
  password: string;
  category: string;
  videoSortEnabled?: boolean;
  videoSortScript?: string;
  videoSortDir?: string;
}

export interface QBittorrentConfig {
  enabled: boolean;
  url: string;
  username: string;
  password: string;
  category: string;
  downloadDir?: string;
  minSeedRatio: number;
  minSeedTimeHours: number;
  seedGateMode?: SeedGateMode;
}

export interface WebhooksConfig {
  enabled: boolean;
  secret: string;
  autoTransferOnComplete: boolean;
  publicBaseUrl: string;
}

export interface RcloneConfig {
  remoteName: string;
  remotePath: string;
  localStagingDir: string;
  dryRun: boolean;
  transfers: number;
  bwLimit?: string;
}

export interface ExternalApisConfig {
  tvmaze: {
    enabled: boolean;
    baseUrl: string;
    country: string;
    apiKey: string;
  };
  tmdb: {
    enabled: boolean;
    apiKey: string;
    region: string;
    language: string;
  };
  watchmode: {
    enabled: boolean;
    apiKey: string;
    regions: string;
  };
  trakt: {
    enabled: boolean;
    clientId: string;
  };
  omdb: {
    enabled: boolean;
    apiKey: string;
  };
  moviegasm: {
    enabled: boolean;
    name: string;
    baseUrl: string;
    apiKey: string;
  };
}

export interface EngineConfig {
  usenet: {
    enabled: boolean;
    nzbget: NZBGetConfig;
  };
  torrent: {
    enabled: boolean;
    qbittorrent: QBittorrentConfig;
  };
  indexers: IndexerConfig[];
  rclone: RcloneConfig;
  apis: ExternalApisConfig;
  webhooks: WebhooksConfig;
}

export interface DiscoverItem {
  id: string;
  title: string;
  mediaType: 'movie' | 'tv';
  subtitle?: string;
  episodeCode?: string;
  releaseDate: string;
  airTime?: string;
  airStamp?: string;
  showType?: string;
  isDaytimeNoise?: boolean;
  network?: string;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  overview?: string;
  rating?: number | null;
  year?: number;
  genres?: string[];
  imdbId?: string | null;
  tmdbId?: number | null;
  source: 'tvmaze' | 'tmdb' | 'watchmode' | 'trakt' | 'itunes' | 'moviegasm' | 'library';
  trailerUrl?: string | null;
  trailerType?: 'youtube' | 'video' | null;
  trailerYoutubeKey?: string | null;
  inLibrary?: boolean;
  onVault?: boolean;
  libraryStatus?: LibraryStatus | null;
  queueStatus?: QueueStatus | null;
}

export interface DiscoverFeedResponse {
  generatedAt: string;
  todayDate: string;
  sources: Array<{
    id: string;
    name: string;
    status: 'live' | 'fallback' | 'disabled' | 'error';
    message?: string;
  }>;
  airingToday: DiscoverItem[];
  upcomingShows: DiscoverItem[];
  comingSoonShows: DiscoverItem[];
  comingSoonMovies: DiscoverItem[];
  trailers: DiscoverItem[];
}

export interface QueueItem {
  id: number;
  title: string;
  media_type: MediaType;
  indexer_name: string;
  release_guid: string;
  download_url: string;
  size_bytes: number;
  protocol: DownloadProtocol;
  client_id: string | null;
  status: QueueStatus;
  seed_status: SeedStatus;
  seed_ratio: number;
  seed_time_seconds: number;
  progress: number;
  local_path: string | null;
  vault_path: string | null;
  rclone_command: string | null;
  retry_count: number;
  max_retries: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface BlocklistItem {
  id: number;
  release_guid: string;
  title: string;
  protocol: DownloadProtocol;
  indexer_name: string;
  reason: string;
  created_at: string;
}

export interface ActivityLogItem {
  id: number;
  queue_id: number | null;
  level: 'info' | 'warn' | 'error';
  component: 'indexer' | 'nzbget' | 'qbittorrent' | 'mover' | 'queue';
  message: string;
  created_at: string;
}

export interface IndexerRelease {
  guid: string;
  title: string;
  protocol: DownloadProtocol;
  indexerId: string;
  indexerName: string;
  indexerPriority: number;
  downloadUrl: string;
  infoHash?: string;
  sizeBytes: number;
  pubDate: string;
  seeders?: number;
  leechers?: number;
  category: string;
  mediaType: MediaType;
  targetCategory?: ReleaseTargetCategory;
  isBlocked: boolean;
}

export interface IndexerSearchResponse {
  results: IndexerRelease[];
  indexerStatus: Array<{
    id: string;
    name: string;
    protocol: IndexerProtocol;
    status: 'ok' | 'skipped' | 'error';
    count: number;
    message?: string;
  }>;
}

export type LibraryMediaType = 'movie' | 'tv';
export type LibraryStatus =
  | 'available'
  | 'downloading'
  | 'seeding'
  | 'wanted'
  | 'continuing'
  | 'ended';
export type ProtocolPreference = 'any' | DownloadProtocol;

export interface LibraryItem {
  id: number;
  title: string;
  media_type: LibraryMediaType;
  year: number;
  monitored: boolean;
  quality_profile: string;
  protocol_preference: ProtocolPreference;
  status: LibraryStatus;
  seasons_count: number;
  episodes_have: number;
  episodes_total: number;
  vault_path: string | null;
  poster_url: string | null;
  imdb_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  active_queue_count?: number;
}

export interface OverviewResponse {
  counts: {
    total: number;
    usenet: number;
    torrent: number;
    downloading: number;
    seeding: number;
    completed: number;
    failed: number;
    blocklisted: number;
  };
  library: {
    total: number;
    movies: number;
    series: number;
    monitored: number;
  };
  protocols: {
    usenetEnabled: boolean;
    torrentEnabled: boolean;
    qbitEnabled: boolean;
    activeNewznabIndexers: number;
    activeTorznabIndexers: number;
  };
  rclone: {
    remoteName: string;
    remotePath: string;
    dryRun: boolean;
  };
  seedPolicy: {
    minSeedRatio: number;
    minSeedTimeHours: number;
    seedGateMode: SeedGateMode;
  };
  recentActivity: ActivityLogItem[];
}

export interface DownloadLinkValidationResult {
  valid: boolean;
  protocol: DownloadProtocol;
  status: 'VALID' | 'FETCH_FAILED' | 'INVALID_NZB' | 'INVALID_TORRENT';
  reason?: string;
  title?: string;
  hasPassword?: boolean;
  fileCount?: number;
  segmentCount?: number;
  estimatedBytes?: number;
  infoHash?: string;
  trackerCount?: number;
  checkedAt: string;
}

export interface CatalogItem {
  id: string;
  title: string;
  mediaType: 'movie' | 'tv';
  year?: number;
  releaseDate?: string;
  network?: string;
  status?: string;
  rating?: number | null;
  popularity?: number;
  genres?: string[];
  overview?: string;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  imdbId?: string | null;
  tvmazeId?: number | null;
  tmdbId?: number | null;
  runtime?: number | null;
  source: 'tvmaze' | 'tmdb' | 'itunes';
}

export interface CatalogBrowseResponse {
  items: CatalogItem[];
  availableGenres: string[];
  availableNetworks: string[];
  sources: string[];
  tmdbConfigured: boolean;
}

export interface CatalogEpisode {
  id: string;
  season: number;
  number: number;
  code: string;
  name: string;
  airdate?: string;
  airtime?: string;
  runtime?: number | null;
  summary?: string;
}

export interface CatalogSeason {
  number: number;
  episodeCount: number;
  premiereDate?: string;
  endDate?: string;
}

export interface CatalogDetailResponse {
  item: CatalogItem;
  schedule?: string;
  tagline?: string;
  seasonsCount?: number;
  episodesCount?: number;
  seasons: CatalogSeason[];
  episodes: CatalogEpisode[];
}

