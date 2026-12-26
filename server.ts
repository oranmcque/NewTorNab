import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  getConfigPath,
  getDefaultConfig,
  loadConfig,
  maskConfigSecrets,
  saveConfig,
} from './src/config.ts';
import {
  addToBlocklist,
  createLibraryItem,
  createQueueItem,
  deleteLibraryItem,
  deleteQueueItem,
  getDb,
  getLibraryItem,
  getLibraryStats,
  getQueueItem,
  getQueueStats,
  isReleaseBlocked,
  listBlocklist,
  listLibrary,
  listQueue,
  listRecentActivity,
  logActivity,
  removeFromBlocklist,
  updateLibraryItem,
  updateQueueItem,
} from './src/db.ts';
import { searchAllIndexers, testIndexerConnection } from './src/indexers.ts';
import {
  buildRcloneArgs,
  evaluateSeedingCleanup,
  runProtocolAwareTransfer,
} from './src/mover.ts';
import { NZBGetClient } from './src/nzbget.ts';
import { QBittorrentClient } from './src/qbittorrent.ts';
import type {
  DownloadProtocol,
  LibraryMediaType,
  LibraryStatus,
  MediaType,
  OverviewResponse,
  ProtocolPreference,
  QueueStatus,
} from './src/types.ts';
import { validateReleaseDownloadUrl } from './src/urlGuard.ts';

function parsePositiveId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function sanitizeLeafName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 140) || 'release';
}

function extractMagnetHash(url: string): string | null {
  const match = /btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i.exec(url);
  return match ? match[1].toLowerCase() : null;
}

async function createApp() {
  // Initialize database & config on startup
  getDb();
  loadConfig();

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // ── Overview ────────────────────────────────────────────────────────────────
  app.get('/api/overview', (_req, res) => {
    const config = loadConfig();
    const counts = getQueueStats();
    const activeNewznabIndexers = config.indexers.filter(
      (i) => i.enabled && i.protocol === 'newznab'
    ).length;
    const activeTorznabIndexers = config.indexers.filter(
      (i) => i.enabled && i.protocol === 'torznab'
    ).length;

    const payload: OverviewResponse = {
      counts,
      library: getLibraryStats(),
      protocols: {
        usenetEnabled: config.usenet.enabled,
        torrentEnabled: config.torrent.enabled,
        qbitEnabled: config.torrent.enabled && config.torrent.qbittorrent.enabled,
        activeNewznabIndexers,
        activeTorznabIndexers,
      },
      rclone: {
        remoteName: config.rclone.remoteName,
        remotePath: config.rclone.remotePath,
        dryRun: config.rclone.dryRun,
      },
      seedPolicy: {
        minSeedRatio: config.torrent.qbittorrent.minSeedRatio,
        minSeedTimeHours: config.torrent.qbittorrent.minSeedTimeHours,
        seedGateMode: config.torrent.qbittorrent.seedGateMode ?? 'all',
      },
      recentActivity: listRecentActivity(15),
    };

    res.json(payload);
  });

  // ── Unified Queue ───────────────────────────────────────────────────────────
  app.get('/api/queue', (req, res) => {
    const rawProtocol = typeof req.query.protocol === 'string' ? req.query.protocol : 'all';
    const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : '';

    const protocol: DownloadProtocol | 'all' =
      rawProtocol === 'usenet' || rawProtocol === 'torrent' ? rawProtocol : 'all';

    const validStatuses = new Set<QueueStatus>([
      'queued',
      'downloading',
      'moving',
      'copying',
      'seeding',
      'completed',
      'failed',
      'retrying',
      'blocked',
    ]);
    const status: QueueStatus | 'all' = validStatuses.has(rawStatus as QueueStatus)
      ? (rawStatus as QueueStatus)
      : 'all';

    const config = loadConfig();
    const items = listQueue({ protocol, status, search }).map((item) => {
      try {
        const preview = buildRcloneArgs(config, item);
        return {
          ...item,
          rclone_command: item.rclone_command || preview.commandPreview,
        };
      } catch {
        return item;
      }
    });

    res.json({ items });
  });

  app.post('/api/queue', async (req, res) => {
    try {
      const config = loadConfig();
      const body = req.body as Record<string, unknown>;

      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 240) : '';
      const rawUrl = typeof body.downloadUrl === 'string' ? body.downloadUrl.trim() : '';
      const protocol: DownloadProtocol = body.protocol === 'torrent' ? 'torrent' : 'usenet';
      const mediaType: MediaType =
        body.mediaType === 'tv' || body.mediaType === 'other' ? body.mediaType : 'movie';
      const indexerName =
        typeof body.indexerName === 'string' && body.indexerName.trim().length > 0
          ? body.indexerName.trim().slice(0, 120)
          : protocol === 'torrent'
            ? 'Manual Torrent'
            : 'Manual Usenet';
      const sizeBytes = Number(body.sizeBytes ?? 0);

      if (!title) {
        return res.status(400).json({ error: 'Release title is required.' });
      }
      if (!rawUrl) {
        return res.status(400).json({ error: 'Download URL or magnet link is required.' });
      }

      const safeUrl = validateReleaseDownloadUrl(rawUrl);

      if (protocol === 'usenet' && !config.usenet.enabled) {
        return res.status(409).json({
          error: 'Usenet protocol is disabled in ./data/config.json. Enable it before queuing NZB jobs.',
        });
      }
      if (protocol === 'torrent' && (!config.torrent.enabled || !config.torrent.qbittorrent.enabled)) {
        return res.status(409).json({
          error:
            'Torrent / qBittorrent pipeline is disabled in ./data/config.json. Enable it before queuing torrent jobs.',
        });
      }

      const infoHash =
        (typeof body.infoHash === 'string' && body.infoHash.trim()) ||
        extractMagnetHash(safeUrl) ||
        undefined;

      const releaseGuid =
        typeof body.releaseGuid === 'string' && body.releaseGuid.trim().length > 0
          ? body.releaseGuid.trim().slice(0, 200)
          : infoHash ||
            `${protocol}-${crypto.createHash('sha1').update(`${title}:${safeUrl}`).digest('hex').slice(0, 16)}`;

      if (isReleaseBlocked(releaseGuid)) {
        return res.status(409).json({
          error: 'This release GUID is on the unified blocklist and cannot be queued.',
        });
      }

      const stagingBase = config.rclone.localStagingDir || './data/staging';
      const stagingSubdir = protocol === 'torrent' ? 'torrents' : 'usenet';
      const localPath = path.posix.join(stagingBase, stagingSubdir, sanitizeLeafName(title));

      let clientId: string | null = infoHash ?? null;
      let status: QueueStatus = 'queued';
      let dispatchNote = '';

      if (protocol === 'usenet') {
        const nzbget = new NZBGetClient(config.usenet.nzbget);
        try {
          const appended = await nzbget.appendNzb(title, safeUrl, config.usenet.nzbget.category);
          clientId = String(appended.nzbId);
          status = 'downloading';
          dispatchNote = `Dispatched to NZBGet (NZBID #${appended.nzbId}).`;
        } catch (err) {
          clientId = `staged-${crypto.randomInt(1000, 9999)}`;
          status = 'queued';
          dispatchNote = `Queued locally; NZBGet daemon unreachable (${err instanceof Error ? err.message : 'offline'}).`;
        }
      } else {
        const qbit = new QBittorrentClient(config.torrent.qbittorrent);
        try {
          const added = await qbit.addTorrent(
            safeUrl,
            path.resolve(process.cwd(), stagingBase, 'torrents'),
            config.torrent.qbittorrent.category
          );
          clientId = added.infoHash || infoHash || crypto.createHash('sha1').update(safeUrl).digest('hex');
          status = 'downloading';
          dispatchNote = `Dispatched to qBittorrent (hash ${clientId.slice(0, 12)}).`;
        } catch (err) {
          clientId = infoHash || crypto.createHash('sha1').update(safeUrl).digest('hex');
          status = 'queued';
          dispatchNote = `Queued locally; qBittorrent daemon unreachable (${err instanceof Error ? err.message : 'offline'}).`;
        }
      }

      const item = createQueueItem({
        title,
        media_type: mediaType,
        indexer_name: indexerName,
        release_guid: releaseGuid,
        download_url: safeUrl,
        size_bytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
        protocol,
        client_id: clientId,
        status,
        seed_status: 'none',
        progress: status === 'downloading' ? 5 : 0,
        local_path: localPath,
        error_message: null,
      });

      const preview = buildRcloneArgs(config, item);
      const updated = updateQueueItem(item.id, { rclone_command: preview.commandPreview }) ?? item;

      logActivity({
        queue_id: updated.id,
        level: 'info',
        component: protocol === 'torrent' ? 'qbittorrent' : 'nzbget',
        message: `Queued "${title}" via ${indexerName}. ${dispatchNote}`,
      });

      return res.status(201).json({ item: updated, message: dispatchNote });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to queue release.',
      });
    }
  });

  app.post('/api/queue/:id/transfer', async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid queue ID.' });

    try {
      const result = await runProtocolAwareTransfer(id);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Transfer failed.',
      });
    }
  });

  app.post('/api/queue/:id/seed-update', async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid queue ID.' });

    const item = getQueueItem(id);
    if (!item) return res.status(404).json({ error: 'Queue item not found.' });
    if (item.protocol !== 'torrent') {
      return res.status(400).json({ error: 'Seeding lifecycle applies only to torrent jobs.' });
    }

    const body = req.body as Record<string, unknown>;
    const ratioDelta = Number(body.ratioDelta ?? 0);
    const hoursDelta = Number(body.hoursDelta ?? 0);

    if (
      (Number.isFinite(ratioDelta) && ratioDelta !== 0) ||
      (Number.isFinite(hoursDelta) && hoursDelta !== 0)
    ) {
      const nextRatio = Math.max(0, Number((item.seed_ratio + ratioDelta).toFixed(2)));
      const nextSeconds = Math.max(0, Math.round(item.seed_time_seconds + hoursDelta * 3600));
      updateQueueItem(id, {
        seed_ratio: nextRatio,
        seed_time_seconds: nextSeconds,
      });
    }

    const sweep = await evaluateSeedingCleanup(id);
    const updated = getQueueItem(id);
    return res.json({ item: updated, sweep });
  });

  app.post('/api/queue/:id/retry', async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid queue ID.' });

    const item = getQueueItem(id);
    if (!item) return res.status(404).json({ error: 'Queue item not found.' });
    if (item.retry_count >= item.max_retries) {
      return res.status(409).json({
        error: `Retry limit reached (${item.retry_count}/${item.max_retries}). Consider adding to blocklist.`,
      });
    }

    const config = loadConfig();
    const nextRetry = item.retry_count + 1;
    let status: QueueStatus = 'retrying';
    let clientId = item.client_id;
    let note = '';

    if (item.protocol === 'usenet') {
      const nzbget = new NZBGetClient(config.usenet.nzbget);
      try {
        const appended = await nzbget.appendNzb(
          item.title,
          item.download_url,
          config.usenet.nzbget.category
        );
        clientId = String(appended.nzbId);
        status = 'downloading';
        note = `Re-submitted to NZBGet (NZBID #${appended.nzbId}).`;
      } catch (err) {
        status = 'queued';
        note = `Retry #${nextRetry} queued locally (${err instanceof Error ? err.message : 'NZBGet offline'}).`;
      }
    } else {
      const qbit = new QBittorrentClient(config.torrent.qbittorrent);
      try {
        const added = await qbit.addTorrent(
          item.download_url,
          path.resolve(process.cwd(), config.rclone.localStagingDir || './data/staging', 'torrents'),
          config.torrent.qbittorrent.category
        );
        clientId = added.infoHash || item.client_id;
        status = 'downloading';
        note = `Re-submitted to qBittorrent.`;
      } catch (err) {
        status = 'queued';
        note = `Retry #${nextRetry} queued locally (${err instanceof Error ? err.message : 'qBittorrent offline'}).`;
      }
    }

    const updated = updateQueueItem(id, {
      status,
      client_id: clientId,
      retry_count: nextRetry,
      progress: status === 'downloading' ? 5 : 0,
      error_message: null,
    });

    logActivity({
      queue_id: id,
      level: 'info',
      component: 'queue',
      message: `Retry #${nextRetry} initiated for "${item.title}" (${item.protocol}). ${note}`,
    });

    return res.json({ item: updated, message: note });
  });

  app.post('/api/queue/:id/blocklist', async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid queue ID.' });

    const item = getQueueItem(id);
    if (!item) return res.status(404).json({ error: 'Queue item not found.' });

    const body = req.body as Record<string, unknown>;
    const reason =
      typeof body.reason === 'string' && body.reason.trim().length > 0
        ? body.reason.trim().slice(0, 240)
        : 'Manually blocklisted from unified queue';

    const config = loadConfig();

    // Best-effort removal from active download client
    if (item.protocol === 'torrent' && item.client_id && config.torrent.qbittorrent.enabled) {
      try {
        const qbit = new QBittorrentClient(config.torrent.qbittorrent);
        await qbit.removeTorrent(item.client_id, true);
      } catch {
        // Ignore if client is offline
      }
    } else if (item.protocol === 'usenet' && item.client_id && /^\d+$/.test(item.client_id)) {
      try {
        const nzbget = new NZBGetClient(config.usenet.nzbget);
        await nzbget.removeNzb(Number(item.client_id));
      } catch {
        // Ignore if client is offline
      }
    }

    const entry = addToBlocklist({
      release_guid: item.release_guid,
      title: item.title,
      protocol: item.protocol,
      indexer_name: item.indexer_name,
      reason,
    });

    const updated = updateQueueItem(id, {
      status: 'blocked',
      error_message: `Blocklisted: ${reason}`,
    });

    logActivity({
      queue_id: id,
      level: 'warn',
      component: 'queue',
      message: `Added "${item.title}" (${item.protocol}) to unified blocklist: ${reason}`,
    });

    return res.json({ item: updated, blocklistEntry: entry });
  });

  app.delete('/api/queue/:id', (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid queue ID.' });

    const deleted = deleteQueueItem(id);
    if (!deleted) return res.status(404).json({ error: 'Queue item not found.' });
    return res.json({ ok: true });
  });

  // ── Followed Media Library (Movies & Series) ───────────────────────────────
  app.get('/api/library', (req, res) => {
    const rawType = typeof req.query.media_type === 'string' ? req.query.media_type : 'all';
    const rawMonitored = typeof req.query.monitored === 'string' ? req.query.monitored : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : '';

    const media_type: LibraryMediaType | 'all' =
      rawType === 'movie' || rawType === 'tv' ? rawType : 'all';
    const monitored: 'all' | 'true' | 'false' =
      rawMonitored === 'true' || rawMonitored === 'false' ? rawMonitored : 'all';

    res.json({ items: listLibrary({ media_type, monitored, search }) });
  });

  app.post('/api/library', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 180) : '';
    const mediaType: LibraryMediaType = body.media_type === 'tv' ? 'tv' : 'movie';
    const yearNum = Number(body.year);
    const year =
      Number.isFinite(yearNum) && yearNum >= 1900 && yearNum <= 2100
        ? Math.floor(yearNum)
        : new Date().getFullYear();
    const qualityProfile =
      typeof body.quality_profile === 'string' && body.quality_profile.trim().length > 0
        ? body.quality_profile.trim().slice(0, 80)
        : '2160p Remux / WEB-DL';
    const protocolPreference: ProtocolPreference =
      body.protocol_preference === 'usenet' || body.protocol_preference === 'torrent'
        ? body.protocol_preference
        : 'any';
    const monitored = body.monitored !== undefined ? Boolean(body.monitored) : true;
    const seasonsCount = Number(body.seasons_count ?? 1);
    const episodesHave = Number(body.episodes_have ?? 0);
    const episodesTotal = Number(body.episodes_total ?? (mediaType === 'tv' ? 10 : 1));
    const imdbId =
      typeof body.imdb_id === 'string' && /^tt\d{5,12}$/i.test(body.imdb_id.trim())
        ? body.imdb_id.trim()
        : null;
    const notes =
      typeof body.notes === 'string' && body.notes.trim().length > 0
        ? body.notes.trim().slice(0, 240)
        : null;

    if (!title) {
      return res.status(400).json({ error: 'Title is required.' });
    }

    const item = createLibraryItem({
      title,
      media_type: mediaType,
      year,
      monitored,
      quality_profile: qualityProfile,
      protocol_preference: protocolPreference,
      seasons_count: Number.isFinite(seasonsCount) ? seasonsCount : 1,
      episodes_have: Number.isFinite(episodesHave) ? episodesHave : 0,
      episodes_total: Number.isFinite(episodesTotal) ? episodesTotal : mediaType === 'tv' ? 10 : 1,
      imdb_id: imdbId,
      notes,
    });

    logActivity({
      level: 'info',
      component: 'queue',
      message: `Added ${mediaType === 'tv' ? 'series' : 'movie'} "${item.title}" (${item.year}) to followed library (${item.quality_profile}).`,
    });

    return res.status(201).json({ item });
  });

  app.patch('/api/library/:id', (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid library ID.' });

    const existing = getLibraryItem(id);
    if (!existing) return res.status(404).json({ error: 'Library entry not found.' });

    const body = req.body as Record<string, unknown>;
    const patch: Parameters<typeof updateLibraryItem>[1] = {};

    if (typeof body.monitored === 'boolean') {
      patch.monitored = body.monitored;
    }
    if (typeof body.quality_profile === 'string' && body.quality_profile.trim().length > 0) {
      patch.quality_profile = body.quality_profile.trim().slice(0, 80);
    }
    if (
      body.protocol_preference === 'any' ||
      body.protocol_preference === 'usenet' ||
      body.protocol_preference === 'torrent'
    ) {
      patch.protocol_preference = body.protocol_preference;
    }
    const validStatuses = new Set<LibraryStatus>([
      'available',
      'downloading',
      'seeding',
      'wanted',
      'continuing',
      'ended',
    ]);
    if (typeof body.status === 'string' && validStatuses.has(body.status as LibraryStatus)) {
      patch.status = body.status as LibraryStatus;
    }
    if (body.episodes_have !== undefined && Number.isFinite(Number(body.episodes_have))) {
      patch.episodes_have = Number(body.episodes_have);
    }
    if (body.episodes_total !== undefined && Number.isFinite(Number(body.episodes_total))) {
      patch.episodes_total = Number(body.episodes_total);
    }
    if (body.seasons_count !== undefined && Number.isFinite(Number(body.seasons_count))) {
      patch.seasons_count = Number(body.seasons_count);
    }
    if (typeof body.notes === 'string') {
      patch.notes = body.notes.trim().slice(0, 240) || null;
    }

    const updated = updateLibraryItem(id, patch);
    return res.json({ item: updated });
  });

  app.delete('/api/library/:id', (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid library ID.' });

    const existing = getLibraryItem(id);
    if (!existing) return res.status(404).json({ error: 'Library entry not found.' });

    deleteLibraryItem(id);
    logActivity({
      level: 'info',
      component: 'queue',
      message: `Unfollowed "${existing.title}" (${existing.year}) from library.`,
    });
    return res.json({ ok: true });
  });

  // ── Multi-Protocol Indexer Search ───────────────────────────────────────────
  app.get('/api/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rawType = typeof req.query.type === 'string' ? req.query.type : 'search';
    const type =
      rawType === 'tvsearch' || rawType === 'movie' ? rawType : 'search';
    const season = typeof req.query.season === 'string' ? req.query.season : undefined;
    const ep = typeof req.query.ep === 'string' ? req.query.ep : undefined;
    const rawProtocol = typeof req.query.protocol === 'string' ? req.query.protocol : 'all';
    const protocolFilter: 'all' | DownloadProtocol =
      rawProtocol === 'usenet' || rawProtocol === 'torrent' ? rawProtocol : 'all';

    const config = loadConfig();
    const response = await searchAllIndexers(config, {
      query: q,
      type,
      season,
      ep,
      protocolFilter,
      limitPerIndexer: 40,
    });

    logActivity({
      level: 'info',
      component: 'indexer',
      message: `Searched ${response.indexerStatus.filter((s) => s.status !== 'skipped').length} indexer(s) for "${q || '*'}" (t=${type}); ${response.results.length} release(s) returned.`,
    });

    return res.json(response);
  });

  // ── Seeding Cleanup Sweep ───────────────────────────────────────────────────
  app.post('/api/mover/sweep', async (_req, res) => {
    const sweep = await evaluateSeedingCleanup();
    return res.json(sweep);
  });

  // ── Blocklist ───────────────────────────────────────────────────────────────
  app.get('/api/blocklist', (_req, res) => {
    res.json({ items: listBlocklist() });
  });

  app.delete('/api/blocklist/:id', (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid blocklist ID.' });

    const removed = removeFromBlocklist(id);
    if (!removed) return res.status(404).json({ error: 'Blocklist entry not found.' });
    return res.json({ ok: true });
  });

  // ── Configuration (./data/config.json) ──────────────────────────────────────
  app.get('/api/config', (_req, res) => {
    const config = loadConfig();
    res.json({
      config: maskConfigSecrets(config),
      configPath: './data/config.json',
      resolvedPath: path.basename(getConfigPath()),
      exampleConfig: maskConfigSecrets(getDefaultConfig()),
    });
  });

  app.put('/api/config', (req, res) => {
    try {
      const saved = saveConfig(req.body);
      logActivity({
        level: 'info',
        component: 'queue',
        message: `Updated ./data/config.json (Usenet: ${saved.usenet.enabled ? 'on' : 'off'}, Torrent: ${saved.torrent.enabled ? 'on' : 'off'}, Indexers: ${saved.indexers.filter((i) => i.enabled).length}/${saved.indexers.length} active).`,
      });
      return res.json({
        config: maskConfigSecrets(saved),
        message: 'Saved to ./data/config.json',
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid configuration payload.',
      });
    }
  });

  // ── Live Connection Tests ───────────────────────────────────────────────────
  app.post('/api/clients/test', async (req, res) => {
    const config = loadConfig();
    const body = req.body as Record<string, unknown>;
    const target = body.target;

    if (target === 'nzbget') {
      const client = new NZBGetClient(config.usenet.nzbget);
      const result = await client.testConnection();
      return res.json(result);
    }

    if (target === 'qbittorrent') {
      const client = new QBittorrentClient(config.torrent.qbittorrent);
      const result = await client.testConnection();
      return res.json(result);
    }

    if (target === 'indexer' && typeof body.indexerId === 'string') {
      const idx = config.indexers.find((i) => i.id === body.indexerId);
      if (!idx) {
        return res.status(404).json({ ok: false, message: 'Indexer not found in config.json.' });
      }
      const result = await testIndexerConnection(idx);
      return res.json(result);
    }

    return res.status(400).json({ ok: false, message: 'Unknown test target.' });
  });

  // ── Vite Dev Middleware / Static Production Assets ──────────────────────────
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Vault Engine listening on http://0.0.0.0:${port}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start Vault Engine server:', err);
  process.exit(1);
});
