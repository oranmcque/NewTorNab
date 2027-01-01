import fs from 'node:fs';
import path from 'node:path';
import type {
  EngineConfig,
  ExternalApisConfig,
  IndexerConfig,
  SeedGateMode,
  WebhooksConfig,
} from './types.ts';

export const SECRET_MASK = '••••••••';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const EXAMPLE_CONFIG_PATH = path.resolve(process.cwd(), 'config.example.json');

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function getDefaultConfig(): EngineConfig {
  if (fs.existsSync(EXAMPLE_CONFIG_PATH)) {
    const raw = fs.readFileSync(EXAMPLE_CONFIG_PATH, 'utf-8');
    return normalizeConfig(JSON.parse(raw));
  }
  return {
    usenet: {
      enabled: true,
      nzbget: {
        url: 'http://127.0.0.1:6789',
        username: 'nzbget',
        password: '',
        category: 'vault',
        videoSortEnabled: true,
        videoSortScript: 'VideoSort',
        videoSortDir: '',
      },
    },
    torrent: {
      enabled: true,
      qbittorrent: {
        enabled: true,
        url: 'http://127.0.0.1:8080',
        username: 'admin',
        password: '',
        category: 'vault',
        downloadDir: '',
        minSeedRatio: 1.5,
        minSeedTimeHours: 72,
        seedGateMode: 'all',
      },
    },
    indexers: [
      {
        id: 'nzbgeek-primary',
        name: 'NZBGeek',
        url: 'https://api.nzbgeek.info/api',
        apiKey: '',
        protocol: 'newznab',
        enabled: true,
        priority: 1,
      },
    ],
    rclone: {
      remoteName: 'the_vault',
      remotePath: 'media',
      localStagingDir: './data/staging',
      dryRun: true,
      transfers: 4,
      bwLimit: '',
    },
    apis: getDefaultExternalApis(),
    webhooks: getDefaultWebhooks(),
  };
}

export function getDefaultWebhooks(): WebhooksConfig {
  return {
    enabled: true,
    secret: '',
    autoTransferOnComplete: true,
    publicBaseUrl: 'http://127.0.0.1:5000',
  };
}

export function getDefaultExternalApis(): ExternalApisConfig {
  return {
    tvmaze: {
      enabled: true,
      baseUrl: 'https://api.tvmaze.com',
      country: 'US',
      apiKey: '',
    },
    tmdb: {
      enabled: false,
      apiKey: '',
      region: 'US',
      language: 'en-US',
    },
    watchmode: {
      enabled: false,
      apiKey: '',
      regions: 'US',
    },
    trakt: {
      enabled: false,
      clientId: '',
    },
    omdb: {
      enabled: false,
      apiKey: '',
    },
    moviegasm: {
      enabled: false,
      name: 'Phoenikz / MovieGasm Feed',
      baseUrl: '',
      apiKey: '',
    },
  };
}

function sanitizeRemoteName(name: unknown): string {
  const str = typeof name === 'string' ? name.trim() : '';
  return /^[a-zA-Z0-9_-]{1,64}$/.test(str) ? str : 'the_vault';
}

function sanitizeRemotePath(remotePath: unknown): string {
  const str = typeof remotePath === 'string' ? remotePath.trim() : 'media';
  const cleaned = str
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.\./g, '')
    .replace(/^-+/, '');
  return cleaned || 'media';
}

function sanitizeStagingDir(rawDir: unknown): string {
  const baseDataDir = path.resolve(process.cwd(), 'data');
  const candidate =
    typeof rawDir === 'string' && rawDir.trim().length > 0 ? rawDir.trim() : './data/staging';
  const resolved = path.resolve(process.cwd(), candidate);
  if (resolved === baseDataDir || resolved.startsWith(baseDataDir + path.sep)) {
    const rel = path.relative(process.cwd(), resolved);
    return rel.startsWith('.') ? rel : `./${rel}`;
  }
  return './data/staging';
}

function sanitizeOptionalLocalRootDir(rawDir: unknown): string {
  if (typeof rawDir !== 'string') return '';
  const trimmed = rawDir.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('..')) return '';
  if (trimmed.length > 260) return '';
  return trimmed;
}

function sanitizeScriptName(rawName: unknown, fallback: string): string {
  if (typeof rawName !== 'string') return fallback;
  const trimmed = rawName.trim();
  if (!trimmed || !/^[a-zA-Z0-9._-]{1,80}$/.test(trimmed)) return fallback;
  return trimmed;
}

function sanitizeBaseUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return 'http://127.0.0.1:5000';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().replace(/\/+$/, '');
    }
    return 'http://127.0.0.1:5000';
  } catch {
    return 'http://127.0.0.1:5000';
  }
}

function normalizeIndexer(item: Partial<IndexerConfig>, index: number): IndexerConfig {
  const protocol = item.protocol === 'torznab' ? 'torznab' : 'newznab';
  const priorityNum = Number(item.priority);
  return {
    id:
      typeof item.id === 'string' && item.id.trim().length > 0
        ? item.id.trim().slice(0, 64)
        : `indexer-${index + 1}`,
    name:
      typeof item.name === 'string' && item.name.trim().length > 0
        ? item.name.trim().slice(0, 120)
        : `Indexer ${index + 1}`,
    url: typeof item.url === 'string' ? item.url.trim() : '',
    apiKey: typeof item.apiKey === 'string' ? item.apiKey.trim() : '',
    protocol,
    enabled: Boolean(item.enabled),
    priority: Number.isFinite(priorityNum) && priorityNum >= 1 ? Math.floor(priorityNum) : index + 1,
    rssOnly: Boolean(item.rssOnly),
    rssUrl: typeof item.rssUrl === 'string' ? item.rssUrl.trim() : undefined,
    notes: typeof item.notes === 'string' ? item.notes.trim().slice(0, 240) : undefined,
  };
}

export function normalizeConfig(input: Partial<EngineConfig>): EngineConfig {
  const seedGateMode: SeedGateMode =
    input.torrent?.qbittorrent?.seedGateMode === 'any' ? 'any' : 'all';

  const minSeedRatio = Number(input.torrent?.qbittorrent?.minSeedRatio);
  const minSeedTimeHours = Number(input.torrent?.qbittorrent?.minSeedTimeHours);
  const transfers = Number(input.rclone?.transfers);

  const indexers = Array.isArray(input.indexers)
    ? input.indexers.map((idx, i) => normalizeIndexer(idx, i))
    : [];

  return {
    usenet: {
      enabled: input.usenet?.enabled !== undefined ? Boolean(input.usenet.enabled) : true,
      nzbget: {
        url: typeof input.usenet?.nzbget?.url === 'string' ? input.usenet.nzbget.url.trim() : 'http://127.0.0.1:6789',
        username: typeof input.usenet?.nzbget?.username === 'string' ? input.usenet.nzbget.username.trim() : 'nzbget',
        password: typeof input.usenet?.nzbget?.password === 'string' ? input.usenet.nzbget.password : '',
        category: typeof input.usenet?.nzbget?.category === 'string' ? input.usenet.nzbget.category.trim() : 'vault',
        videoSortEnabled:
          input.usenet?.nzbget?.videoSortEnabled !== undefined
            ? Boolean(input.usenet.nzbget.videoSortEnabled)
            : true,
        videoSortScript: sanitizeScriptName(input.usenet?.nzbget?.videoSortScript, 'VideoSort'),
        videoSortDir: sanitizeOptionalLocalRootDir(input.usenet?.nzbget?.videoSortDir),
      },
    },
    torrent: {
      enabled: input.torrent?.enabled !== undefined ? Boolean(input.torrent.enabled) : true,
      qbittorrent: {
        enabled:
          input.torrent?.qbittorrent?.enabled !== undefined
            ? Boolean(input.torrent.qbittorrent.enabled)
            : true,
        url:
          typeof input.torrent?.qbittorrent?.url === 'string'
            ? input.torrent.qbittorrent.url.trim()
            : 'http://127.0.0.1:8080',
        username:
          typeof input.torrent?.qbittorrent?.username === 'string'
            ? input.torrent.qbittorrent.username.trim()
            : 'admin',
        password:
          typeof input.torrent?.qbittorrent?.password === 'string'
            ? input.torrent.qbittorrent.password
            : '',
        category:
          typeof input.torrent?.qbittorrent?.category === 'string'
            ? input.torrent.qbittorrent.category.trim()
            : 'vault',
        downloadDir: sanitizeOptionalLocalRootDir(input.torrent?.qbittorrent?.downloadDir),
        minSeedRatio: Number.isFinite(minSeedRatio) && minSeedRatio >= 0 ? minSeedRatio : 1.5,
        minSeedTimeHours:
          Number.isFinite(minSeedTimeHours) && minSeedTimeHours >= 0 ? minSeedTimeHours : 72,
        seedGateMode,
      },
    },
    indexers,
    rclone: {
      remoteName: sanitizeRemoteName(input.rclone?.remoteName),
      remotePath: sanitizeRemotePath(input.rclone?.remotePath),
      localStagingDir: sanitizeStagingDir(input.rclone?.localStagingDir),
      dryRun: input.rclone?.dryRun !== undefined ? Boolean(input.rclone.dryRun) : true,
      transfers: Number.isFinite(transfers) && transfers >= 1 && transfers <= 32 ? Math.floor(transfers) : 4,
      bwLimit:
        typeof input.rclone?.bwLimit === 'string' && /^[0-9]+[kKmMgG]?$/.test(input.rclone.bwLimit.trim())
          ? input.rclone.bwLimit.trim()
          : '',
    },
    apis: normalizeExternalApis(input.apis),
    webhooks: normalizeWebhooks(input.webhooks),
  };
}

function normalizeWebhooks(input?: Partial<WebhooksConfig>): WebhooksConfig {
  const defaults = getDefaultWebhooks();
  return {
    enabled: input?.enabled !== undefined ? Boolean(input.enabled) : defaults.enabled,
    secret: typeof input?.secret === 'string' ? input.secret.trim().slice(0, 128) : '',
    autoTransferOnComplete:
      input?.autoTransferOnComplete !== undefined
        ? Boolean(input.autoTransferOnComplete)
        : defaults.autoTransferOnComplete,
    publicBaseUrl: sanitizeBaseUrl(input?.publicBaseUrl),
  };
}

function normalizeExternalApis(input?: Partial<ExternalApisConfig>): ExternalApisConfig {
  const defaults = getDefaultExternalApis();
  const country =
    typeof input?.tvmaze?.country === 'string' && /^[A-Za-z]{2}$/.test(input.tvmaze.country.trim())
      ? input.tvmaze.country.trim().toUpperCase()
      : defaults.tvmaze.country;
  const region =
    typeof input?.tmdb?.region === 'string' && /^[A-Za-z]{2}$/.test(input.tmdb.region.trim())
      ? input.tmdb.region.trim().toUpperCase()
      : defaults.tmdb.region;
  const language =
    typeof input?.tmdb?.language === 'string' && /^[a-zA-Z]{2}(?:-[a-zA-Z]{2})?$/.test(input.tmdb.language.trim())
      ? input.tmdb.language.trim()
      : defaults.tmdb.language;

  return {
    tvmaze: {
      enabled: input?.tvmaze?.enabled !== undefined ? Boolean(input.tvmaze.enabled) : defaults.tvmaze.enabled,
      baseUrl:
        typeof input?.tvmaze?.baseUrl === 'string' && input.tvmaze.baseUrl.trim()
          ? input.tvmaze.baseUrl.trim()
          : defaults.tvmaze.baseUrl,
      country,
      apiKey: typeof input?.tvmaze?.apiKey === 'string' ? input.tvmaze.apiKey.trim() : '',
    },
    tmdb: {
      enabled: input?.tmdb?.enabled !== undefined ? Boolean(input.tmdb.enabled) : defaults.tmdb.enabled,
      apiKey: typeof input?.tmdb?.apiKey === 'string' ? input.tmdb.apiKey.trim() : '',
      region,
      language,
    },
    watchmode: {
      enabled:
        input?.watchmode?.enabled !== undefined ? Boolean(input.watchmode.enabled) : defaults.watchmode.enabled,
      apiKey: typeof input?.watchmode?.apiKey === 'string' ? input.watchmode.apiKey.trim() : '',
      regions:
        typeof input?.watchmode?.regions === 'string' && input.watchmode.regions.trim()
          ? input.watchmode.regions.trim().toUpperCase().slice(0, 32)
          : defaults.watchmode.regions,
    },
    trakt: {
      enabled: input?.trakt?.enabled !== undefined ? Boolean(input.trakt.enabled) : defaults.trakt.enabled,
      clientId: typeof input?.trakt?.clientId === 'string' ? input.trakt.clientId.trim() : '',
    },
    omdb: {
      enabled: input?.omdb?.enabled !== undefined ? Boolean(input.omdb.enabled) : defaults.omdb.enabled,
      apiKey: typeof input?.omdb?.apiKey === 'string' ? input.omdb.apiKey.trim() : '',
    },
    moviegasm: {
      enabled:
        input?.moviegasm?.enabled !== undefined ? Boolean(input.moviegasm.enabled) : defaults.moviegasm.enabled,
      name:
        typeof input?.moviegasm?.name === 'string' && input.moviegasm.name.trim()
          ? input.moviegasm.name.trim().slice(0, 100)
          : defaults.moviegasm.name,
      baseUrl: typeof input?.moviegasm?.baseUrl === 'string' ? input.moviegasm.baseUrl.trim() : '',
      apiKey: typeof input?.moviegasm?.apiKey === 'string' ? input.moviegasm.apiKey.trim() : '',
    },
  };
}

export function loadConfig(): EngineConfig {
  ensureDataDir();
  if (!fs.existsSync(CONFIG_PATH)) {
    const defaults = getDefaultConfig();
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaults, null, 2), 'utf-8');
    return defaults;
  }
  const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
  return normalizeConfig(JSON.parse(raw));
}

export function saveConfig(incoming: Partial<EngineConfig>): EngineConfig {
  ensureDataDir();
  const current = loadConfig();
  const next = normalizeConfig(incoming);

  // Preserve stored secrets if the client submitted the masked sentinel
  if (next.usenet.nzbget.password === SECRET_MASK) {
    next.usenet.nzbget.password = current.usenet.nzbget.password;
  }
  if (next.torrent.qbittorrent.password === SECRET_MASK) {
    next.torrent.qbittorrent.password = current.torrent.qbittorrent.password;
  }

  const currentIndexersById = new Map(current.indexers.map((i) => [i.id, i]));
  next.indexers = next.indexers.map((idx) => {
    if (idx.apiKey === SECRET_MASK) {
      const existing = currentIndexersById.get(idx.id);
      return { ...idx, apiKey: existing?.apiKey ?? '' };
    }
    return idx;
  });

  if (next.apis.tvmaze.apiKey === SECRET_MASK) {
    next.apis.tvmaze.apiKey = current.apis.tvmaze.apiKey;
  }
  if (next.apis.tmdb.apiKey === SECRET_MASK) {
    next.apis.tmdb.apiKey = current.apis.tmdb.apiKey;
  }
  if (next.apis.watchmode.apiKey === SECRET_MASK) {
    next.apis.watchmode.apiKey = current.apis.watchmode.apiKey;
  }
  if (next.apis.trakt.clientId === SECRET_MASK) {
    next.apis.trakt.clientId = current.apis.trakt.clientId;
  }
  if (next.apis.omdb.apiKey === SECRET_MASK) {
    next.apis.omdb.apiKey = current.apis.omdb.apiKey;
  }
  if (next.apis.moviegasm.apiKey === SECRET_MASK) {
    next.apis.moviegasm.apiKey = current.apis.moviegasm.apiKey;
  }
  if (next.webhooks.secret === SECRET_MASK) {
    next.webhooks.secret = current.webhooks.secret;
  }

  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

export function maskConfigSecrets(config: EngineConfig): EngineConfig {
  return {
    ...config,
    usenet: {
      ...config.usenet,
      nzbget: {
        ...config.usenet.nzbget,
        password: config.usenet.nzbget.password ? SECRET_MASK : '',
      },
    },
    torrent: {
      ...config.torrent,
      qbittorrent: {
        ...config.torrent.qbittorrent,
        password: config.torrent.qbittorrent.password ? SECRET_MASK : '',
      },
    },
    indexers: config.indexers.map((idx) => ({
      ...idx,
      apiKey: idx.apiKey ? SECRET_MASK : '',
    })),
    apis: {
      tvmaze: {
        ...config.apis.tvmaze,
        apiKey: config.apis.tvmaze.apiKey ? SECRET_MASK : '',
      },
      tmdb: {
        ...config.apis.tmdb,
        apiKey: config.apis.tmdb.apiKey ? SECRET_MASK : '',
      },
      watchmode: {
        ...config.apis.watchmode,
        apiKey: config.apis.watchmode.apiKey ? SECRET_MASK : '',
      },
      trakt: {
        ...config.apis.trakt,
        clientId: config.apis.trakt.clientId ? SECRET_MASK : '',
      },
      omdb: {
        ...config.apis.omdb,
        apiKey: config.apis.omdb.apiKey ? SECRET_MASK : '',
      },
      moviegasm: {
        ...config.apis.moviegasm,
        apiKey: config.apis.moviegasm.apiKey ? SECRET_MASK : '',
      },
    },
    webhooks: {
      ...config.webhooks,
      secret: config.webhooks.secret ? SECRET_MASK : '',
    },
  };
}

export function getConfigPath(): string {
  return CONFIG_PATH;
}
