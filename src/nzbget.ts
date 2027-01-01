import { validateNzbXml, type NzbValidationResult } from './linkValidator.ts';
import type { MediaType, NZBGetConfig } from './types.ts';
import { validateEndpointUrl } from './urlGuard.ts';

interface JsonRpcResponse<T> {
  version: string;
  result?: T;
  error?: { name: string; code: number; message: string };
}

export interface NZBGetGroup {
  NZBID: number;
  NZBName: string;
  Category: string;
  Status: string;
  FileSizeMB: number;
  RemainingSizeMB: number;
  DestDir: string;
}

export type NzbGetDupeMode = 'SCORE' | 'ALL' | 'FORCE';

export interface NzbGetPPParameter {
  Name: string;
  Value: string;
}

export interface AppendNzbOptions {
  mediaType?: MediaType;
  category?: string;
  priority?: number;
  addToTop?: boolean;
  addPaused?: boolean;
  dupeKey?: string;
  dupeScore?: number;
  dupeMode?: NzbGetDupeMode;
  isRetry?: boolean;
  ppParameters?: NzbGetPPParameter[];
}

export class NzbFetchValidationError extends Error {
  readonly httpStatus?: number;
  readonly preview?: string;
  readonly meta?: NzbValidationResult;

  constructor(
    message: string,
    details?: { httpStatus?: number; preview?: string; meta?: NzbValidationResult }
  ) {
    super(message);
    this.name = 'NzbFetchValidationError';
    this.httpStatus = details?.httpStatus;
    this.preview = details?.preview;
    this.meta = details?.meta;
  }
}

export class NzbGetRpcError extends Error {
  readonly meta?: NzbValidationResult;

  constructor(message: string, meta?: NzbValidationResult) {
    super(message);
    this.name = 'NzbGetRpcError';
    this.meta = meta;
  }
}

const MAX_NZB_BYTES = 15 * 1024 * 1024; // 15 MB safety limit

function redactPreview(text: string): string {
  return text
    .replace(/(apikey|api_key|passkey|token)=[^&\s"'<>]+/gi, '$1=REDACTED')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/**
 * Strictly maps Vault Engine mediaType to NZBGet Categories ("movies" or "series").
 */
export function mapMediaTypeToNzbGetCategory(
  mediaType?: MediaType,
  fallbackCategory?: string
): string {
  if (mediaType === 'movie') return 'movies';
  if (mediaType === 'tv') return 'series';
  return fallbackCategory?.trim() || 'movies';
}

/**
 * Ensures the filename sent to NZBGet is safe and ends with ".nzb".
 */
export function normalizeNzbFilename(releaseName: string): string {
  const cleaned = releaseName
    .replace(/[\\/\r\n\0]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  const base = cleaned || 'release';
  return /\.nzb$/i.test(base) ? base : `${base}.nzb`;
}

/**
 * Fetches an .nzb URL directly on the server (following HTTP redirects),
 * verifies response.ok and that the body starts with "<?xml" or "<nzb",
 * and validates NZB structure before anything is ever pushed to NZBGet.
 */
export async function fetchAndValidateNzbFromUrl(
  nzbUrl: string,
  timeoutMs = 20_000
): Promise<{ xml: string; meta: NzbValidationResult }> {
  let safeUrl: URL;
  try {
    safeUrl = validateEndpointUrl(nzbUrl, { allowLocalNetwork: true });
  } catch (err) {
    throw new NzbFetchValidationError(
      err instanceof Error ? err.message : 'Invalid NZB download URL.'
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'VaultEngine/1.0 (Sonarr/Radarr compatible)',
        Accept: 'application/x-nzb, application/xml, text/xml, */*;q=0.8',
      },
      signal: controller.signal,
    });

    const contentLength = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_NZB_BYTES) {
      throw new NzbFetchValidationError(
        `NZB payload exceeds ${Math.round(MAX_NZB_BYTES / (1024 * 1024))} MB safety limit (HTTP ${response.status}).`,
        { httpStatus: response.status }
      );
    }

    const rawBuffer = Buffer.from(await response.arrayBuffer());
    if (rawBuffer.byteLength > MAX_NZB_BYTES) {
      throw new NzbFetchValidationError(
        `NZB payload exceeds ${Math.round(MAX_NZB_BYTES / (1024 * 1024))} MB safety limit (HTTP ${response.status}).`,
        { httpStatus: response.status }
      );
    }

    const bodyText = rawBuffer.toString('utf-8');
    const preview = redactPreview(bodyText);

    if (!response.ok) {
      throw new NzbFetchValidationError(
        `NZB download failed (HTTP ${response.status} ${response.statusText}): ${preview || '<empty body>'}`,
        { httpStatus: response.status, preview }
      );
    }

    const trimmedStart = bodyText.trimStart();
    const startsWithValidXml =
      /^<\?xml\b/i.test(trimmedStart) || /^<nzb[\s>]/i.test(trimmedStart);

    if (!startsWithValidXml) {
      throw new NzbFetchValidationError(
        `NZB endpoint returned non-NZB body (HTTP ${response.status}): ${preview || '<empty body>'}`,
        { httpStatus: response.status, preview }
      );
    }

    const meta = validateNzbXml(bodyText);
    if (!meta.valid) {
      throw new NzbFetchValidationError(
        `${meta.reason ?? 'Invalid NZB XML'} (HTTP ${response.status}): ${preview}`,
        { httpStatus: response.status, preview, meta }
      );
    }

    return { xml: bodyText, meta };
  } catch (err) {
    if (err instanceof NzbFetchValidationError) {
      throw err;
    }
    const e = err as { name?: string; message?: string } | undefined;
    const msg =
      e?.name === 'AbortError'
        ? `NZB download timed out after ${timeoutMs}ms`
        : e?.message ?? String(err);
    throw new NzbFetchValidationError(`NZB fetch error: ${msg}`);
  } finally {
    clearTimeout(timer);
  }
}

export class NZBGetClient {
  private readonly config: NZBGetConfig;

  constructor(config: NZBGetConfig) {
    this.config = config;
  }

  private getRpcUrl(): string {
    const parsed = validateEndpointUrl(this.config.url, { allowLocalNetwork: true });
    const base = parsed.toString().replace(/\/+$/, '');
    return base.endsWith('/jsonrpc') ? base : `${base}/jsonrpc`;
  }

  private getAuthHeader(): string {
    const token = Buffer.from(`${this.config.username}:${this.config.password}`).toString('base64');
    return `Basic ${token}`;
  }

  private async rpc<T>(method: string, params: unknown[] = []): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    try {
      const response = await fetch(this.getRpcUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: this.getAuthHeader(),
        },
        body: JSON.stringify({
          version: '1.1',
          method,
          params,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`NZBGet HTTP ${response.status} ${response.statusText}`);
      }

      const data = (await response.json()) as JsonRpcResponse<T>;
      if (data.error) {
        throw new Error(`NZBGet RPC error: ${data.error.message}`);
      }
      return data.result as T;
    } finally {
      clearTimeout(timeout);
    }
  }

  async testConnection(): Promise<{ ok: boolean; version?: string; message: string }> {
    try {
      const version = await this.rpc<string>('version');
      return { ok: true, version, message: `Connected to NZBGet v${version}` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to reach NZBGet',
      };
    }
  }

  /**
   * Base64-encodes validated raw NZB XML and pushes it to NZBGet's JSON-RPC `append`
   * method using the exact Sonarr/Radarr/Prowlarr parameter order:
   * [nzbFilename, nzbContentBase64, category, priority, addToTop, addPaused, dupeKey, dupeScore, dupeMode, ppParameters]
   */
  async appendNzbXml(
    nzbName: string,
    rawNzbXml: string,
    options: AppendNzbOptions = {},
    meta?: NzbValidationResult
  ): Promise<{
    nzbId: number;
    category: string;
    filename: string;
    dupeMode: NzbGetDupeMode;
    videoSortScript: string | null;
  }> {
    const nzbFilename = normalizeNzbFilename(nzbName);
    const nzbContentBase64 = Buffer.from(rawNzbXml, 'utf-8').toString('base64');
    const explicitCategory = options.category?.trim();
    const category =
      explicitCategory === 'movies' || explicitCategory === 'series'
        ? explicitCategory
        : options.mediaType
          ? mapMediaTypeToNzbGetCategory(options.mediaType, explicitCategory || this.config.category)
          : explicitCategory || this.config.category || 'movies';
    const priority = options.priority ?? 0;
    const addToTop = options.addToTop ?? false;
    const addPaused = options.addPaused ?? false;
    const dupeKey = options.dupeKey ?? '';
    const dupeScore = options.dupeScore ?? 0;
    const dupeMode: NzbGetDupeMode = options.isRetry ? 'FORCE' : (options.dupeMode ?? 'SCORE');

    const videoSortEnabled = this.config.videoSortEnabled !== false;
    const videoSortScript = videoSortEnabled
      ? (this.config.videoSortScript?.trim() || 'VideoSort')
      : null;
    const ppParameters: NzbGetPPParameter[] =
      options.ppParameters !== undefined
        ? options.ppParameters
        : videoSortScript
          ? [{ Name: `${videoSortScript}:`, Value: 'yes' }]
          : [];

    try {
      const nzbId = await this.rpc<number>('append', [
        nzbFilename,
        nzbContentBase64,
        category,
        priority,
        addToTop,
        addPaused,
        dupeKey,
        dupeScore,
        dupeMode,
        ppParameters,
      ]);

      if (!nzbId || nzbId <= 0) {
        throw new Error('NZBGet rejected the NZB append request (returned NZBID <= 0).');
      }

      return { nzbId, category, filename: nzbFilename, dupeMode, videoSortScript };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach NZBGet RPC';
      throw new NzbGetRpcError(msg, meta);
    }
  }

  /**
   * Sonarr/Radarr/Prowlarr-style dispatch:
   * 1. Fetches .nzb URL directly on the server (following redirects)
   * 2. Verifies response.ok + body starts with "<?xml" or "<nzb" + valid NZB structure
   * 3. Base64-encodes raw XML and sends via NZBGet JSON-RPC `append`
   */
  async appendNzb(
    nzbName: string,
    nzbUrl: string,
    categoryOrOptions?: string | AppendNzbOptions
  ): Promise<{
    nzbId: number;
    category: string;
    filename: string;
    dupeMode: NzbGetDupeMode;
    videoSortScript: string | null;
    meta: NzbValidationResult;
  }> {
    const options: AppendNzbOptions =
      typeof categoryOrOptions === 'string'
        ? { category: categoryOrOptions }
        : (categoryOrOptions ?? {});

    const { xml, meta } = await fetchAndValidateNzbFromUrl(nzbUrl);
    const appended = await this.appendNzbXml(nzbName, xml, options, meta);
    return {
      ...appended,
      meta,
    };
  }

  async listGroups(): Promise<NZBGetGroup[]> {
    return this.rpc<NZBGetGroup[]>('listgroups', [0]);
  }

  async removeNzb(nzbId: number): Promise<boolean> {
    return this.rpc<boolean>('editqueue', ['GroupFinalDelete', '', [nzbId]]);
  }
}
