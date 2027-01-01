import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { loadConfig } from './config.ts';
import {
  getQueueItem,
  listQueue,
  logActivity,
  syncLibraryOnQueueCompletion,
  updateQueueItem,
} from './db.ts';
import { QBittorrentClient } from './qbittorrent.ts';
import type {
  DownloadProtocol,
  EngineConfig,
  MediaType,
  QueueItem,
  SeedStatus,
} from './types.ts';

const execFileAsync = promisify(execFile);

export interface TransferResult {
  item: QueueItem;
  operation: 'move' | 'copy';
  command: string;
  executedLive: boolean;
  message: string;
}

export interface SeedingSweepResult {
  checked: number;
  removed: number;
  details: Array<{
    id: number;
    title: string;
    ratio: number;
    seedHours: number;
    seedStatus: SeedStatus;
    action: 'removed' | 'retained' | 'synced';
    message: string;
  }>;
}

function getMediaSubdir(mediaType: MediaType): string {
  if (mediaType === 'tv') return 'tv';
  if (mediaType === 'movie') return 'movies';
  return 'other';
}

function sanitizeLeafName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 140) || 'release';
}

export function getApprovedLocalRoots(
  config: EngineConfig,
  protocol: DownloadProtocol
): string[] {
  const roots: string[] = [
    path.resolve(process.cwd(), config.rclone.localStagingDir || './data/staging'),
  ];

  if (protocol === 'usenet' && config.usenet.nzbget.videoSortDir?.trim()) {
    roots.push(path.resolve(process.cwd(), config.usenet.nzbget.videoSortDir.trim()));
  }

  if (protocol === 'torrent' && config.torrent.qbittorrent.downloadDir?.trim()) {
    roots.push(path.resolve(process.cwd(), config.torrent.qbittorrent.downloadDir.trim()));
  }

  return Array.from(new Set(roots));
}

export function resolveApprovedLocalPath(
  config: EngineConfig,
  candidatePath: string,
  protocol: DownloadProtocol
): string | null {
  const trimmed = candidatePath.trim();
  if (!trimmed || trimmed.includes('\0')) return null;
  // Reject explicit parent-directory traversal segments before resolution
  if (/(?:^|[\\/])\.\.(?:$|[\\/])/.test(trimmed)) return null;

  const resolved = path.resolve(process.cwd(), trimmed);
  const approvedRoots = getApprovedLocalRoots(config, protocol);
  const isConfined = approvedRoots.some(
    (root) => resolved === root || resolved.startsWith(root + path.sep)
  );

  return isConfined ? resolved : null;
}

function resolveConfinedLocalPath(config: EngineConfig, item: QueueItem): string {
  const stagingRoot = path.resolve(process.cwd(), config.rclone.localStagingDir || './data/staging');
  const protocolDir = item.protocol === 'torrent' ? 'torrents' : 'usenet';

  if (!item.local_path || item.local_path.trim().length === 0) {
    return path.resolve(stagingRoot, protocolDir, sanitizeLeafName(item.title));
  }

  const confined = resolveApprovedLocalPath(config, item.local_path, item.protocol);
  if (!confined) {
    throw new Error(
      'Local path escapes approved staging / VideoSort / download root directories.'
    );
  }

  return confined;
}

export function buildRcloneArgs(
  config: EngineConfig,
  item: QueueItem
): { operation: 'move' | 'copy'; args: string[]; commandPreview: string; localPath: string; vaultDest: string } {
  // CRITICAL PROTOCOL INVARIANT:
  // Usenet (NZBGet) -> `rclone move` (deletes local file after transfer)
  // Torrent (qBittorrent) -> `rclone copy` (NEVER move, preserves SSD file for seeding)
  const operation: 'move' | 'copy' = item.protocol === 'torrent' ? 'copy' : 'move';
  const localPath = resolveConfinedLocalPath(config, item);
  const subdir = getMediaSubdir(item.media_type);
  const remoteBase = `${config.rclone.remoteName}:${config.rclone.remotePath}/${subdir}`;
  const leaf = path.basename(localPath);
  const vaultDest = `${remoteBase}/${leaf}`;

  const args: string[] = [
    operation,
    localPath,
    remoteBase,
    '--transfers',
    String(config.rclone.transfers || 4),
  ];

  if (config.rclone.bwLimit && config.rclone.bwLimit.trim().length > 0) {
    args.push('--bwlimit', config.rclone.bwLimit.trim());
  }

  if (config.rclone.dryRun) {
    args.push('--dry-run');
  }

  const relativeLocal = path.relative(process.cwd(), localPath) || localPath;
  const displayLocal = relativeLocal.startsWith('..') ? localPath : `./${relativeLocal}`;
  const commandPreview = [
    'rclone',
    operation,
    displayLocal,
    remoteBase,
    '--transfers',
    String(config.rclone.transfers || 4),
    ...(config.rclone.bwLimit ? ['--bwlimit', config.rclone.bwLimit] : []),
    ...(config.rclone.dryRun ? ['--dry-run'] : []),
  ].join(' ');

  return {
    operation,
    args,
    commandPreview,
    localPath,
    vaultDest,
  };
}

export async function runProtocolAwareTransfer(queueId: number): Promise<TransferResult> {
  const config = loadConfig();
  const item = getQueueItem(queueId);
  if (!item) {
    throw new Error(`Queue item #${queueId} not found.`);
  }

  const { operation, args, commandPreview, localPath, vaultDest } = buildRcloneArgs(config, item);

  updateQueueItem(queueId, {
    status: operation === 'move' ? 'moving' : 'copying',
    rclone_command: commandPreview,
    error_message: null,
  });

  let executedLive = false;
  let executionNote = '';

  if (config.rclone.dryRun) {
    executionNote = `Dry-run validated (${operation === 'move' ? 'rclone move' : 'rclone copy'}).`;
  } else {
    if (!fs.existsSync(localPath)) {
      const failed = updateQueueItem(queueId, {
        status: 'failed',
        error_message: `Staging payload not found on disk: ${localPath}`,
      })!;
      logActivity({
        queue_id: queueId,
        level: 'error',
        component: 'mover',
        message: `Transfer aborted: staging path missing (${localPath})`,
      });
      return {
        item: failed,
        operation,
        command: commandPreview,
        executedLive: false,
        message: `Staging payload not found at ${localPath}`,
      };
    }

    try {
      await execFileAsync('rclone', args, { timeout: 300_000 });
      executedLive = true;
      executionNote = `Live rclone ${operation} succeeded to ${vaultDest}.`;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'rclone execution failed';
      const failed = updateQueueItem(queueId, {
        status: 'failed',
        error_message: errMsg,
      })!;
      logActivity({
        queue_id: queueId,
        level: 'error',
        component: 'mover',
        message: `rclone ${operation} failed for "${item.title}": ${errMsg}`,
      });
      return {
        item: failed,
        operation,
        command: commandPreview,
        executedLive: false,
        message: errMsg,
      };
    }
  }

  if (item.protocol === 'usenet') {
    // Usenet uses rclone move -> local file deleted after transfer -> completed immediately
    const updated = updateQueueItem(queueId, {
      status: 'completed',
      seed_status: 'none',
      progress: 100,
      vault_path: vaultDest,
      rclone_command: commandPreview,
      error_message: null,
    })!;

    syncLibraryOnQueueCompletion(updated);

    logActivity({
      queue_id: queueId,
      level: 'info',
      component: 'mover',
      message: `${executionNote} Local Usenet staging file removed after move.`,
    });

    return {
      item: updated,
      operation,
      command: commandPreview,
      executedLive,
      message: `${executionNote} Usenet job marked completed.`,
    };
  }

  // Torrent uses rclone copy -> local file kept on VPS SSD -> enters seeding lifecycle
  const seedStatus = computeSeedStatus(item.seed_ratio, item.seed_time_seconds, config);
  const updated = updateQueueItem(queueId, {
    status: 'seeding',
    seed_status: seedStatus,
    progress: 100,
    vault_path: vaultDest,
    rclone_command: commandPreview,
    error_message: null,
  })!;

  syncLibraryOnQueueCompletion(updated);

  logActivity({
    queue_id: queueId,
    level: 'info',
    component: 'mover',
    message: `${executionNote} Torrent retained on local SSD for seeding (status: ${seedStatus}).`,
  });

  return {
    item: updated,
    operation,
    command: commandPreview,
    executedLive,
    message: `${executionNote} Torrent copied to vault and tracking seed requirements.`,
  };
}

export function computeSeedStatus(
  seedRatio: number,
  seedTimeSeconds: number,
  config: EngineConfig
): SeedStatus {
  const minRatio = config.torrent.qbittorrent.minSeedRatio;
  const minTimeSeconds = config.torrent.qbittorrent.minSeedTimeHours * 3600;

  const ratioMet = minRatio <= 0 || seedRatio >= minRatio;
  const timeMet = minTimeSeconds <= 0 || seedTimeSeconds >= minTimeSeconds;

  if (ratioMet) return 'ratio_met';
  if (timeMet) return 'time_met';
  return 'seeding';
}

export function isSeedGateSatisfied(
  seedRatio: number,
  seedTimeSeconds: number,
  config: EngineConfig
): boolean {
  const minRatio = config.torrent.qbittorrent.minSeedRatio;
  const minTimeSeconds = config.torrent.qbittorrent.minSeedTimeHours * 3600;
  const mode = config.torrent.qbittorrent.seedGateMode ?? 'all';

  const ratioMet = minRatio <= 0 || seedRatio >= minRatio;
  const timeMet = minTimeSeconds <= 0 || seedTimeSeconds >= minTimeSeconds;

  return mode === 'any' ? ratioMet || timeMet : ratioMet && timeMet;
}

export async function evaluateSeedingCleanup(targetQueueId?: number): Promise<SeedingSweepResult> {
  const config = loadConfig();
  const candidates = targetQueueId
    ? ([getQueueItem(targetQueueId)].filter(Boolean) as QueueItem[])
    : listQueue({ protocol: 'torrent', status: 'seeding' });

  const qbitEnabled = config.torrent.enabled && config.torrent.qbittorrent.enabled;
  const qbit = qbitEnabled ? new QBittorrentClient(config.torrent.qbittorrent) : null;

  let liveMap = new Map<string, { ratio: number; seeding_time: number }>();
  if (qbit) {
    try {
      const liveTorrents = await qbit.listTorrents(config.torrent.qbittorrent.category);
      liveMap = new Map(
        liveTorrents.map((t) => [
          t.hash.toLowerCase(),
          { ratio: t.ratio, seeding_time: t.seeding_time },
        ])
      );
    } catch {
      // Fall back to tracked DB seed stats when qBittorrent daemon is unreachable
    }
  }

  let removed = 0;
  const details: SeedingSweepResult['details'] = [];

  for (const item of candidates) {
    if (item.protocol !== 'torrent' || item.status !== 'seeding') continue;

    // Guard: NEVER remove local torrent files unless rclone copy already succeeded (vault_path exists)
    if (!item.vault_path) {
      details.push({
        id: item.id,
        title: item.title,
        ratio: item.seed_ratio,
        seedHours: Number((item.seed_time_seconds / 3600).toFixed(1)),
        seedStatus: item.seed_status,
        action: 'retained',
        message: 'Retained: rclone copy to vault has not completed yet.',
      });
      continue;
    }

    const live = item.client_id ? liveMap.get(item.client_id.toLowerCase()) : undefined;
    const ratio = live ? live.ratio : item.seed_ratio;
    const seedSeconds = live ? live.seeding_time : item.seed_time_seconds;
    const seedHours = Number((seedSeconds / 3600).toFixed(1));
    const seedStatus = computeSeedStatus(ratio, seedSeconds, config);

    if (isSeedGateSatisfied(ratio, seedSeconds, config)) {
      let clientRemovedMsg = 'Tracked seed gate cleared (dry-run / client offline).';
      if (qbit && item.client_id && !config.rclone.dryRun) {
        try {
          await qbit.removeTorrent(item.client_id, true);
          clientRemovedMsg = `Removed from qBittorrent with deleteFiles=true (hash ${item.client_id.slice(0, 10)}).`;
        } catch (err) {
          clientRemovedMsg = `qBittorrent delete pending (${err instanceof Error ? err.message : 'unreachable'}); local state retained.`;
          updateQueueItem(item.id, {
            seed_ratio: ratio,
            seed_time_seconds: seedSeconds,
            seed_status: seedStatus,
          });
          details.push({
            id: item.id,
            title: item.title,
            ratio,
            seedHours,
            seedStatus,
            action: 'retained',
            message: clientRemovedMsg,
          });
          continue;
        }
      }

      updateQueueItem(item.id, {
        status: 'completed',
        seed_status: 'cleared',
        seed_ratio: ratio,
        seed_time_seconds: seedSeconds,
      });

      logActivity({
        queue_id: item.id,
        level: 'info',
        component: 'qbittorrent',
        message: `Seeding threshold met for "${item.title}" (ratio ${ratio.toFixed(2)}, ${seedHours}h). ${clientRemovedMsg}`,
      });

      removed += 1;
      details.push({
        id: item.id,
        title: item.title,
        ratio,
        seedHours,
        seedStatus: 'cleared',
        action: 'removed',
        message: clientRemovedMsg,
      });
    } else {
      updateQueueItem(item.id, {
        seed_ratio: ratio,
        seed_time_seconds: seedSeconds,
        seed_status: seedStatus,
      });

      details.push({
        id: item.id,
        title: item.title,
        ratio,
        seedHours,
        seedStatus,
        action: 'retained',
        message: `Seeding continues (ratio ${ratio.toFixed(2)}/${config.torrent.qbittorrent.minSeedRatio.toFixed(2)}, ${seedHours}h/${config.torrent.qbittorrent.minSeedTimeHours}h).`,
      });
    }
  }

  return {
    checked: candidates.length,
    removed,
    details,
  };
}
