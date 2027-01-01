import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {
  ActivityLogItem,
  BlocklistItem,
  DownloadProtocol,
  LibraryItem,
  LibraryMediaType,
  LibraryStatus,
  MediaType,
  ProtocolPreference,
  QueueItem,
  QueueStatus,
  SeedStatus,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'vault.db');

let dbInstance: Database.Database | null = null;

function ensureSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      media_type TEXT NOT NULL DEFAULT 'movie' CHECK (media_type IN ('movie', 'tv', 'other')),
      indexer_name TEXT NOT NULL,
      release_guid TEXT NOT NULL,
      download_url TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      protocol TEXT NOT NULL DEFAULT 'usenet' CHECK (protocol IN ('usenet', 'torrent')),
      client_id TEXT,
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'downloading', 'moving', 'copying', 'seeding', 'completed', 'failed', 'retrying', 'blocked')),
      seed_status TEXT NOT NULL DEFAULT 'none' CHECK (seed_status IN ('none', 'seeding', 'ratio_met', 'time_met', 'cleared')),
      seed_ratio REAL NOT NULL DEFAULT 0,
      seed_time_seconds INTEGER NOT NULL DEFAULT 0,
      progress REAL NOT NULL DEFAULT 0,
      local_path TEXT,
      vault_path TEXT,
      rclone_command TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blocklist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      release_guid TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      protocol TEXT NOT NULL DEFAULT 'usenet' CHECK (protocol IN ('usenet', 'torrent')),
      indexer_name TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      queue_id INTEGER,
      level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error')),
      component TEXT NOT NULL CHECK (component IN ('indexer', 'nzbget', 'qbittorrent', 'mover', 'queue')),
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (queue_id) REFERENCES queue(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS library (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
      year INTEGER NOT NULL,
      monitored INTEGER NOT NULL DEFAULT 1,
      quality_profile TEXT NOT NULL DEFAULT '2160p Remux / WEB-DL',
      protocol_preference TEXT NOT NULL DEFAULT 'any' CHECK (protocol_preference IN ('any', 'usenet', 'torrent')),
      status TEXT NOT NULL DEFAULT 'wanted' CHECK (status IN ('available', 'downloading', 'seeding', 'wanted', 'continuing', 'ended')),
      seasons_count INTEGER NOT NULL DEFAULT 1,
      episodes_have INTEGER NOT NULL DEFAULT 0,
      episodes_total INTEGER NOT NULL DEFAULT 0,
      vault_path TEXT,
      poster_url TEXT,
      imdb_id TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_queue_protocol_status ON queue(protocol, status);
    CREATE INDEX IF NOT EXISTS idx_queue_client_id ON queue(client_id);
    CREATE INDEX IF NOT EXISTS idx_blocklist_guid ON blocklist(release_guid);
    CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_library_type_monitored ON library(media_type, monitored);
  `);

  // Backward-compatible column migrations for existing Usenet-only databases
  const columns = db.prepare(`PRAGMA table_info(queue)`).all() as Array<{ name: string }>;
  const existingCols = new Set(columns.map((c) => c.name));

  const migrations: Array<{ col: string; sql: string }> = [
    {
      col: 'protocol',
      sql: `ALTER TABLE queue ADD COLUMN protocol TEXT NOT NULL DEFAULT 'usenet' CHECK (protocol IN ('usenet', 'torrent'))`,
    },
    {
      col: 'client_id',
      sql: `ALTER TABLE queue ADD COLUMN client_id TEXT`,
    },
    {
      col: 'seed_status',
      sql: `ALTER TABLE queue ADD COLUMN seed_status TEXT NOT NULL DEFAULT 'none' CHECK (seed_status IN ('none', 'seeding', 'ratio_met', 'time_met', 'cleared'))`,
    },
    {
      col: 'seed_ratio',
      sql: `ALTER TABLE queue ADD COLUMN seed_ratio REAL NOT NULL DEFAULT 0`,
    },
    {
      col: 'seed_time_seconds',
      sql: `ALTER TABLE queue ADD COLUMN seed_time_seconds INTEGER NOT NULL DEFAULT 0`,
    },
    {
      col: 'rclone_command',
      sql: `ALTER TABLE queue ADD COLUMN rclone_command TEXT`,
    },
  ];

  for (const m of migrations) {
    if (!existingCols.has(m.col)) {
      db.exec(m.sql);
    }
  }
}

function seedInitialDataIfEmpty(db: Database.Database): void {
  const row = db.prepare('SELECT COUNT(*) as count FROM queue').get() as { count: number };
  if (row.count > 0) return;

  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();

  const insertQueue = db.prepare(`
    INSERT INTO queue (
      title, media_type, indexer_name, release_guid, download_url, size_bytes,
      protocol, client_id, status, seed_status, seed_ratio, seed_time_seconds,
      progress, local_path, vault_path, rclone_command, retry_count, max_retries,
      error_message, created_at, updated_at
    ) VALUES (
      @title, @media_type, @indexer_name, @release_guid, @download_url, @size_bytes,
      @protocol, @client_id, @status, @seed_status, @seed_ratio, @seed_time_seconds,
      @progress, @local_path, @vault_path, @rclone_command, @retry_count, @max_retries,
      @error_message, @created_at, @updated_at
    )
  `);

  const seedRows = [
    {
      title: 'Severance.S02E04.2160p.ATVP.WEB-DL.DDP5.1.Atmos.DV.H.265-FLUX',
      media_type: 'tv',
      indexer_name: 'NZBGeek',
      release_guid: 'nzbgeek-88412904',
      download_url: 'https://api.nzbgeek.info/api?t=get&id=88412904',
      size_bytes: 9_842_110_464,
      protocol: 'usenet',
      client_id: '4102',
      status: 'completed',
      seed_status: 'none',
      seed_ratio: 0,
      seed_time_seconds: 0,
      progress: 100,
      local_path: './data/staging/usenet/Severance.S02E04.2160p.ATVP.WEB-DL.mkv',
      vault_path: 'the_vault:media/tv/Severance.S02E04.2160p.ATVP.WEB-DL.mkv',
      rclone_command:
        'rclone move ./data/staging/usenet/Severance.S02E04.2160p.ATVP.WEB-DL.mkv the_vault:media/tv --transfers 4 --dry-run',
      retry_count: 0,
      max_retries: 3,
      error_message: null,
      created_at: hoursAgo(6),
      updated_at: hoursAgo(5),
    },
    {
      title: 'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.DV.HDR10.TrueHD.7.1-CiNEPHiLES',
      media_type: 'movie',
      indexer_name: 'TorrentDay (Torznab / Prowlarr)',
      release_guid: 'td-hash-9f4e2a1b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f',
      download_url: 'magnet:?xt=urn:btih:9f4e2a1b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f',
      size_bytes: 78_429_120_512,
      protocol: 'torrent',
      client_id: '9f4e2a1b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f',
      status: 'seeding',
      seed_status: 'seeding',
      seed_ratio: 1.38,
      seed_time_seconds: 54 * 3600,
      progress: 100,
      local_path: './data/staging/torrents/Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX',
      vault_path: 'the_vault:media/movies/Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX',
      rclone_command:
        'rclone copy ./data/staging/torrents/Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX the_vault:media/movies --transfers 4 --dry-run',
      retry_count: 0,
      max_retries: 3,
      error_message: null,
      created_at: hoursAgo(56),
      updated_at: hoursAgo(1),
    },
    {
      title: 'Andor.S02E01.2160p.DSNP.WEB-DL.DDP5.1.Atmos.H.265-NTb',
      media_type: 'tv',
      indexer_name: 'IPTorrents (Torznab / Direct RSS)',
      release_guid: 'ipt-hash-4c8d1a2e7b9f0e3a5d6c8b1f2e4a9c0d7b5e3a1f',
      download_url: 'magnet:?xt=urn:btih:4c8d1a2e7b9f0e3a5d6c8b1f2e4a9c0d7b5e3a1f',
      size_bytes: 8_124_409_856,
      protocol: 'torrent',
      client_id: '4c8d1a2e7b9f0e3a5d6c8b1f2e4a9c0d7b5e3a1f',
      status: 'seeding',
      seed_status: 'ratio_met',
      seed_ratio: 2.15,
      seed_time_seconds: 76 * 3600,
      progress: 100,
      local_path: './data/staging/torrents/Andor.S02E01.2160p.DSNP.WEB-DL',
      vault_path: 'the_vault:media/tv/Andor.S02E01.2160p.DSNP.WEB-DL',
      rclone_command:
        'rclone copy ./data/staging/torrents/Andor.S02E01.2160p.DSNP.WEB-DL the_vault:media/tv --transfers 4 --dry-run',
      retry_count: 0,
      max_retries: 3,
      error_message: null,
      created_at: hoursAgo(78),
      updated_at: hoursAgo(0.5),
    },
    {
      title: 'Oppenheimer.2023.2160p.UHD.BluRay.x265.10bit.HDR.DTS-HD.MA.5.1-SWTYBLZ',
      media_type: 'movie',
      indexer_name: 'NZBGeek',
      release_guid: 'nzbgeek-88413019',
      download_url: 'https://api.nzbgeek.info/api?t=get&id=88413019',
      size_bytes: 28_904_412_160,
      protocol: 'usenet',
      client_id: '4108',
      status: 'downloading',
      seed_status: 'none',
      seed_ratio: 0,
      seed_time_seconds: 0,
      progress: 64.5,
      local_path: './data/staging/usenet/Oppenheimer.2023.2160p.UHD.BluRay',
      vault_path: null,
      rclone_command: null,
      retry_count: 0,
      max_retries: 3,
      error_message: null,
      created_at: hoursAgo(1.2),
      updated_at: hoursAgo(0.1),
    },
    {
      title: 'The.Bear.S03E06.1080p.HULU.WEB-DL.DDP5.1.H.264-FLUX',
      media_type: 'tv',
      indexer_name: 'NZBGeek',
      release_guid: 'nzbgeek-88410221',
      download_url: 'https://api.nzbgeek.info/api?t=get&id=88410221',
      size_bytes: 3_412_918_272,
      protocol: 'usenet',
      client_id: '4095',
      status: 'failed',
      seed_status: 'none',
      seed_ratio: 0,
      seed_time_seconds: 0,
      progress: 18,
      local_path: null,
      vault_path: null,
      rclone_command: null,
      retry_count: 1,
      max_retries: 3,
      error_message: 'NZBGet PAR2 repair failed: missing 14 blocks (DMCA takedown). Ready for retry or blocklist.',
      created_at: hoursAgo(10),
      updated_at: hoursAgo(9.5),
    },
  ];

  const tx = db.transaction(() => {
    for (const item of seedRows) {
      insertQueue.run(item);
    }

    db.prepare(`
      INSERT INTO blocklist (release_guid, title, protocol, indexer_name, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      'nzbgeek-88401190',
      'Civil.War.2024.2160p.WEB-DL.PASSWORDED-FAKE',
      'usenet',
      'NZBGeek',
      'Encrypted archive detected by NZBGet unpack guard',
      hoursAgo(24)
    );

    db.prepare(`
      INSERT INTO blocklist (release_guid, title, protocol, indexer_name, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      'td-hash-00112233445566778899aabbccddeeff00112233',
      'Deadpool.and.Wolverine.2024.HDTS.CAM.x264-NOGRP',
      'torrent',
      'TorrentDay (Torznab / Prowlarr)',
      'Low-quality telesync source rejected by release filter',
      hoursAgo(18)
    );

    const logStmt = db.prepare(`
      INSERT INTO activity_log (queue_id, level, component, message, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    logStmt.run(
      1,
      'info',
      'mover',
      'Usenet transfer completed via rclone move to the_vault:media/tv (local staging removed)',
      hoursAgo(5)
    );
    logStmt.run(
      2,
      'info',
      'mover',
      'Torrent payload copied via rclone copy to the_vault:media/movies; local SSD file retained for seeding',
      hoursAgo(50)
    );
    logStmt.run(
      3,
      'info',
      'qbittorrent',
      'Torrent meets minSeedRatio (2.15 >= 1.50) and minSeedTimeHours (76.0h >= 72h); eligible for cleanup sweep',
      hoursAgo(0.5)
    );
    logStmt.run(
      5,
      'warn',
      'nzbget',
      'Job #4095 failed PAR2 verification; awaiting manual retry or blocklist',
      hoursAgo(9.5)
    );
  });

  tx();
}

function seedLibraryIfEmpty(db: Database.Database): void {
  const row = db.prepare('SELECT COUNT(*) as count FROM library').get() as { count: number };
  if (row.count > 0) return;

  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

  const insertLib = db.prepare(`
    INSERT INTO library (
      title, media_type, year, monitored, quality_profile, protocol_preference,
      status, seasons_count, episodes_have, episodes_total, vault_path,
      poster_url, imdb_id, notes, created_at, updated_at
    ) VALUES (
      @title, @media_type, @year, @monitored, @quality_profile, @protocol_preference,
      @status, @seasons_count, @episodes_have, @episodes_total, @vault_path,
      @poster_url, @imdb_id, @notes, @created_at, @updated_at
    )
  `);

  const entries = [
    {
      title: 'Dune: Part Two',
      media_type: 'movie',
      year: 2024,
      monitored: 1,
      quality_profile: '2160p UHD Remux DV',
      protocol_preference: 'torrent',
      status: 'seeding',
      seasons_count: 1,
      episodes_have: 1,
      episodes_total: 1,
      vault_path: 'the_vault:media/movies/Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX',
      poster_url: '/src/assets/images/poster_desert_dunes_1798253939644.jpg',
      imdb_id: 'tt15239678',
      notes: 'Copied via rclone copy; seeding on SSD until 1.50x / 72h gate.',
      created_at: daysAgo(12),
      updated_at: daysAgo(1),
    },
    {
      title: 'Oppenheimer',
      media_type: 'movie',
      year: 2023,
      monitored: 1,
      quality_profile: '2160p UHD BluRay HDR',
      protocol_preference: 'usenet',
      status: 'downloading',
      seasons_count: 1,
      episodes_have: 0,
      episodes_total: 1,
      vault_path: null,
      poster_url: '/src/assets/images/poster_atomic_horizon_1798253940501.jpg',
      imdb_id: 'tt15398776',
      notes: 'Active in NZBGet queue via NZBGeek.',
      created_at: daysAgo(8),
      updated_at: daysAgo(0.1),
    },
    {
      title: 'Blade Runner 2049',
      media_type: 'movie',
      year: 2017,
      monitored: 1,
      quality_profile: '2160p UHD Remux',
      protocol_preference: 'any',
      status: 'available',
      seasons_count: 1,
      episodes_have: 1,
      episodes_total: 1,
      vault_path: 'the_vault:media/movies/Blade.Runner.2049.2017.2160p.UHD.Remux',
      poster_url: '/src/assets/images/poster_amber_megacity_1798253943270.jpg',
      imdb_id: 'tt1856101',
      notes: 'Archived in the_vault.',
      created_at: daysAgo(30),
      updated_at: daysAgo(14),
    },
    {
      title: 'Severance',
      media_type: 'tv',
      year: 2022,
      monitored: 1,
      quality_profile: '2160p WEB-DL Atmos DV',
      protocol_preference: 'usenet',
      status: 'continuing',
      seasons_count: 2,
      episodes_have: 13,
      episodes_total: 19,
      vault_path: 'the_vault:media/tv/Severance',
      poster_url: '/src/assets/images/poster_brutalist_office_1798253942931.jpg',
      imdb_id: 'tt11280740',
      notes: 'Auto-following Season 2 weekly releases via NZBGeek.',
      created_at: daysAgo(45),
      updated_at: daysAgo(0.2),
    },
    {
      title: 'Andor',
      media_type: 'tv',
      year: 2022,
      monitored: 1,
      quality_profile: '2160p WEB-DL Atmos',
      protocol_preference: 'any',
      status: 'continuing',
      seasons_count: 2,
      episodes_have: 13,
      episodes_total: 24,
      vault_path: 'the_vault:media/tv/Andor',
      poster_url: '/src/assets/images/poster_orbital_rebellion_1798253943727.jpg',
      imdb_id: 'tt9253284',
      notes: 'S02E01 copied to vault and awaiting seed cleanup sweep.',
      created_at: daysAgo(40),
      updated_at: daysAgo(0.5),
    },
    {
      title: 'The Bear',
      media_type: 'tv',
      year: 2022,
      monitored: 1,
      quality_profile: '1080p WEB-DL DDP5.1',
      protocol_preference: 'any',
      status: 'continuing',
      seasons_count: 3,
      episodes_have: 23,
      episodes_total: 28,
      vault_path: 'the_vault:media/tv/The.Bear',
      poster_url: '/src/assets/images/poster_chef_kitchen_1798253941945.jpg',
      imdb_id: 'tt14452776',
      notes: 'S03E06 failed PAR2 repair on Usenet; fallback to Torznab available.',
      created_at: daysAgo(25),
      updated_at: daysAgo(0.4),
    },
  ];

  const tx = db.transaction(() => {
    for (const entry of entries) {
      insertLib.run(entry);
    }
  });
  tx();
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    dbInstance = new Database(DB_PATH);
    ensureSchema(dbInstance);
    seedInitialDataIfEmpty(dbInstance);
    seedLibraryIfEmpty(dbInstance);
  }
  return dbInstance;
}

export function listQueue(filters?: {
  protocol?: DownloadProtocol | 'all';
  status?: QueueStatus | 'all';
  search?: string;
}): QueueItem[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};

  if (filters?.protocol && filters.protocol !== 'all') {
    clauses.push('protocol = @protocol');
    params.protocol = filters.protocol;
  }
  if (filters?.status && filters.status !== 'all') {
    clauses.push('status = @status');
    params.status = filters.status;
  }
  if (filters?.search && filters.search.trim().length > 0) {
    clauses.push('(title LIKE @search OR indexer_name LIKE @search OR COALESCE(client_id, \'\') LIKE @search)');
    params.search = `%${filters.search.trim()}%`;
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM queue ${where} ORDER BY datetime(updated_at) DESC, id DESC`)
    .all(params) as QueueItem[];
}

export function getQueueItem(id: number): QueueItem | undefined {
  const db = getDb();
  return db.prepare('SELECT * FROM queue WHERE id = ?').get(id) as QueueItem | undefined;
}

export function createQueueItem(input: {
  title: string;
  media_type: MediaType;
  indexer_name: string;
  release_guid: string;
  download_url: string;
  size_bytes: number;
  protocol: DownloadProtocol;
  client_id?: string | null;
  status?: QueueStatus;
  seed_status?: SeedStatus;
  progress?: number;
  local_path?: string | null;
  error_message?: string | null;
}): QueueItem {
  const db = getDb();
  const now = new Date().toISOString();
  const result = db
    .prepare(`
      INSERT INTO queue (
        title, media_type, indexer_name, release_guid, download_url, size_bytes,
        protocol, client_id, status, seed_status, seed_ratio, seed_time_seconds,
        progress, local_path, vault_path, rclone_command, retry_count, max_retries,
        error_message, created_at, updated_at
      ) VALUES (
        @title, @media_type, @indexer_name, @release_guid, @download_url, @size_bytes,
        @protocol, @client_id, @status, @seed_status, 0, 0,
        @progress, @local_path, NULL, NULL, 0, 3,
        @error_message, @created_at, @updated_at
      )
    `)
    .run({
      title: input.title,
      media_type: input.media_type,
      indexer_name: input.indexer_name,
      release_guid: input.release_guid,
      download_url: input.download_url,
      size_bytes: Math.max(0, Math.floor(input.size_bytes || 0)),
      protocol: input.protocol,
      client_id: input.client_id ?? null,
      status: input.status ?? 'queued',
      seed_status: input.seed_status ?? 'none',
      progress: input.progress ?? 0,
      local_path: input.local_path ?? null,
      error_message: input.error_message ?? null,
      created_at: now,
      updated_at: now,
    });

  return getQueueItem(Number(result.lastInsertRowid))!;
}

export function updateQueueItem(
  id: number,
  patch: Partial<
    Pick<
      QueueItem,
      | 'client_id'
      | 'status'
      | 'seed_status'
      | 'seed_ratio'
      | 'seed_time_seconds'
      | 'progress'
      | 'local_path'
      | 'vault_path'
      | 'rclone_command'
      | 'retry_count'
      | 'error_message'
    >
  >
): QueueItem | undefined {
  const db = getDb();
  const existing = getQueueItem(id);
  if (!existing) return undefined;

  const allowedKeys = [
    'client_id',
    'status',
    'seed_status',
    'seed_ratio',
    'seed_time_seconds',
    'progress',
    'local_path',
    'vault_path',
    'rclone_command',
    'retry_count',
    'error_message',
  ] as const;

  const assignments: string[] = ['updated_at = @updated_at'];
  const params: Record<string, unknown> = { id, updated_at: new Date().toISOString() };

  for (const key of allowedKeys) {
    if (key in patch) {
      assignments.push(`${key} = @${key}`);
      params[key] = patch[key] ?? null;
    }
  }

  db.prepare(`UPDATE queue SET ${assignments.join(', ')} WHERE id = @id`).run(params);
  return getQueueItem(id);
}

export function deleteQueueItem(id: number): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM queue WHERE id = ?').run(id);
  return res.changes > 0;
}

export function isReleaseBlocked(releaseGuid: string): boolean {
  const db = getDb();
  const row = db.prepare('SELECT id FROM blocklist WHERE release_guid = ?').get(releaseGuid);
  return Boolean(row);
}

export function getBlockedGuidSet(): Set<string> {
  const db = getDb();
  const rows = db.prepare('SELECT release_guid FROM blocklist').all() as Array<{
    release_guid: string;
  }>;
  return new Set(rows.map((r) => r.release_guid));
}

export function listBlocklist(): BlocklistItem[] {
  const db = getDb();
  return db
    .prepare('SELECT * FROM blocklist ORDER BY datetime(created_at) DESC, id DESC')
    .all() as BlocklistItem[];
}

export function addToBlocklist(input: {
  release_guid: string;
  title: string;
  protocol: DownloadProtocol;
  indexer_name: string;
  reason: string;
}): BlocklistItem {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO blocklist (release_guid, title, protocol, indexer_name, reason, created_at)
    VALUES (@release_guid, @title, @protocol, @indexer_name, @reason, @created_at)
    ON CONFLICT(release_guid) DO UPDATE SET
      reason = excluded.reason,
      created_at = excluded.created_at
  `).run({
    release_guid: input.release_guid,
    title: input.title,
    protocol: input.protocol,
    indexer_name: input.indexer_name,
    reason: input.reason,
    created_at: now,
  });

  return db
    .prepare('SELECT * FROM blocklist WHERE release_guid = ?')
    .get(input.release_guid) as BlocklistItem;
}

export function removeFromBlocklist(id: number): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM blocklist WHERE id = ?').run(id);
  return res.changes > 0;
}

export function logActivity(input: {
  queue_id?: number | null;
  level: 'info' | 'warn' | 'error';
  component: 'indexer' | 'nzbget' | 'qbittorrent' | 'mover' | 'queue';
  message: string;
}): ActivityLogItem {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare(`
      INSERT INTO activity_log (queue_id, level, component, message, created_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    .run(input.queue_id ?? null, input.level, input.component, input.message, now);

  return db
    .prepare('SELECT * FROM activity_log WHERE id = ?')
    .get(Number(res.lastInsertRowid)) as ActivityLogItem;
}

export function listRecentActivity(limit = 20): ActivityLogItem[] {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  return db
    .prepare('SELECT * FROM activity_log ORDER BY datetime(created_at) DESC, id DESC LIMIT ?')
    .all(safeLimit) as ActivityLogItem[];
}

export function getQueueStats() {
  const db = getDb();
  const stats = db
    .prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN protocol = 'usenet' THEN 1 ELSE 0 END) as usenet,
        SUM(CASE WHEN protocol = 'torrent' THEN 1 ELSE 0 END) as torrent,
        SUM(CASE WHEN status IN ('queued', 'downloading', 'moving', 'copying', 'retrying') THEN 1 ELSE 0 END) as downloading,
        SUM(CASE WHEN status = 'seeding' THEN 1 ELSE 0 END) as seeding,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM queue
    `)
    .get() as Record<string, number | null>;

  const blocklisted = (
    db.prepare('SELECT COUNT(*) as count FROM blocklist').get() as { count: number }
  ).count;

  return {
    total: Number(stats.total ?? 0),
    usenet: Number(stats.usenet ?? 0),
    torrent: Number(stats.torrent ?? 0),
    downloading: Number(stats.downloading ?? 0),
    seeding: Number(stats.seeding ?? 0),
    completed: Number(stats.completed ?? 0),
    failed: Number(stats.failed ?? 0),
    blocklisted,
  };
}

interface RawLibraryRow extends Omit<LibraryItem, 'monitored'> {
  monitored: number;
}

function hydrateLibraryRow(row: RawLibraryRow): LibraryItem {
  return {
    ...row,
    monitored: Boolean(row.monitored),
  };
}

export function listLibrary(filters?: {
  media_type?: LibraryMediaType | 'all';
  monitored?: 'all' | 'true' | 'false';
  search?: string;
}): LibraryItem[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};

  if (filters?.media_type && filters.media_type !== 'all') {
    clauses.push('media_type = @media_type');
    params.media_type = filters.media_type;
  }
  if (filters?.monitored === 'true') {
    clauses.push('monitored = 1');
  } else if (filters?.monitored === 'false') {
    clauses.push('monitored = 0');
  }
  if (filters?.search && filters.search.trim().length > 0) {
    clauses.push('(title LIKE @search OR COALESCE(imdb_id, \'\') LIKE @search OR quality_profile LIKE @search)');
    params.search = `%${filters.search.trim()}%`;
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM library ${where} ORDER BY monitored DESC, datetime(updated_at) DESC, title ASC`)
    .all(params) as RawLibraryRow[];

  const activeQueueRows = db
    .prepare(`SELECT title FROM queue WHERE status IN ('queued', 'downloading', 'moving', 'copying', 'seeding', 'retrying')`)
    .all() as Array<{ title: string }>;

  return rows.map((row) => {
    const normalizedNeedle = row.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const activeCount = activeQueueRows.filter((q) => {
      const hay = q.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
      return normalizedNeedle.length > 0 && hay.includes(normalizedNeedle);
    }).length;
    return {
      ...hydrateLibraryRow(row),
      active_queue_count: activeCount,
    };
  });
}

export function getLibraryItem(id: number): LibraryItem | undefined {
  const db = getDb();
  const row = db.prepare('SELECT * FROM library WHERE id = ?').get(id) as RawLibraryRow | undefined;
  return row ? hydrateLibraryRow(row) : undefined;
}

export function createLibraryItem(input: {
  title: string;
  media_type: LibraryMediaType;
  year: number;
  monitored?: boolean;
  quality_profile?: string;
  protocol_preference?: ProtocolPreference;
  status?: LibraryStatus;
  seasons_count?: number;
  episodes_have?: number;
  episodes_total?: number;
  vault_path?: string | null;
  poster_url?: string | null;
  imdb_id?: string | null;
  notes?: string | null;
}): LibraryItem {
  const db = getDb();
  const now = new Date().toISOString();
  const isMovie = input.media_type === 'movie';
  const result = db
    .prepare(`
      INSERT INTO library (
        title, media_type, year, monitored, quality_profile, protocol_preference,
        status, seasons_count, episodes_have, episodes_total, vault_path,
        poster_url, imdb_id, notes, created_at, updated_at
      ) VALUES (
        @title, @media_type, @year, @monitored, @quality_profile, @protocol_preference,
        @status, @seasons_count, @episodes_have, @episodes_total, @vault_path,
        @poster_url, @imdb_id, @notes, @created_at, @updated_at
      )
    `)
    .run({
      title: input.title,
      media_type: input.media_type,
      year: input.year,
      monitored: input.monitored === false ? 0 : 1,
      quality_profile: input.quality_profile || '2160p Remux / WEB-DL',
      protocol_preference: input.protocol_preference || 'any',
      status: input.status || (isMovie ? 'wanted' : 'continuing'),
      seasons_count: isMovie ? 1 : Math.max(1, Math.floor(input.seasons_count ?? 1)),
      episodes_have: Math.max(0, Math.floor(input.episodes_have ?? 0)),
      episodes_total: isMovie ? 1 : Math.max(0, Math.floor(input.episodes_total ?? 10)),
      vault_path: input.vault_path ?? null,
      poster_url: input.poster_url ?? null,
      imdb_id: input.imdb_id ?? null,
      notes: input.notes ?? null,
      created_at: now,
      updated_at: now,
    });

  return getLibraryItem(Number(result.lastInsertRowid))!;
}

export function updateLibraryItem(
  id: number,
  patch: Partial<
    Pick<
      LibraryItem,
      | 'monitored'
      | 'quality_profile'
      | 'protocol_preference'
      | 'status'
      | 'seasons_count'
      | 'episodes_have'
      | 'episodes_total'
      | 'vault_path'
      | 'notes'
    >
  >
): LibraryItem | undefined {
  const db = getDb();
  const existing = getLibraryItem(id);
  if (!existing) return undefined;

  const assignments: string[] = ['updated_at = @updated_at'];
  const params: Record<string, unknown> = { id, updated_at: new Date().toISOString() };

  if (patch.monitored !== undefined) {
    assignments.push('monitored = @monitored');
    params.monitored = patch.monitored ? 1 : 0;
  }
  if (patch.quality_profile !== undefined) {
    assignments.push('quality_profile = @quality_profile');
    params.quality_profile = patch.quality_profile;
  }
  if (patch.protocol_preference !== undefined) {
    assignments.push('protocol_preference = @protocol_preference');
    params.protocol_preference = patch.protocol_preference;
  }
  if (patch.status !== undefined) {
    assignments.push('status = @status');
    params.status = patch.status;
  }
  if (patch.seasons_count !== undefined) {
    assignments.push('seasons_count = @seasons_count');
    params.seasons_count = Math.max(1, Math.floor(patch.seasons_count));
  }
  if (patch.episodes_have !== undefined) {
    assignments.push('episodes_have = @episodes_have');
    params.episodes_have = Math.max(0, Math.floor(patch.episodes_have));
  }
  if (patch.episodes_total !== undefined) {
    assignments.push('episodes_total = @episodes_total');
    params.episodes_total = Math.max(0, Math.floor(patch.episodes_total));
  }
  if (patch.vault_path !== undefined) {
    assignments.push('vault_path = @vault_path');
    params.vault_path = patch.vault_path;
  }
  if (patch.notes !== undefined) {
    assignments.push('notes = @notes');
    params.notes = patch.notes;
  }

  db.prepare(`UPDATE library SET ${assignments.join(', ')} WHERE id = @id`).run(params);
  return getLibraryItem(id);
}

export function deleteLibraryItem(id: number): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM library WHERE id = ?').run(id);
  return res.changes > 0;
}

export function getLibraryStats() {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN media_type = 'movie' THEN 1 ELSE 0 END) as movies,
        SUM(CASE WHEN media_type = 'tv' THEN 1 ELSE 0 END) as series,
        SUM(CASE WHEN monitored = 1 THEN 1 ELSE 0 END) as monitored
      FROM library
    `)
    .get() as Record<string, number | null>;

  return {
    total: Number(row.total ?? 0),
    movies: Number(row.movies ?? 0),
    series: Number(row.series ?? 0),
    monitored: Number(row.monitored ?? 0),
  };
}

function normalizeMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function findQueueItemByClientId(
  protocol: DownloadProtocol,
  clientId: string
): QueueItem | undefined {
  const trimmed = clientId.trim();
  if (!trimmed) return undefined;
  const db = getDb();

  if (protocol === 'torrent') {
    return db
      .prepare(
        `SELECT * FROM queue WHERE protocol = 'torrent' AND LOWER(COALESCE(client_id, '')) = LOWER(?) ORDER BY datetime(updated_at) DESC, id DESC LIMIT 1`
      )
      .get(trimmed) as QueueItem | undefined;
  }

  return db
    .prepare(
      `SELECT * FROM queue WHERE protocol = 'usenet' AND client_id = ? ORDER BY datetime(updated_at) DESC, id DESC LIMIT 1`
    )
    .get(trimmed) as QueueItem | undefined;
}

export function findQueueItemByTitle(
  protocol: DownloadProtocol,
  title: string
): QueueItem | undefined {
  const trimmed = title.trim();
  if (!trimmed) return undefined;
  const db = getDb();

  const exact = db
    .prepare(
      `SELECT * FROM queue WHERE protocol = ? AND LOWER(title) = LOWER(?) AND status != 'blocked' ORDER BY datetime(updated_at) DESC, id DESC LIMIT 1`
    )
    .get(protocol, trimmed) as QueueItem | undefined;
  if (exact) return exact;

  const targetNorm = normalizeMatchText(trimmed);
  if (targetNorm.length < 4) return undefined;

  const recent = db
    .prepare(
      `SELECT * FROM queue WHERE protocol = ? AND status != 'blocked' ORDER BY datetime(updated_at) DESC, id DESC LIMIT 60`
    )
    .all(protocol) as QueueItem[];

  return recent.find((item) => {
    const itemNorm = normalizeMatchText(item.title);
    return itemNorm === targetNorm || (itemNorm.length >= 8 && (itemNorm.includes(targetNorm) || targetNorm.includes(itemNorm)));
  });
}

export function syncLibraryOnQueueCompletion(queueItem: QueueItem): LibraryItem | undefined {
  if (queueItem.media_type !== 'movie' && queueItem.media_type !== 'tv') {
    return undefined;
  }
  const normalizedQueue = normalizeMatchText(queueItem.title);
  if (!normalizedQueue) return undefined;

  const db = getDb();
  const candidates = db
    .prepare(`SELECT * FROM library WHERE media_type = ? ORDER BY LENGTH(title) DESC`)
    .all(queueItem.media_type) as RawLibraryRow[];

  const match = candidates.find((row) => {
    const needle = normalizeMatchText(row.title);
    return needle.length >= 2 && normalizedQueue.includes(needle);
  });

  if (!match) return undefined;

  const hydrated = hydrateLibraryRow(match);
  if (hydrated.media_type === 'movie') {
    return updateLibraryItem(hydrated.id, {
      status: queueItem.status === 'seeding' ? 'seeding' : 'available',
      episodes_have: 1,
      episodes_total: 1,
      vault_path: queueItem.vault_path ?? hydrated.vault_path,
    });
  }

  const nextHave =
    hydrated.episodes_total > 0
      ? Math.min(hydrated.episodes_total, hydrated.episodes_have + 1)
      : hydrated.episodes_have + 1;
  const nextStatus: LibraryStatus =
    hydrated.episodes_total > 0 && nextHave >= hydrated.episodes_total
      ? 'available'
      : hydrated.status === 'wanted' || hydrated.status === 'downloading'
        ? 'continuing'
        : hydrated.status;

  return updateLibraryItem(hydrated.id, {
    status: nextStatus,
    episodes_have: nextHave,
    vault_path: queueItem.vault_path ?? hydrated.vault_path,
  });
}

