import crypto from 'node:crypto';
import path from 'node:path';
import type { Request } from 'express';
import {
  createQueueItem,
  findQueueItemByClientId,
  findQueueItemByTitle,
  logActivity,
  updateQueueItem,
} from './db.ts';
import {
  classifyReleaseCategory,
  targetCategoryToMediaType,
} from './lib/classifyRelease.ts';
import {
  buildRcloneArgs,
  resolveApprovedLocalPath,
  runProtocolAwareTransfer,
  type TransferResult,
} from './mover.ts';
import type { EngineConfig, QueueItem } from './types.ts';

export interface WebhookAuthResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface WebhookProcessingResult {
  ok: boolean;
  statusCode: number;
  client: 'nzbget' | 'qbittorrent';
  action: 'transferred' | 'queued' | 'failed' | 'dry_run';
  message: string;
  targetCategory?: 'movies' | 'series';
  videoSortDetected?: boolean;
  pathConfined?: boolean;
  resolvedPath?: string | null;
  rclonePreview?: string;
  item?: QueueItem;
  transfer?: TransferResult;
}

function pickString(
  obj: Record<string, unknown>,
  keys: string[],
  maxLen = 400
): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim().slice(0, maxLen);
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return '';
}

function pickNumber(obj: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const raw = obj[key];
    if (raw === undefined || raw === null || raw === '') continue;
    const num = Number(raw);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  return 0;
}

function pickBoolean(obj: Record<string, unknown>, keys: string[]): boolean {
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'string') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'true' || lower === '1' || lower === 'yes') return true;
      if (lower === 'false' || lower === '0' || lower === 'no') return false;
    }
    if (typeof raw === 'number') return raw !== 0;
  }
  return false;
}

function sanitizeLeafName(name: string): string {
  return (
    name
      .replace(/[^a-zA-Z0-9._-]+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 140) || 'release'
  );
}

export function getEffectiveWebhookSecret(config: EngineConfig): string {
  const envSecret = process.env.VAULT_WEBHOOK_SECRET?.trim();
  if (envSecret && envSecret.length > 0) return envSecret;
  return config.webhooks.secret?.trim() || '';
}

export function isWebhookEnvSecretActive(): boolean {
  return Boolean(process.env.VAULT_WEBHOOK_SECRET?.trim());
}

function timingSafeSecretEqual(candidate: string, expected: string): boolean {
  const digestA = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function verifyWebhookRequest(
  req: Request,
  config: EngineConfig
): WebhookAuthResult {
  if (!config.webhooks.enabled) {
    return {
      ok: false,
      status: 503,
      error: 'Inbound webhooks are disabled in Vault Engine Config.',
    };
  }

  const expectedSecret = getEffectiveWebhookSecret(config);
  if (!expectedSecret) {
    return {
      ok: false,
      status: 401,
      error:
        'Webhook secret is not configured. Set a secret in Config or VAULT_WEBHOOK_SECRET.',
    };
  }

  let candidate = '';
  const authHeader = req.header('authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    candidate = authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  if (!candidate) {
    const headerSecret = req.header('x-webhook-secret');
    if (headerSecret) candidate = headerSecret.trim();
  }
  if (!candidate && typeof req.query.token === 'string') {
    candidate = req.query.token.trim();
  }

  if (!candidate || !timingSafeSecretEqual(candidate, expectedSecret)) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized webhook request: invalid or missing webhook secret.',
    };
  }

  return { ok: true };
}

function isNzbgetFailureStatus(status: string): boolean {
  const upper = status.trim().toUpperCase();
  if (!upper) return false;
  if (upper.startsWith('SUCCESS')) return false;
  return (
    upper.includes('FAILURE') ||
    upper.includes('BAD') ||
    upper.includes('DELETED') ||
    upper.includes('WARNING/SCRIPT') ||
    upper === 'FAIL'
  );
}

export async function handleNzbgetCompletion(
  rawBody: Record<string, unknown>,
  config: EngineConfig,
  options: { isTest?: boolean } = {}
): Promise<WebhookProcessingResult> {
  const nzbId = pickString(rawBody, ['nzbId', 'NZBPP_NZBID', 'nzbid', 'id'], 80);
  const nzbName = pickString(
    rawBody,
    ['nzbName', 'NZBPP_NZBNAME', 'name', 'title'],
    240
  );
  const category = pickString(
    rawBody,
    ['category', 'NZBPP_CATEGORY', 'cat'],
    120
  );
  const status =
    pickString(
      rawBody,
      ['totalStatus', 'NZBPP_TOTALSTATUS', 'status', 'NZBPP_STATUS'],
      80
    ) || 'SUCCESS';
  const finalDir = pickString(
    rawBody,
    ['finalDir', 'NZBPP_FINALDIR', 'sortedPath', 'sortedDir'],
    500
  );
  const directory = pickString(
    rawBody,
    ['directory', 'NZBPP_DIRECTORY', 'destDir', 'dir'],
    500
  );
  const sizeBytes = pickNumber(rawBody, ['sizeBytes', 'size', 'NZBPP_SIZE']);

  if (!nzbName && !nzbId) {
    return {
      ok: false,
      statusCode: 400,
      client: 'nzbget',
      action: 'failed',
      message: 'NZBGet webhook payload requires nzbName (NZBPP_NZBNAME) or nzbId (NZBPP_NZBID).',
    };
  }

  const resolvedTitle = nzbName || `NZBGet Job #${nzbId}`;
  const targetCategory = classifyReleaseCategory({
    category: category || undefined,
    title: resolvedTitle,
  });
  const mediaType = targetCategoryToMediaType(targetCategory);

  const explicitVideoSorted = pickBoolean(rawBody, ['videoSorted', 'videoSort']);
  const videoSortDetected =
    explicitVideoSorted ||
    (Boolean(finalDir) && (!directory || finalDir !== directory));
  const incomingPath = finalDir || directory;

  let confinedPath: string | null = null;
  let pathWarning = '';
  if (incomingPath) {
    confinedPath = resolveApprovedLocalPath(config, incomingPath, 'usenet');
    if (!confinedPath) {
      pathWarning =
        'Incoming path was outside approved staging/VideoSort roots and was ignored for safety.';
    }
  }

  const fallbackLocalPath = path.posix.join(
    config.rclone.localStagingDir || './data/staging',
    'usenet',
    sanitizeLeafName(resolvedTitle)
  );

  // Dry-run test path (used by Config UI "Test NZBGet + VideoSort")
  if (options.isTest) {
    const previewItem: QueueItem = {
      id: 0,
      title: resolvedTitle,
      media_type: mediaType,
      indexer_name: 'NZBGet Webhook',
      release_guid: `nzbget-test-${nzbId || 'preview'}`,
      download_url: 'https://nzbget.local/webhook',
      size_bytes: sizeBytes,
      protocol: 'usenet',
      client_id: nzbId || 'test',
      status: 'downloading',
      seed_status: 'none',
      seed_ratio: 0,
      seed_time_seconds: 0,
      progress: 100,
      local_path: confinedPath || fallbackLocalPath,
      vault_path: null,
      rclone_command: null,
      retry_count: 0,
      max_retries: 3,
      error_message: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const rclone = buildRcloneArgs(config, previewItem);
    const authConfigured = Boolean(getEffectiveWebhookSecret(config));

    return {
      ok: true,
      statusCode: 200,
      client: 'nzbget',
      action: 'dry_run',
      targetCategory,
      videoSortDetected,
      pathConfined: Boolean(confinedPath || !incomingPath),
      resolvedPath: confinedPath || fallbackLocalPath,
      rclonePreview: rclone.commandPreview,
      message: `NZBGet + VideoSort test passed -> [${targetCategory}]${videoSortDetected ? ' (VideoSort NZBPP_FINALDIR recognized)' : ''}. Mover plan: ${rclone.operation === 'move' ? 'rclone move' : 'rclone copy'}${!authConfigured ? ' (Note: set a Webhook Secret before enabling external calls)' : ''}.`,
    };
  }

  // Handle failed NZBGet post-processing cleanly without running rclone
  if (isNzbgetFailureStatus(status)) {
    const existing =
      (nzbId ? findQueueItemByClientId('usenet', nzbId) : undefined) ||
      findQueueItemByTitle('usenet', resolvedTitle);

    let updated: QueueItem | undefined = existing;
    if (existing) {
      updated = updateQueueItem(existing.id, {
        status: 'failed',
        error_message: `NZBGet reported ${status}${videoSortDetected ? ' after VideoSort' : ''}.`,
      });
    }

    logActivity({
      queue_id: updated?.id ?? null,
      level: 'warn',
      component: 'nzbget',
      message: `Webhook received NZBGet failure (${status}) for "${resolvedTitle}". Transfer skipped.`,
    });

    return {
      ok: true,
      statusCode: 200,
      client: 'nzbget',
      action: 'failed',
      targetCategory,
      videoSortDetected,
      pathConfined: Boolean(confinedPath),
      resolvedPath: confinedPath,
      item: updated,
      message: `Recorded NZBGet failure (${status}) for "${resolvedTitle}". Transfer skipped.`,
    };
  }

  let queueItem =
    (nzbId ? findQueueItemByClientId('usenet', nzbId) : undefined) ||
    findQueueItemByTitle('usenet', resolvedTitle);

  if (queueItem) {
    queueItem =
      updateQueueItem(queueItem.id, {
        client_id: nzbId || queueItem.client_id,
        progress: 100,
        local_path: confinedPath || queueItem.local_path || fallbackLocalPath,
        error_message: null,
      }) ?? queueItem;
  } else {
    queueItem = createQueueItem({
      title: resolvedTitle,
      media_type: mediaType,
      indexer_name: 'NZBGet Webhook',
      release_guid: `nzbget-wh-${nzbId || crypto.createHash('sha1').update(resolvedTitle).digest('hex').slice(0, 12)}`,
      download_url: 'https://nzbget.local/webhook',
      size_bytes: sizeBytes,
      protocol: 'usenet',
      client_id: nzbId || null,
      status: 'downloading',
      seed_status: 'none',
      progress: 100,
      local_path: confinedPath || fallbackLocalPath,
      error_message: null,
    });
  }

  const videoSortNote = videoSortDetected
    ? `VideoSort output (${finalDir ? path.basename(finalDir) : 'sorted'})`
    : 'NZBGet directory';

  logActivity({
    queue_id: queueItem.id,
    level: pathWarning ? 'warn' : 'info',
    component: 'nzbget',
    message: `Webhook received NZBGet completion (${status}) for "${queueItem.title}" [${targetCategory}] via ${videoSortNote}.${pathWarning ? ` ${pathWarning}` : ''}`,
  });

  if (config.webhooks.autoTransferOnComplete) {
    const transfer = await runProtocolAwareTransfer(queueItem.id);
    return {
      ok: true,
      statusCode: 200,
      client: 'nzbget',
      action: 'transferred',
      targetCategory,
      videoSortDetected,
      pathConfined: Boolean(confinedPath || !incomingPath),
      resolvedPath: confinedPath || queueItem.local_path,
      rclonePreview: transfer.command,
      item: transfer.item,
      transfer,
      message: `NZBGet${videoSortDetected ? ' + VideoSort' : ''} completion processed: ${transfer.message}`,
    };
  }

  const preview = buildRcloneArgs(config, queueItem);
  const updated =
    updateQueueItem(queueItem.id, {
      rclone_command: preview.commandPreview,
    }) ?? queueItem;

  return {
    ok: true,
    statusCode: 200,
    client: 'nzbget',
    action: 'queued',
    targetCategory,
    videoSortDetected,
    pathConfined: Boolean(confinedPath || !incomingPath),
    resolvedPath: confinedPath || updated.local_path,
    rclonePreview: preview.commandPreview,
    item: updated,
    message: `NZBGet${videoSortDetected ? ' + VideoSort' : ''} completion recorded (auto-transfer is off; ready in Mover).`,
  };
}

export async function handleQbittorrentCompletion(
  rawBody: Record<string, unknown>,
  config: EngineConfig,
  options: { isTest?: boolean } = {}
): Promise<WebhookProcessingResult> {
  const hash = pickString(rawBody, ['hash', 'infoHash', 'info_hash', 'torrentHash'], 80).toLowerCase();
  const name = pickString(rawBody, ['name', 'title', 'torrentName'], 240);
  const category = pickString(rawBody, ['category', 'cat', 'label'], 120);
  const contentPath = pickString(rawBody, ['contentPath', 'content_path'], 500);
  const rootPath = pickString(rawBody, ['rootPath', 'root_path'], 500);
  const savePath = pickString(rawBody, ['savePath', 'save_path'], 500);
  const sizeBytes = pickNumber(rawBody, ['sizeBytes', 'size', 'totalSize']);
  const ratio = pickNumber(rawBody, ['ratio', 'seedRatio']);
  const seedingTime = pickNumber(rawBody, ['seedingTime', 'seedTimeSeconds', 'seeding_time']);

  if (!name && !hash) {
    return {
      ok: false,
      statusCode: 400,
      client: 'qbittorrent',
      action: 'failed',
      message: 'qBittorrent webhook payload requires name (%N) or hash (%I).',
    };
  }

  const resolvedTitle = name || `Torrent ${hash.slice(0, 12)}`;
  const targetCategory = classifyReleaseCategory({
    category: category || undefined,
    title: resolvedTitle,
  });
  const mediaType = targetCategoryToMediaType(targetCategory);

  const incomingPath = contentPath || rootPath || savePath;
  let confinedPath: string | null = null;
  let pathWarning = '';
  if (incomingPath) {
    confinedPath = resolveApprovedLocalPath(config, incomingPath, 'torrent');
    if (!confinedPath) {
      pathWarning =
        'Incoming torrent path was outside approved staging/qBittorrent download roots and was ignored for safety.';
    }
  }

  const fallbackLocalPath = path.posix.join(
    config.rclone.localStagingDir || './data/staging',
    'torrents',
    sanitizeLeafName(resolvedTitle)
  );

  if (options.isTest) {
    const previewItem: QueueItem = {
      id: 0,
      title: resolvedTitle,
      media_type: mediaType,
      indexer_name: 'qBittorrent Webhook',
      release_guid: hash || `qbit-test-preview`,
      download_url: hash ? `magnet:?xt=urn:btih:${hash}` : 'magnet:?xt=urn:btih:0000000000000000000000000000000000000000',
      size_bytes: sizeBytes,
      protocol: 'torrent',
      client_id: hash || 'test',
      status: 'downloading',
      seed_status: 'none',
      seed_ratio: ratio,
      seed_time_seconds: Math.floor(seedingTime),
      progress: 100,
      local_path: confinedPath || fallbackLocalPath,
      vault_path: null,
      rclone_command: null,
      retry_count: 0,
      max_retries: 3,
      error_message: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const rclone = buildRcloneArgs(config, previewItem);
    const authConfigured = Boolean(getEffectiveWebhookSecret(config));

    return {
      ok: true,
      statusCode: 200,
      client: 'qbittorrent',
      action: 'dry_run',
      targetCategory,
      pathConfined: Boolean(confinedPath || !incomingPath),
      resolvedPath: confinedPath || fallbackLocalPath,
      rclonePreview: rclone.commandPreview,
      message: `qBittorrent test passed -> [${targetCategory}]. Mover plan: rclone copy (local SSD seed file preserved)${!authConfigured ? ' (Note: set a Webhook Secret before enabling external calls)' : ''}.`,
    };
  }

  let queueItem =
    (hash ? findQueueItemByClientId('torrent', hash) : undefined) ||
    findQueueItemByTitle('torrent', resolvedTitle);

  if (queueItem) {
    queueItem =
      updateQueueItem(queueItem.id, {
        client_id: hash || queueItem.client_id,
        progress: 100,
        local_path: confinedPath || queueItem.local_path || fallbackLocalPath,
        seed_ratio: ratio > 0 ? ratio : queueItem.seed_ratio,
        seed_time_seconds:
          seedingTime > 0 ? Math.floor(seedingTime) : queueItem.seed_time_seconds,
        error_message: null,
      }) ?? queueItem;
  } else {
    queueItem = createQueueItem({
      title: resolvedTitle,
      media_type: mediaType,
      indexer_name: 'qBittorrent Webhook',
      release_guid:
        hash ||
        `qbit-wh-${crypto.createHash('sha1').update(resolvedTitle).digest('hex').slice(0, 14)}`,
      download_url: hash
        ? `magnet:?xt=urn:btih:${hash}`
        : 'magnet:?xt=urn:btih:0000000000000000000000000000000000000000',
      size_bytes: sizeBytes,
      protocol: 'torrent',
      client_id: hash || null,
      status: 'downloading',
      seed_status: 'none',
      progress: 100,
      local_path: confinedPath || fallbackLocalPath,
      error_message: null,
    });
  }

  logActivity({
    queue_id: queueItem.id,
    level: pathWarning ? 'warn' : 'info',
    component: 'qbittorrent',
    message: `Webhook received qBittorrent completion for "${queueItem.title}" [${targetCategory}]${hash ? ` (hash ${hash.slice(0, 10)})` : ''}.${pathWarning ? ` ${pathWarning}` : ''}`,
  });

  if (config.webhooks.autoTransferOnComplete) {
    const transfer = await runProtocolAwareTransfer(queueItem.id);
    return {
      ok: true,
      statusCode: 200,
      client: 'qbittorrent',
      action: 'transferred',
      targetCategory,
      pathConfined: Boolean(confinedPath || !incomingPath),
      resolvedPath: confinedPath || queueItem.local_path,
      rclonePreview: transfer.command,
      item: transfer.item,
      transfer,
      message: `qBittorrent completion processed via rclone copy (seed preserved): ${transfer.message}`,
    };
  }

  const preview = buildRcloneArgs(config, queueItem);
  const updated =
    updateQueueItem(queueItem.id, {
      rclone_command: preview.commandPreview,
    }) ?? queueItem;

  return {
    ok: true,
    statusCode: 200,
    client: 'qbittorrent',
    action: 'queued',
    targetCategory,
    pathConfined: Boolean(confinedPath || !incomingPath),
    resolvedPath: confinedPath || updated.local_path,
    rclonePreview: preview.commandPreview,
    item: updated,
    message: 'qBittorrent completion recorded (auto-transfer is off; ready for rclone copy in Mover).',
  };
}

export function normalizePublicBaseUrl(raw?: string): string {
  const cleaned = (raw || '').trim().replace(/\/+$/, '');
  if (!cleaned) return 'http://127.0.0.1:5000';
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().replace(/\/+$/, '');
    }
  } catch {
    // fallback
  }
  return 'http://127.0.0.1:5000';
}

export function buildQbitOnFinishedCommand(baseUrl: string): string {
  const safeBase = normalizePublicBaseUrl(baseUrl);
  return [
    `curl -fsS -X POST "${safeBase}/api/webhooks/qbittorrent"`,
    `-H "X-Webhook-Secret: YOUR_WEBHOOK_SECRET"`,
    `--data-urlencode "hash=%I"`,
    `--data-urlencode "name=%N"`,
    `--data-urlencode "category=%L"`,
    `--data-urlencode "contentPath=%F"`,
    `--data-urlencode "rootPath=%R"`,
    `--data-urlencode "savePath=%D"`,
    `--data-urlencode "sizeBytes=%Z"`,
  ].join(' ');
}

export function buildNzbgetWebhookScript(baseUrl: string, videoSortScript = 'VideoSort'): string {
  const safeBase = normalizePublicBaseUrl(baseUrl);
  const safeVideoSort = (videoSortScript || 'VideoSort').replace(/[^\w.-]/g, '') || 'VideoSort';

  return `#!/usr/bin/env python3
##############################################################################
### NZBGET POST-PROCESSING SCRIPT                                          ###

# Notify Vault Engine after VideoSort finishes renaming/moving media.
#
# IMPORTANT EXECUTION ORDER IN NZBGET:
#   Settings -> Extension Scripts -> Extensions:
#   ${safeVideoSort}, VaultEngineWebhook.py
#
# VideoSort MUST run BEFORE VaultEngineWebhook.py so NZBPP_FINALDIR points to
# the cleanly renamed/sorted video path before Vault Engine runs rclone move.
#
# NOTE: Requires Python 3 (stdlib only, no third-party packages).

##############################################################################
### OPTIONS                                                                ###

# Vault Engine webhook endpoint URL.
#WebhookUrl=${safeBase}/api/webhooks/nzbget

# Shared Webhook Secret configured in Vault Engine Config (or VAULT_WEBHOOK_SECRET).
#WebhookSecret=

# Require VideoSort output (NZBPP_FINALDIR) before notifying Vault Engine (yes, no).
#RequireVideoSort=no

# HTTP request timeout in seconds.
#TimeoutSeconds=30

### NZBGET POST-PROCESSING SCRIPT                                          ###
##############################################################################

import json
import os
import sys
import urllib.error
import urllib.request

POSTPROCESS_SUCCESS = 93
POSTPROCESS_ERROR = 94
POSTPROCESS_NONE = 95


def main() -> int:
    webhook_url = os.environ.get("NZBPO_WEBHOOKURL", "${safeBase}/api/webhooks/nzbget").strip()
    webhook_secret = os.environ.get("NZBPO_WEBHOOKSECRET", "").strip()
    require_videosort = os.environ.get("NZBPO_REQUIREVIDEOSORT", "no").strip().lower() == "yes"
    try:
        timeout_sec = max(5, min(120, int(os.environ.get("NZBPO_TIMEOUTSECONDS", "30"))))
    except ValueError:
        timeout_sec = 30

    if not webhook_url:
        print("[ERROR] VaultEngineWebhook: WebhookUrl option is empty.")
        return POSTPROCESS_ERROR

    if not webhook_secret:
        print("[ERROR] VaultEngineWebhook: WebhookSecret option is empty. Set it in NZBGet script settings.")
        return POSTPROCESS_ERROR

    nzb_id = os.environ.get("NZBPP_NZBID", "")
    nzb_name = os.environ.get("NZBPP_NZBNAME", "")
    category = os.environ.get("NZBPP_CATEGORY", "")
    total_status = os.environ.get("NZBPP_TOTALSTATUS", "") or os.environ.get("NZBPP_STATUS", "SUCCESS")
    directory = os.environ.get("NZBPP_DIRECTORY", "")
    final_dir = os.environ.get("NZBPP_FINALDIR", "")
    video_sorted = bool(final_dir and final_dir != directory)

    if require_videosort and not video_sorted and total_status.upper().startswith("SUCCESS"):
        print("[WARNING] VaultEngineWebhook: RequireVideoSort=yes but NZBPP_FINALDIR was not set by VideoSort; skipping.")
        return POSTPROCESS_NONE

    payload = {
        "nzbId": nzb_id,
        "nzbName": nzb_name,
        "category": category,
        "status": total_status,
        "directory": directory,
        "finalDir": final_dir,
        "videoSorted": video_sorted,
    }

    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        webhook_url,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "X-Webhook-Secret": webhook_secret,
            "User-Agent": "VaultEngine-NZBGet-Webhook/1.0",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            print(f"[INFO] VaultEngineWebhook: HTTP {resp.status} -> {body[:300]}")
            return POSTPROCESS_SUCCESS if 200 <= resp.status < 300 else POSTPROCESS_ERROR
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        print(f"[ERROR] VaultEngineWebhook: HTTP {exc.code} -> {err_body[:300]}")
        return POSTPROCESS_ERROR
    except Exception as exc:
        print(f"[ERROR] VaultEngineWebhook: Request failed: {exc}")
        return POSTPROCESS_ERROR


if __name__ == "__main__":
    sys.exit(main())
`;
}

export function buildQbitWebhookScript(baseUrl: string): string {
  const safeBase = normalizePublicBaseUrl(baseUrl);
  return `#!/usr/bin/env bash
# Vault Engine completion hook for qBittorrent
# Triggers rclone COPY (preserves SSD file for private tracker seeding).
#
# In qBittorrent -> Settings -> Downloads -> Run external program on torrent finished:
#   /path/to/vault-qbit-complete.sh "%I" "%N" "%L" "%F" "%R" "%D" "%Z"
#
# Set VAULT_WEBHOOK_SECRET in your environment or replace YOUR_WEBHOOK_SECRET below.

set -euo pipefail

WEBHOOK_URL="\${VAULT_WEBHOOK_URL:-${safeBase}/api/webhooks/qbittorrent}"
WEBHOOK_SECRET="\${VAULT_WEBHOOK_SECRET:-YOUR_WEBHOOK_SECRET}"

HASH="\${1:-}"
NAME="\${2:-}"
CATEGORY="\${3:-}"
CONTENT_PATH="\${4:-}"
ROOT_PATH="\${5:-}"
SAVE_PATH="\${6:-}"
SIZE_BYTES="\${7:-0}"

curl -fsS -X POST "\$WEBHOOK_URL" \\
  -H "X-Webhook-Secret: \$WEBHOOK_SECRET" \\
  --data-urlencode "hash=\$HASH" \\
  --data-urlencode "name=\$NAME" \\
  --data-urlencode "category=\$CATEGORY" \\
  --data-urlencode "contentPath=\$CONTENT_PATH" \\
  --data-urlencode "rootPath=\$ROOT_PATH" \\
  --data-urlencode "savePath=\$SAVE_PATH" \\
  --data-urlencode "sizeBytes=\$SIZE_BYTES"
`;
}
