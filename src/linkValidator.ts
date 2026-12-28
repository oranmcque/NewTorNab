import type { DownloadLinkValidationResult, DownloadProtocol } from './types.ts';
import { validateEndpointUrl } from './urlGuard.ts';

export interface NzbValidationResult {
  valid: boolean;
  reason?: string;
  title?: string;
  password?: string;
  fileCount: number;
  segmentCount: number;
  estimatedBytes: number;
}

export interface NzbIngestResult {
  ok: boolean;
  nzbId?: number;
  status: 'QUEUED' | 'FETCH_FAILED' | 'INVALID_NZB' | 'RPC_FAILED';
  message: string;
  meta?: NzbValidationResult;
}

export interface NzbGetConfig {
  url: string; // e.g. http://127.0.0.1:6789/jsonrpc
  user: string;
  pass: string;
  category?: string;
}

export interface TorrentValidationResult {
  valid: boolean;
  kind: 'magnet' | 'torrent_file';
  reason?: string;
  title?: string;
  infoHash?: string;
  trackerCount: number;
  fileSizeBytes?: number;
}

const MAX_NZB_BYTES = 15 * 1024 * 1024; // 15 MB safety ceiling
const MAX_TORRENT_BYTES = 10 * 1024 * 1024; // 10 MB safety ceiling

async function readResponseWithLimit(
  res: Response,
  maxBytes: number
): Promise<{ ok: true; buffer: Buffer } | { ok: false; reason: string }> {
  const contentLength = Number(res.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return {
      ok: false,
      reason: `Payload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`,
    };
  }

  if (!res.body) {
    const arr = Buffer.from(await res.arrayBuffer());
    if (arr.byteLength > maxBytes) {
      return {
        ok: false,
        reason: `Payload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`,
      };
    }
    return { ok: true, buffer: arr };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return {
        ok: false,
        reason: `Payload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`,
      };
    }
    chunks.push(value);
  }

  return { ok: true, buffer: Buffer.concat(chunks) };
}

/**
 * 1. Fetch raw NZB text with explicit status, SSRF guard, size ceiling, and truncation checks.
 */
export async function fetchRawNzb(
  nzbUrl: string,
  timeoutMs = 20_000
): Promise<{ ok: true; xml: string; contentType?: string } | { ok: false; reason: string }> {
  let safeUrl: URL;
  try {
    safeUrl = validateEndpointUrl(nzbUrl, { allowLocalNetwork: true });
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Invalid NZB URL.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(safeUrl.toString(), {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Pheonikz-Ingest/1.0',
        Accept: 'application/x-nzb, application/xml, text/xml, */*;q=0.8',
      },
    });

    if (!res.ok) {
      return { ok: false, reason: `HTTP ${res.status} ${res.statusText}` };
    }

    const body = await readResponseWithLimit(res, MAX_NZB_BYTES);
    if (!body.ok) {
      return body;
    }

    const xml = body.buffer.toString('utf-8');
    if (!xml.trim()) {
      return { ok: false, reason: 'Empty response body (0 bytes)' };
    }

    return { ok: true, xml, contentType: res.headers.get('content-type') ?? undefined };
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string } | undefined;
    const msg =
      e?.name === 'AbortError' ? `Timed out after ${timeoutMs}ms` : e?.message ?? String(err);
    return { ok: false, reason: `Fetch error: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 2. Fast structural NZB validator — catches HTML error pages, API limits,
 *    truncated downloads, and empty releases before NZBGet ever sees them.
 */
export function validateNzbXml(xml: string): NzbValidationResult {
  const trimmed = xml.trim();

  // Catch HTML / Cloudflare / login redirects
  if (/^<!DOCTYPE\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return {
      valid: false,
      reason:
        'Server returned HTML instead of an NZB (possible login redirect, Cloudflare block, or error page)',
      fileCount: 0,
      segmentCount: 0,
      estimatedBytes: 0,
    };
  }

  // Catch Newznab / NZBgeek XML error payloads (supports either attribute order)
  const errTagMatch = /<error\b([^>]*)\/?>/i.exec(trimmed);
  if (errTagMatch && !/<nzb[\s>]/i.test(trimmed)) {
    const attrs = errTagMatch[1];
    const code = /code=["']([^"']+)["']/i.exec(attrs)?.[1] ?? 'unknown';
    const desc = /description=["']([^"']+)["']/i.exec(attrs)?.[1] ?? 'Indexer API error';
    return {
      valid: false,
      reason: `Indexer error ${code}: ${desc}`,
      fileCount: 0,
      segmentCount: 0,
      estimatedBytes: 0,
    };
  }

  // Catch JSON error payloads returned instead of XML
  if (trimmed.startsWith('{') && !/<nzb[\s>]/i.test(trimmed)) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const errText =
        typeof parsed.error === 'string'
          ? parsed.error
          : typeof (parsed.error as Record<string, unknown> | undefined)?.description === 'string'
            ? String((parsed.error as Record<string, unknown>).description)
            : 'Indexer returned JSON error payload instead of an NZB file';
      return {
        valid: false,
        reason: errText,
        fileCount: 0,
        segmentCount: 0,
        estimatedBytes: 0,
      };
    } catch {
      // Fall through to malformed NZB check
    }
  }

  // Must open and close <nzb> cleanly (catches mid-stream truncation)
  if (!/<nzb[\s>]/i.test(trimmed) || !/<\/nzb>\s*$/i.test(trimmed)) {
    return {
      valid: false,
      reason: 'Malformed or truncated NZB (missing <nzb> or closing </nzb> tag)',
      fileCount: 0,
      segmentCount: 0,
      estimatedBytes: 0,
    };
  }

  // Count files, segments, and estimated payload size
  const fileCount = (trimmed.match(/<file[\s>]/gi) ?? []).length;
  const segmentMatches = [...trimmed.matchAll(/<segment\b[^>]*\bbytes=["'](\d+)["'][^>]*>/gi)];
  const segmentCount = segmentMatches.length;
  const estimatedBytes = segmentMatches.reduce((sum, m) => sum + Number(m[1]), 0);

  if (fileCount === 0 || segmentCount === 0) {
    return {
      valid: false,
      reason: `NZB has no downloadable content (files=${fileCount}, segments=${segmentCount})`,
      fileCount,
      segmentCount,
      estimatedBytes: 0,
    };
  }

  // Pull optional <meta> tags (matches NZBgeek / Newznab head metadata)
  const titleMatch = trimmed.match(/<meta\s+type=["']name["']>([^<]+)<\/meta>/i);
  const passMatch = trimmed.match(/<meta\s+type=["']password["']>([^<]+)<\/meta>/i);

  return {
    valid: true,
    title: titleMatch?.[1]?.trim(),
    password: passMatch?.[1]?.trim(),
    fileCount,
    segmentCount,
    estimatedBytes,
  };
}

/**
 * 3. Push validated NZB directly to NZBGet via JSON-RPC `append` (base64).
 *    Avoids NZBGet's opaque URL fetcher completely.
 */
export async function pushToNzbGet(
  cfg: NzbGetConfig,
  filename: string,
  xml: string,
  options?: { priority?: number; forceDupeBypass?: boolean; dupeKey?: string; password?: string }
): Promise<{ ok: true; nzbId: number } | { ok: false; reason: string }> {
  let rpcUrl: string;
  try {
    const parsed = validateEndpointUrl(cfg.url, { allowLocalNetwork: true });
    const base = parsed.toString().replace(/\/+$/, '');
    rpcUrl = base.endsWith('/jsonrpc') ? base : `${base}/jsonrpc`;
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Invalid NZBGet RPC URL.',
    };
  }

  const safeName = filename.endsWith('.nzb') ? filename : `${filename}.nzb`;
  const b64Content = Buffer.from(xml, 'utf-8').toString('base64');
  const authHeader = 'Basic ' + Buffer.from(`${cfg.user}:${cfg.pass}`).toString('base64');
  const ppParameters: Array<[string, string]> = options?.password
    ? [['*Unpack:Password', options.password]]
    : [];

  // NZBGet JSON-RPC `append` signature:
  // [NZBFilename, NZBContent, Category, Priority, AddToTop, AddPaused, DupeKey, DupeScore, DupeMode, PPParameters]
  const body = {
    version: '1.1',
    method: 'append',
    params: [
      safeName,
      b64Content,
      cfg.category ?? 'vault',
      options?.priority ?? 0,
      false,
      false,
      options?.dupeKey ?? '',
      0,
      options?.forceDupeBypass ? 'FORCE' : 'SCORE',
      ppParameters,
    ],
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { ok: false, reason: `NZBGet RPC HTTP ${res.status} ${res.statusText}` };
    }

    const json = (await res.json()) as { result?: number; error?: { message?: string } };
    if (json.error) {
      return {
        ok: false,
        reason: `NZBGet RPC error: ${json.error.message ?? JSON.stringify(json.error)}`,
      };
    }

    if (!json.result || json.result <= 0) {
      return { ok: false, reason: 'NZBGet rejected append (returned NZBID <= 0)' };
    }

    return { ok: true, nzbId: json.result };
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string } | undefined;
    const msg = e?.name === 'AbortError' ? 'Timed out contacting NZBGet RPC' : e?.message ?? String(err);
    return { ok: false, reason: `NZBGet RPC unreachable: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 4. One-call wrapper for Pheonikz / Vault Engine: Fetch -> Validate -> Base64 Queue.
 */
export async function ingestNzb(
  nzbUrl: string,
  releaseName: string,
  cfg: NzbGetConfig,
  forceDupeBypass = false
): Promise<NzbIngestResult> {
  const fetched = await fetchRawNzb(nzbUrl);
  if (!fetched.ok) {
    return { ok: false, status: 'FETCH_FAILED', message: fetched.reason };
  }

  const meta = validateNzbXml(fetched.xml);
  if (!meta.valid) {
    return { ok: false, status: 'INVALID_NZB', message: meta.reason ?? 'Invalid NZB', meta };
  }

  const pushed = await pushToNzbGet(cfg, releaseName, fetched.xml, {
    forceDupeBypass,
    password: meta.password,
  });
  if (!pushed.ok) {
    return { ok: false, status: 'RPC_FAILED', message: pushed.reason, meta };
  }

  const mb = (meta.estimatedBytes / (1024 * 1024)).toFixed(1);
  return {
    ok: true,
    nzbId: pushed.nzbId,
    status: 'QUEUED',
    message: `Queued #${pushed.nzbId}: ${meta.fileCount} files, ${meta.segmentCount} segments (~${mb} MB)${meta.password ? ' · passworded' : ''}`,
    meta,
  };
}

/**
 * 5. Torrent / Magnet link validator — verifies magnet btih/btmh infohash structure
 *    or fetches HTTP(S) .torrent payloads and checks bencode dictionary framing.
 */
export async function validateTorrentLink(
  rawUrl: string,
  timeoutMs = 15_000
): Promise<TorrentValidationResult> {
  const trimmed = rawUrl.trim();
  if (trimmed.toLowerCase().startsWith('magnet:?')) {
    let params: URLSearchParams;
    try {
      params = new URLSearchParams(trimmed.slice('magnet:?'.length));
    } catch {
      return {
        valid: false,
        kind: 'magnet',
        reason: 'Malformed magnet URI query string.',
        trackerCount: 0,
      };
    }

    const xts = params.getAll('xt');
    const btihMatch = xts
      .map((xt) => /^urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})$/i.exec(xt.trim()))
      .find(Boolean);
    const btmhMatch = xts
      .map((xt) => /^urn:btmh:1220([a-fA-F0-9]{64})$/i.exec(xt.trim()))
      .find(Boolean);

    const infoHash = (btihMatch?.[1] ?? btmhMatch?.[1])?.toLowerCase();
    if (!infoHash) {
      return {
        valid: false,
        kind: 'magnet',
        reason: 'Magnet URI is missing a valid 40-char hex or 32-char Base32 btih infohash.',
        trackerCount: params.getAll('tr').length,
      };
    }

    const trackers = params.getAll('tr').filter((tr) => tr.trim().length > 0);
    const dn = params.get('dn')?.trim() || undefined;
    return {
      valid: true,
      kind: 'magnet',
      title: dn,
      infoHash,
      trackerCount: trackers.length,
    };
  }

  let safeUrl: URL;
  try {
    safeUrl = validateEndpointUrl(trimmed, { allowLocalNetwork: true });
  } catch (err) {
    return {
      valid: false,
      kind: 'torrent_file',
      reason: err instanceof Error ? err.message : 'Invalid torrent URL.',
      trackerCount: 0,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(safeUrl.toString(), {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Pheonikz-Ingest/1.0',
        Accept: 'application/x-bittorrent, application/octet-stream, */*;q=0.8',
      },
    });

    if (!res.ok) {
      return {
        valid: false,
        kind: 'torrent_file',
        reason: `HTTP ${res.status} ${res.statusText}`,
        trackerCount: 0,
      };
    }

    const body = await readResponseWithLimit(res, MAX_TORRENT_BYTES);
    if (!body.ok) {
      return {
        valid: false,
        kind: 'torrent_file',
        reason: body.reason,
        trackerCount: 0,
      };
    }

    if (body.buffer.byteLength === 0) {
      return {
        valid: false,
        kind: 'torrent_file',
        reason: 'Empty .torrent response (0 bytes)',
        trackerCount: 0,
      };
    }

    const headAscii = body.buffer.subarray(0, 512).toString('utf-8').trim();
    if (/^<!DOCTYPE\s+html/i.test(headAscii) || /^<html[\s>]/i.test(headAscii)) {
      return {
        valid: false,
        kind: 'torrent_file',
        reason: 'Server returned HTML instead of a .torrent file (possible login redirect or Cloudflare block)',
        trackerCount: 0,
      };
    }

    // Valid bencode torrent files must begin with 'd' (dictionary), end with 'e', and contain '4:info'
    const startsWithDict = body.buffer[0] === 0x64; // 'd'
    const endsWithEnd = body.buffer[body.buffer.byteLength - 1] === 0x65; // 'e'
    const hasInfoDict = body.buffer.includes(Buffer.from('4:info'));
    if (!startsWithDict || !endsWithEnd || !hasInfoDict) {
      return {
        valid: false,
        kind: 'torrent_file',
        reason: 'Payload is not a valid bencoded .torrent file (missing info dictionary).',
        trackerCount: 0,
      };
    }

    const ascii = body.buffer.toString('latin1');
    const nameMatch = /4:name(\d+):/.exec(ascii);
    let parsedName: string | undefined;
    if (nameMatch) {
      const len = Number(nameMatch[1]);
      const start = nameMatch.index + nameMatch[0].length;
      if (Number.isFinite(len) && len > 0 && len < 300) {
        parsedName = body.buffer.subarray(start, start + len).toString('utf-8').trim();
      }
    }

    const trackerCount = (ascii.match(/(?:https?|udp):\/\/[^\s:]+/gi) ?? []).length;
    return {
      valid: true,
      kind: 'torrent_file',
      title: parsedName,
      trackerCount,
      fileSizeBytes: body.buffer.byteLength,
    };
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string } | undefined;
    const msg =
      e?.name === 'AbortError' ? `Timed out after ${timeoutMs}ms` : e?.message ?? String(err);
    return {
      valid: false,
      kind: 'torrent_file',
      reason: `Fetch error: ${msg}`,
      trackerCount: 0,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 6. Unified protocol-aware download link validator for Usenet NZB & Torrent/Magnet URLs.
 */
export async function validateDownloadLink(
  downloadUrl: string,
  protocol: DownloadProtocol
): Promise<DownloadLinkValidationResult> {
  const checkedAt = new Date().toISOString();

  if (protocol === 'torrent' || downloadUrl.trim().toLowerCase().startsWith('magnet:?')) {
    const res = await validateTorrentLink(downloadUrl);
    return {
      valid: res.valid,
      protocol: 'torrent',
      status: res.valid ? 'VALID' : 'INVALID_TORRENT',
      reason: res.reason,
      title: res.title,
      infoHash: res.infoHash,
      trackerCount: res.trackerCount,
      estimatedBytes: res.fileSizeBytes ?? 0,
      checkedAt,
    };
  }

  const fetched = await fetchRawNzb(downloadUrl);
  if (!fetched.ok) {
    return {
      valid: false,
      protocol: 'usenet',
      status: 'FETCH_FAILED',
      reason: fetched.reason,
      fileCount: 0,
      segmentCount: 0,
      estimatedBytes: 0,
      checkedAt,
    };
  }

  const meta = validateNzbXml(fetched.xml);
  return {
    valid: meta.valid,
    protocol: 'usenet',
    status: meta.valid ? 'VALID' : 'INVALID_NZB',
    reason: meta.reason,
    title: meta.title,
    hasPassword: Boolean(meta.password),
    fileCount: meta.fileCount,
    segmentCount: meta.segmentCount,
    estimatedBytes: meta.estimatedBytes,
    checkedAt,
  };
}
