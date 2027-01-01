import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  browseCatalog,
  getCatalogDetails,
  searchCatalog,
} from './src/catalog.ts';
import {
  getConfigPath,
  getDefaultConfig,
  loadConfig,
  maskConfigSecrets,
  saveConfig,
  SECRET_MASK,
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
import {
  clearDiscoverCache,
  getDiscoverFeed,
  lookupItemTrailer,
  testExternalApi,
} from './src/discover.ts';
import {
  attachIndexerAuthToDownloadUrl,
  searchAllIndexers,
  stripSecretParamsFromUrl,
  testIndexerConnection,
} from './src/indexers.ts';
import {
  classifyReleaseCategory,
  targetCategoryToMediaType,
  type ClassifySearchType,
} from './src/lib/classifyRelease.ts';
import {
  validateDownloadLink,
  validateTorrentLink,
} from './src/linkValidator.ts';
import {
  buildRcloneArgs,
  evaluateSeedingCleanup,
  runProtocolAwareTransfer,
} from './src/mover.ts';
import {
  NZBGetClient,
  NzbFetchValidationError,
  NzbGetRpcError,
} from './src/nzbget.ts';
import { QBittorrentClient } from './src/qbittorrent.ts';
import type {
  DownloadProtocol,
  ExternalApisConfig,
  LibraryMediaType,
  LibraryStatus,
  MediaType,
  OverviewResponse,
  ProtocolPreference,
  QueueStatus,
} from './src/types.ts';
import { validateReleaseDownloadUrl } from './src/urlGuard.ts';
import {
  buildNzbgetWebhookScript,
  buildQbitWebhookScript,
  handleNzbgetCompletion,
  handleQbittorrentCompletion,
  isWebhookEnvSecretActive,
  verifyWebhookRequest,
} from './src/webhooks.ts';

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
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));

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
      const requestedMediaType: MediaType | undefined =
        body.mediaType === 'tv' || body.mediaType === 'movie' || body.mediaType === 'other'
          ? body.mediaType
          : undefined;
      const indexerCategory =
        typeof body.category === 'string' && body.category.trim().length > 0
          ? body.category.trim().slice(0, 120)
          : undefined;
      const searchType: ClassifySearchType | undefined =
        body.searchType === 'tvsearch' || body.searchType === 'movie' || body.searchType === 'search'
          ? body.searchType
          : undefined;
      const targetCategory = classifyReleaseCategory({
        category: indexerCategory,
        title,
        searchType,
        fallbackMediaType: requestedMediaType,
      });
      const mediaType: MediaType = targetCategoryToMediaType(targetCategory);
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

      const indexerId =
        typeof body.indexerId === 'string' && body.indexerId.trim().length > 0
          ? body.indexerId.trim().slice(0, 120)
          : undefined;

      const safeUrl = validateReleaseDownloadUrl(rawUrl);
      const sanitizedUrl = stripSecretParamsFromUrl(safeUrl);
      const dispatchUrl = attachIndexerAuthToDownloadUrl(
        safeUrl,
        config,
        indexerId,
        indexerName
      );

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
        extractMagnetHash(sanitizedUrl) ||
        undefined;

      const releaseGuid =
        typeof body.releaseGuid === 'string' && body.releaseGuid.trim().length > 0
          ? stripSecretParamsFromUrl(body.releaseGuid.trim().slice(0, 200))
          : infoHash ||
            `${protocol}-${crypto.createHash('sha1').update(`${title}:${sanitizedUrl}`).digest('hex').slice(0, 16)}`;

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
      let resolvedSizeBytes = Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0;

      if (protocol === 'usenet') {
        const nzbget = new NZBGetClient(config.usenet.nzbget);
        const category = targetCategory;

        try {
          const appended = await nzbget.appendNzb(title, dispatchUrl, {
            mediaType,
            category,
            dupeMode: 'SCORE',
          });
          if (appended.meta.estimatedBytes > 0 && resolvedSizeBytes === 0) {
            resolvedSizeBytes = appended.meta.estimatedBytes;
          }
          const mb = (appended.meta.estimatedBytes / (1024 * 1024)).toFixed(1);
          clientId = String(appended.nzbId);
          status = 'downloading';
          const videoSortTag = appended.videoSortScript
            ? ` · VideoSort (${appended.videoSortScript})`
            : '';
          dispatchNote = `Dispatched ${appended.filename} to NZBGet [${appended.category}${videoSortTag}] (NZBID #${appended.nzbId} · ${appended.meta.fileCount} files, ${appended.meta.segmentCount} segments, ~${mb} MB).`;
        } catch (err) {
          if (err instanceof NzbFetchValidationError) {
            logActivity({
              level: 'warn',
              component: 'nzbget',
              message: `Rejected NZB "${title}": ${err.message}`,
            });
            return res.status(422).json({
              error: err.message,
              httpStatus: err.httpStatus,
              meta: err.meta,
            });
          }

          const validatedMeta = err instanceof NzbGetRpcError ? err.meta : undefined;
          if (validatedMeta && validatedMeta.estimatedBytes > 0 && resolvedSizeBytes === 0) {
            resolvedSizeBytes = validatedMeta.estimatedBytes;
          }
          const mb = validatedMeta
            ? (validatedMeta.estimatedBytes / (1024 * 1024)).toFixed(1)
            : '0.0';
          clientId = `staged-${crypto.randomInt(1000, 9999)}`;
          status = 'queued';
          dispatchNote = `Validated NZB [${category}] (${validatedMeta?.fileCount ?? 0} files, ${validatedMeta?.segmentCount ?? 0} segments, ~${mb} MB); queued locally (${err instanceof Error ? err.message : 'NZBGet RPC unreachable'}).`;
        }
      } else {
        const torrentCheck = await validateTorrentLink(dispatchUrl);
        if (!torrentCheck.valid) {
          logActivity({
            level: 'warn',
            component: 'qbittorrent',
            message: `Rejected torrent "${title}": ${torrentCheck.reason ?? 'Invalid torrent/magnet link'}`,
          });
          return res.status(422).json({
            error: torrentCheck.reason ?? 'Invalid torrent or magnet download link.',
            status: 'INVALID_TORRENT',
          });
        }

        const qbit = new QBittorrentClient(config.torrent.qbittorrent);
        try {
          const added = await qbit.addTorrent(
            dispatchUrl,
            path.resolve(process.cwd(), stagingBase, 'torrents'),
            config.torrent.qbittorrent.category
          );
          clientId =
            added.infoHash ||
            torrentCheck.infoHash ||
            infoHash ||
            crypto.createHash('sha1').update(sanitizedUrl).digest('hex');
          status = 'downloading';
          dispatchNote = `Validated & dispatched to qBittorrent (hash ${clientId.slice(0, 12)}).`;
        } catch (err) {
          clientId =
            torrentCheck.infoHash ||
            infoHash ||
            crypto.createHash('sha1').update(sanitizedUrl).digest('hex');
          status = 'queued';
          dispatchNote = `Validated ${torrentCheck.kind === 'magnet' ? 'magnet URI' : '.torrent payload'}; queued locally (${err instanceof Error ? err.message : 'qBittorrent offline'}).`;
        }
      }

      const item = createQueueItem({
        title,
        media_type: mediaType,
        indexer_name: indexerName,
        release_guid: releaseGuid,
        download_url: sanitizedUrl,
        size_bytes: resolvedSizeBytes,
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

    const retryDispatchUrl = attachIndexerAuthToDownloadUrl(
      item.download_url,
      config,
      undefined,
      item.indexer_name
    );

    if (item.protocol === 'usenet') {
      const nzbget = new NZBGetClient(config.usenet.nzbget);
      const category = classifyReleaseCategory({
        title: item.title,
        fallbackMediaType: item.media_type,
      });
      const resolvedMediaType = targetCategoryToMediaType(category);

      try {
        const appended = await nzbget.appendNzb(item.title, retryDispatchUrl, {
          mediaType: resolvedMediaType,
          category,
          dupeMode: 'FORCE',
          isRetry: true,
        });
        const mb = (appended.meta.estimatedBytes / (1024 * 1024)).toFixed(1);
        clientId = String(appended.nzbId);
        status = 'downloading';
        const videoSortTag = appended.videoSortScript
          ? ` · VideoSort (${appended.videoSortScript})`
          : '';
        note = `Re-submitted ${appended.filename} to NZBGet [${appended.category}, FORCE${videoSortTag}] (NZBID #${appended.nzbId} · ${appended.meta.fileCount} files, ~${mb} MB).`;
      } catch (err) {
        if (err instanceof NzbFetchValidationError) {
          return res.status(422).json({
            error: `Retry validation failed: ${err.message}`,
            httpStatus: err.httpStatus,
            meta: err.meta,
          });
        }
        status = 'queued';
        note = `Retry #${nextRetry} validated NZB [${category}] queued locally (${err instanceof Error ? err.message : 'NZBGet RPC unreachable'}).`;
      }
    } else {
      const qbit = new QBittorrentClient(config.torrent.qbittorrent);
      try {
        const added = await qbit.addTorrent(
          retryDispatchUrl,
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
    let posterUrl: string | null = null;
    if (typeof body.poster_url === 'string' && body.poster_url.trim().length > 0) {
      const candidate = body.poster_url.trim();
      if (candidate.startsWith('/')) {
        posterUrl = candidate.slice(0, 400);
      } else {
        try {
          const parsed = new URL(candidate);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            posterUrl = parsed.toString().slice(0, 500);
          }
        } catch {
          posterUrl = null;
        }
      }
    }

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
      poster_url: posterUrl,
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
    try {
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
    } catch (err) {
      const message =
        err instanceof Error && err.message.trim().length > 0
          ? err.message.trim()
          : 'Indexer search failed unexpectedly.';
      return res.status(500).json({ error: message });
    }
  });

  // ── Download Link Pre-Flight Validator (NZB XML + Torrent/Magnet) ───────────
  app.post('/api/validate-link', async (req, res) => {
    try {
      const config = loadConfig();
      const body = req.body as Record<string, unknown>;
      const rawUrl = typeof body.downloadUrl === 'string' ? body.downloadUrl.trim() : '';
      const protocol: DownloadProtocol = body.protocol === 'torrent' ? 'torrent' : 'usenet';
      const indexerId =
        typeof body.indexerId === 'string' && body.indexerId.trim().length > 0
          ? body.indexerId.trim().slice(0, 120)
          : undefined;
      const indexerName =
        typeof body.indexerName === 'string' && body.indexerName.trim().length > 0
          ? body.indexerName.trim().slice(0, 120)
          : undefined;

      if (!rawUrl) {
        return res.status(400).json({
          valid: false,
          protocol,
          status: protocol === 'torrent' ? 'INVALID_TORRENT' : 'FETCH_FAILED',
          reason: 'Download URL or magnet URI is required.',
          checkedAt: new Date().toISOString(),
        });
      }

      const safeUrl = validateReleaseDownloadUrl(rawUrl);
      const authUrl = attachIndexerAuthToDownloadUrl(safeUrl, config, indexerId, indexerName);
      const result = await validateDownloadLink(authUrl, protocol);
      return res.json(result);
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim().length > 0
          ? err.message.trim()
          : 'Download link validation failed.';
      return res.status(400).json({
        valid: false,
        protocol: 'usenet',
        status: 'FETCH_FAILED',
        reason: msg,
        checkedAt: new Date().toISOString(),
      });
    }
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

  // ── Discover, Upcoming Calendar & Trailers ─────────────────────────────────
  app.get('/api/discover', async (req, res) => {
    try {
      const config = loadConfig();
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const feed = await getDiscoverFeed(config, { forceRefresh });
      return res.json(feed);
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error && err.message.trim()
            ? err.message.trim()
            : 'Unable to load discovery feed.',
      });
    }
  });

  app.get('/api/discover/trailer', async (req, res) => {
    try {
      const config = loadConfig();
      const title = typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 180) : '';
      const mediaType: 'movie' | 'tv' = req.query.mediaType === 'tv' ? 'tv' : 'movie';
      const rawTmdbId = typeof req.query.tmdbId === 'string' ? parsePositiveId(req.query.tmdbId) : null;

      if (!title && !rawTmdbId) {
        return res.status(400).json({ ok: false, message: 'Title or TMDB ID is required.' });
      }

      const result = await lookupItemTrailer(config, {
        title,
        mediaType,
        tmdbId: rawTmdbId ?? undefined,
      });
      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error && err.message.trim() ? err.message.trim() : 'Trailer lookup failed.',
      });
    }
  });

  // ── Live Catalog Explore, Search & Show Details (TVmaze / TMDB / Apple TV) ──
  app.get('/api/catalog/search', async (req, res) => {
    try {
      const config = loadConfig();
      const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 140) : '';
      const rawType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : 'all';
      const type: 'all' | 'tv' | 'movie' =
        rawType === 'tv' || rawType === 'movie' ? rawType : 'all';
      const result = await searchCatalog(config, { query, type });
      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error && err.message.trim() ? err.message.trim() : 'Catalog search failed.',
      });
    }
  });

  app.get('/api/catalog/browse', async (req, res) => {
    try {
      const config = loadConfig();
      const rawCat = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'trending';
      const category: 'trending' | 'popular' | 'top_rated' =
        rawCat === 'popular' || rawCat === 'top_rated' ? rawCat : 'trending';
      const rawType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : 'tv';
      const type: 'all' | 'tv' | 'movie' =
        rawType === 'movie' || rawType === 'all' ? rawType : 'tv';
      const result = await browseCatalog(config, { category, type });
      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error && err.message.trim() ? err.message.trim() : 'Catalog browse failed.',
      });
    }
  });

  app.get('/api/catalog/details', async (req, res) => {
    try {
      const config = loadConfig();
      const title = typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 180) : '';
      const mediaType: 'movie' | 'tv' = req.query.mediaType === 'movie' ? 'movie' : 'tv';
      const tvmazeId =
        typeof req.query.tvmazeId === 'string' ? parsePositiveId(req.query.tvmazeId) ?? undefined : undefined;
      const tmdbId =
        typeof req.query.tmdbId === 'string' ? parsePositiveId(req.query.tmdbId) ?? undefined : undefined;

      if (!title && !tvmazeId && !tmdbId) {
        return res.status(400).json({ error: 'Title, tvmazeId, or tmdbId is required.' });
      }

      const result = await getCatalogDetails(config, { title, mediaType, tvmazeId, tmdbId });
      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error && err.message.trim() ? err.message.trim() : 'Unable to load show details.',
      });
    }
  });

  app.post('/api/apis/test', async (req, res) => {
    const config = loadConfig();
    const body = req.body as Record<string, unknown>;
    const provider = body.provider as keyof ExternalApisConfig | undefined;
    const validProviders = new Set<keyof ExternalApisConfig>([
      'tvmaze',
      'tmdb',
      'watchmode',
      'trakt',
      'omdb',
      'moviegasm',
    ]);

    if (!provider || !validProviders.has(provider)) {
      return res.status(400).json({ ok: false, message: 'Unknown external API provider.' });
    }

    const draft = (body.draft as Record<string, unknown> | undefined) ?? {};
    const merged: ExternalApisConfig = {
      tvmaze: {
        ...config.apis.tvmaze,
        ...(provider === 'tvmaze'
          ? {
              baseUrl:
                typeof draft.baseUrl === 'string' && draft.baseUrl.trim()
                  ? draft.baseUrl.trim()
                  : config.apis.tvmaze.baseUrl,
              country:
                typeof draft.country === 'string' && /^[A-Za-z]{2}$/.test(draft.country.trim())
                  ? draft.country.trim().toUpperCase()
                  : config.apis.tvmaze.country,
              apiKey:
                typeof draft.apiKey === 'string' && draft.apiKey !== SECRET_MASK
                  ? draft.apiKey.trim()
                  : config.apis.tvmaze.apiKey,
            }
          : {}),
      },
      tmdb: {
        ...config.apis.tmdb,
        ...(provider === 'tmdb'
          ? {
              apiKey:
                typeof draft.apiKey === 'string' && draft.apiKey !== SECRET_MASK
                  ? draft.apiKey.trim()
                  : config.apis.tmdb.apiKey,
              region:
                typeof draft.region === 'string' && /^[A-Za-z]{2}$/.test(draft.region.trim())
                  ? draft.region.trim().toUpperCase()
                  : config.apis.tmdb.region,
              language:
                typeof draft.language === 'string' && draft.language.trim()
                  ? draft.language.trim()
                  : config.apis.tmdb.language,
            }
          : {}),
      },
      watchmode: {
        ...config.apis.watchmode,
        ...(provider === 'watchmode'
          ? {
              apiKey:
                typeof draft.apiKey === 'string' && draft.apiKey !== SECRET_MASK
                  ? draft.apiKey.trim()
                  : config.apis.watchmode.apiKey,
              regions:
                typeof draft.regions === 'string' && draft.regions.trim()
                  ? draft.regions.trim().toUpperCase()
                  : config.apis.watchmode.regions,
            }
          : {}),
      },
      trakt: {
        ...config.apis.trakt,
        ...(provider === 'trakt'
          ? {
              clientId:
                typeof draft.clientId === 'string' && draft.clientId !== SECRET_MASK
                  ? draft.clientId.trim()
                  : config.apis.trakt.clientId,
            }
          : {}),
      },
      omdb: {
        ...config.apis.omdb,
        ...(provider === 'omdb'
          ? {
              apiKey:
                typeof draft.apiKey === 'string' && draft.apiKey !== SECRET_MASK
                  ? draft.apiKey.trim()
                  : config.apis.omdb.apiKey,
            }
          : {}),
      },
      moviegasm: {
        ...config.apis.moviegasm,
        ...(provider === 'moviegasm'
          ? {
              name:
                typeof draft.name === 'string' && draft.name.trim()
                  ? draft.name.trim()
                  : config.apis.moviegasm.name,
              baseUrl:
                typeof draft.baseUrl === 'string'
                  ? draft.baseUrl.trim()
                  : config.apis.moviegasm.baseUrl,
              apiKey:
                typeof draft.apiKey === 'string' && draft.apiKey !== SECRET_MASK
                  ? draft.apiKey.trim()
                  : config.apis.moviegasm.apiKey,
            }
          : {}),
      },
    };

    const result = await testExternalApi(provider, merged);
    return res.json(result);
  });

  // ── Inbound Webhooks (NZBGet + VideoSort & qBittorrent) ────────────────────
  app.post('/api/webhooks/nzbget', async (req, res) => {
    try {
      const config = loadConfig();
      const auth = verifyWebhookRequest(req, config);
      if (!auth.ok) {
        return res.status(auth.status ?? 401).json({ ok: false, error: auth.error });
      }
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const result = await handleNzbgetCompletion(body, config);
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'NZBGet webhook processing failed.',
      });
    }
  });

  app.post('/api/webhooks/qbittorrent', async (req, res) => {
    try {
      const config = loadConfig();
      const auth = verifyWebhookRequest(req, config);
      if (!auth.ok) {
        return res.status(auth.status ?? 401).json({ ok: false, error: auth.error });
      }
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const result = await handleQbittorrentCompletion(body, config);
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'qBittorrent webhook processing failed.',
      });
    }
  });

  app.post('/api/webhooks/test', async (req, res) => {
    try {
      const config = loadConfig();
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const client = body.client === 'qbittorrent' ? 'qbittorrent' : 'nzbget';

      if (client === 'nzbget') {
        const sortedRoot =
          config.usenet.nzbget.videoSortDir?.trim() ||
          path.posix.join(config.rclone.localStagingDir || './data/staging', 'usenet');
        const result = await handleNzbgetCompletion(
          {
            nzbId: '9901',
            nzbName: 'Severance.S02E05.2160p.ATVP.WEB-DL.DDP5.1.H.265-FLUX',
            category: 'series',
            status: 'SUCCESS/ALL',
            directory: path.posix.join(
              config.rclone.localStagingDir || './data/staging',
              'usenet',
              'Severance.S02E05.2160p.ATVP.WEB-DL'
            ),
            finalDir: path.posix.join(
              sortedRoot,
              'Severance',
              'Season 02',
              'Severance - S02E05.mkv'
            ),
            videoSorted: true,
          },
          config,
          { isTest: true }
        );
        return res.json(result);
      }

      const torrentRoot =
        config.torrent.qbittorrent.downloadDir?.trim() ||
        path.posix.join(config.rclone.localStagingDir || './data/staging', 'torrents');
      const result = await handleQbittorrentCompletion(
        {
          hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
          name: 'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX',
          category: 'movies',
          contentPath: path.posix.join(
            torrentRoot,
            'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX'
          ),
          savePath: torrentRoot,
          sizeBytes: 78_429_120_512,
          ratio: 0.42,
          seedingTime: 1800,
        },
        config,
        { isTest: true }
      );
      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Webhook test failed.',
      });
    }
  });

  app.get('/api/webhooks/scripts/nzbget', (_req, res) => {
    const config = loadConfig();
    const script = buildNzbgetWebhookScript(
      config.webhooks.publicBaseUrl,
      config.usenet.nzbget.videoSortScript || 'VideoSort'
    );
    res.setHeader('Content-Type', 'text/x-python; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="VaultEngineWebhook.py"');
    res.send(script);
  });

  app.get('/api/webhooks/scripts/qbittorrent', (_req, res) => {
    const config = loadConfig();
    const script = buildQbitWebhookScript(config.webhooks.publicBaseUrl);
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="vault-qbit-complete.sh"');
    res.send(script);
  });

  // ── Configuration (./data/config.json) ──────────────────────────────────────
  app.get('/api/config', (_req, res) => {
    const config = loadConfig();
    res.json({
      config: maskConfigSecrets(config),
      configPath: './data/config.json',
      resolvedPath: path.basename(getConfigPath()),
      exampleConfig: maskConfigSecrets(getDefaultConfig()),
      webhookEnvConfigured: isWebhookEnvSecretActive(),
    });
  });

  app.put('/api/config', (req, res) => {
    try {
      const saved = saveConfig(req.body);
      clearDiscoverCache();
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
      const draft = (body.draft as Record<string, unknown> | undefined) ?? {};
      const nzbgetCfg = {
        ...config.usenet.nzbget,
        url: typeof draft.url === 'string' && draft.url.trim() ? draft.url.trim() : config.usenet.nzbget.url,
        username:
          typeof draft.username === 'string' ? draft.username.trim() : config.usenet.nzbget.username,
        password:
          typeof draft.password === 'string' && draft.password !== SECRET_MASK
            ? draft.password
            : config.usenet.nzbget.password,
      };
      const client = new NZBGetClient(nzbgetCfg);
      const result = await client.testConnection();
      return res.json(result);
    }

    if (target === 'qbittorrent') {
      const draft = (body.draft as Record<string, unknown> | undefined) ?? {};
      const qbitCfg = {
        ...config.torrent.qbittorrent,
        url:
          typeof draft.url === 'string' && draft.url.trim()
            ? draft.url.trim()
            : config.torrent.qbittorrent.url,
        username:
          typeof draft.username === 'string'
            ? draft.username.trim()
            : config.torrent.qbittorrent.username,
        password:
          typeof draft.password === 'string' && draft.password !== SECRET_MASK
            ? draft.password
            : config.torrent.qbittorrent.password,
      };
      const client = new QBittorrentClient(qbitCfg);
      const result = await client.testConnection();
      return res.json(result);
    }

    if (target === 'indexer' && typeof body.indexerId === 'string') {
      const stored = config.indexers.find((i) => i.id === body.indexerId);
      const draft = body.draft as Record<string, unknown> | undefined;

      if (!stored && !draft) {
        return res.status(404).json({ ok: false, message: 'Indexer not found in config.json.' });
      }

      const candidate = {
        id: body.indexerId,
        name:
          typeof draft?.name === 'string' && draft.name.trim()
            ? draft.name.trim()
            : stored?.name ?? 'Indexer',
        url:
          typeof draft?.url === 'string'
            ? draft.url.trim()
            : stored?.url ?? '',
        apiKey:
          typeof draft?.apiKey === 'string'
            ? draft.apiKey === SECRET_MASK
              ? stored?.apiKey ?? ''
              : draft.apiKey.trim()
            : stored?.apiKey ?? '',
        protocol: (draft?.protocol === 'torznab'
          ? 'torznab'
          : draft?.protocol === 'newznab'
            ? 'newznab'
            : stored?.protocol ?? 'newznab') as 'newznab' | 'torznab',
        enabled: stored?.enabled ?? true,
        priority: stored?.priority ?? 1,
        rssOnly:
          draft?.rssOnly !== undefined ? Boolean(draft.rssOnly) : Boolean(stored?.rssOnly),
        rssUrl:
          typeof draft?.rssUrl === 'string' ? draft.rssUrl.trim() : stored?.rssUrl,
      };

      const result = await testIndexerConnection(candidate);
      return res.json(result);
    }

    return res.status(400).json({ ok: false, message: 'Unknown test target.' });
  });

  // ── Vite Dev Middleware / Static Production Assets ──────────────────────────
  const isProduction = process.env.NODE_ENV === 'production';
  let viteServer: { close: () => Promise<void> } | null = null;

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    viteServer = vite;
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

  const portFlagIndex = process.argv.indexOf('--port');
  const cliPort =
    portFlagIndex !== -1 && process.argv[portFlagIndex + 1]
      ? Number(process.argv[portFlagIndex + 1])
      : NaN;
  const platformDefaultPort = Number(process.env.DEFAULT_APP_PORT);
  const envPort = Number(process.env.PORT);

  const port =
    Number.isFinite(cliPort) && cliPort > 0
      ? cliPort
      : !isProduction && Number.isFinite(platformDefaultPort) && platformDefaultPort > 0
        ? platformDefaultPort
        : Number.isFinite(envPort) && envPort > 0
          ? envPort
          : 5000;

  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`Vault Engine listening on http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    httpServer.close(() => {
      if (viteServer) {
        void viteServer.close().finally(() => process.exit(0));
      } else {
        process.exit(0);
      }
    });
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

createApp().catch((err) => {
  console.error('Failed to start Vault Engine server:', err);
  process.exit(1);
});
