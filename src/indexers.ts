import { getBlockedGuidSet } from './db.ts';
import type {
  DownloadProtocol,
  EngineConfig,
  IndexerConfig,
  IndexerRelease,
  IndexerSearchResponse,
  MediaType,
} from './types.ts';
import { validateEndpointUrl } from './urlGuard.ts';

export type IndexerSearchType = 'search' | 'tvsearch' | 'movie';

export interface SearchQueryOptions {
  query: string;
  type?: IndexerSearchType;
  season?: string;
  ep?: string;
  protocolFilter?: 'all' | DownloadProtocol;
  limitPerIndexer?: number;
}

const SENSITIVE_URL_PARAMS = new Set(['apikey', 'api_key', 'passkey', 'r', 'tp', 'token']);

export function stripSecretParamsFromUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.toLowerCase().startsWith('magnet:?')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    let mutated = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_URL_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
        mutated = true;
      }
    }
    return mutated ? parsed.toString() : trimmed;
  } catch {
    return trimmed;
  }
}

export function attachIndexerAuthToDownloadUrl(
  rawUrl: string,
  config: EngineConfig,
  indexerId?: string,
  indexerName?: string
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.toLowerCase().startsWith('magnet:?')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const matchingIndexer =
      config.indexers.find((i) => indexerId && i.id === indexerId) ??
      config.indexers.find(
        (i) => indexerName && i.name.toLowerCase() === indexerName.toLowerCase()
      ) ??
      config.indexers.find((i) => {
        try {
          const target = i.rssOnly && i.rssUrl ? i.rssUrl : i.url;
          return new URL(target).hostname.toLowerCase() === parsed.hostname.toLowerCase();
        } catch {
          return false;
        }
      });

    if (
      matchingIndexer &&
      !matchingIndexer.rssOnly &&
      matchingIndexer.apiKey &&
      !parsed.searchParams.has('apikey')
    ) {
      const targetUrl = new URL(matchingIndexer.url);
      if (targetUrl.hostname.toLowerCase() === parsed.hostname.toLowerCase()) {
        parsed.searchParams.set('apikey', matchingIndexer.apiKey);
        return parsed.toString();
      }
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

function protocolToDownloadProtocol(protocol: IndexerConfig['protocol']): DownloadProtocol {
  return protocol === 'torznab' ? 'torrent' : 'usenet';
}

function inferMediaType(
  searchType: IndexerSearchType,
  category: string,
  title: string
): MediaType {
  if (searchType === 'movie') return 'movie';
  if (searchType === 'tvsearch') return 'tv';
  const catLower = category.toLowerCase();
  if (catLower.includes('tv') || catLower.startsWith('5')) return 'tv';
  if (catLower.includes('movie') || catLower.startsWith('2')) return 'movie';
  if (/\bS\d{1,2}E\d{1,2}\b/i.test(title)) return 'tv';
  return 'movie';
}

function extractAttrMap(rawAttrs: unknown): Record<string, string> {
  const map: Record<string, string> = {};
  const list = Array.isArray(rawAttrs) ? rawAttrs : rawAttrs ? [rawAttrs] : [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const attrs = (obj['@attributes'] as Record<string, unknown> | undefined) ?? obj;
    const name = typeof attrs.name === 'string' ? attrs.name.toLowerCase() : '';
    const value = attrs.value !== undefined ? String(attrs.value) : '';
    if (name) {
      map[name] = value;
    }
  }
  return map;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function extractXmlTag(block: string, tagName: string): string {
  const match = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i').exec(block);
  return match ? decodeXmlEntities(match[1]) : '';
}

function extractXmlAttributes(block: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /<(?:newznab|torznab):attr\s+[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["'][^>]*\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(block)) !== null) {
    attrs[match[1].toLowerCase()] = decodeXmlEntities(match[2]);
  }
  return attrs;
}

function extractEnclosure(block: string): { url?: string; length?: number } {
  const match = /<enclosure\s+([^>]+)\/?>/i.exec(block);
  if (!match) return {};
  const attrStr = match[1];
  const urlMatch = /url=["']([^"']+)["']/i.exec(attrStr);
  const lenMatch = /length=["'](\d+)["']/i.exec(attrStr);
  return {
    url: urlMatch ? decodeXmlEntities(urlMatch[1]) : undefined,
    length: lenMatch ? Number(lenMatch[1]) : undefined,
  };
}

function parseXmlItems(
  xml: string,
  indexer: IndexerConfig,
  searchType: IndexerSearchType,
  blockedGuids: Set<string>,
  queryFilter?: string
): IndexerRelease[] {
  const items: IndexerRelease[] = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  const dlProtocol = protocolToDownloadProtocol(indexer.protocol);
  const terms = (queryFilter ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1);

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = extractXmlTag(block, 'title');
    if (!title) continue;

    // For RSS-only feeds (e.g. TorrentDay/IPTorrents direct RSS), apply client-side query matching
    if (indexer.rssOnly && terms.length > 0) {
      const titleLower = title.toLowerCase();
      if (!terms.every((t) => titleLower.includes(t))) {
        continue;
      }
    }

    const attrs = extractXmlAttributes(block);
    const enclosure = extractEnclosure(block);
    const link = extractXmlTag(block, 'link');
    const rawDownloadUrl = attrs.magneturl || enclosure.url || link;
    if (!rawDownloadUrl) continue;
    const downloadUrl = stripSecretParamsFromUrl(rawDownloadUrl);
    const guid =
      stripSecretParamsFromUrl(extractXmlTag(block, 'guid')) ||
      attrs.infohash ||
      downloadUrl ||
      `${indexer.id}:${title}`;

    const sizeBytes = Number(attrs.size || enclosure.length || 0);
    const pubDate = extractXmlTag(block, 'pubDate') || new Date().toISOString();
    const category = extractXmlTag(block, 'category') || attrs.category || 'General';
    const seeders = attrs.seeders !== undefined ? Number(attrs.seeders) : undefined;
    const peers = attrs.peers !== undefined ? Number(attrs.peers) : undefined;
    const leechers =
      peers !== undefined && seeders !== undefined ? Math.max(0, peers - seeders) : undefined;

    items.push({
      guid,
      title,
      protocol: dlProtocol,
      indexerId: indexer.id,
      indexerName: indexer.name,
      indexerPriority: indexer.priority,
      downloadUrl,
      infoHash: attrs.infohash || undefined,
      sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
      pubDate,
      seeders: Number.isFinite(seeders) ? seeders : undefined,
      leechers: Number.isFinite(leechers) ? leechers : undefined,
      category,
      mediaType: inferMediaType(searchType, category, title),
      isBlocked: blockedGuids.has(guid),
    });
  }

  return items;
}

function parseJsonItems(
  payload: unknown,
  indexer: IndexerConfig,
  searchType: IndexerSearchType,
  blockedGuids: Set<string>
): IndexerRelease[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as Record<string, unknown>;
  const channel = (root.channel as Record<string, unknown> | undefined) ?? root;
  const rawItems = channel.item;
  const list = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];
  const dlProtocol = protocolToDownloadProtocol(indexer.protocol);
  const results: IndexerRelease[] = [];

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title) continue;

    const attrMap = extractAttrMap(item.attr ?? item['newznab:attr'] ?? item['torznab:attr']);
    const enclosure = (item.enclosure as Record<string, unknown> | undefined)?.['@attributes'] as
      | Record<string, unknown>
      | undefined;

    const link = typeof item.link === 'string' ? item.link : '';
    const enclosureUrl = typeof enclosure?.url === 'string' ? enclosure.url : '';
    const rawDownloadUrl = attrMap.magneturl || enclosureUrl || link;
    if (!rawDownloadUrl) continue;
    const downloadUrl = stripSecretParamsFromUrl(rawDownloadUrl);

    const rawGuid = item.guid;
    const guidText =
      typeof rawGuid === 'string'
        ? rawGuid
        : typeof (rawGuid as Record<string, unknown> | undefined)?.['#text'] === 'string'
          ? String((rawGuid as Record<string, unknown>)['#text'])
          : attrMap.infohash || downloadUrl;
    const guid = stripSecretParamsFromUrl(guidText);

    const sizeBytes = Number(attrMap.size ?? enclosure?.length ?? item.size ?? 0);
    const pubDate =
      typeof item.pubDate === 'string' ? item.pubDate : new Date().toISOString();
    const category =
      typeof item.category === 'string'
        ? item.category
        : attrMap.category || 'General';
    const seeders = attrMap.seeders !== undefined ? Number(attrMap.seeders) : undefined;
    const peers = attrMap.peers !== undefined ? Number(attrMap.peers) : undefined;
    const leechers =
      peers !== undefined && seeders !== undefined ? Math.max(0, peers - seeders) : undefined;

    results.push({
      guid,
      title,
      protocol: dlProtocol,
      indexerId: indexer.id,
      indexerName: indexer.name,
      indexerPriority: indexer.priority,
      downloadUrl,
      infoHash: attrMap.infohash || undefined,
      sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
      pubDate,
      seeders: Number.isFinite(seeders) ? seeders : undefined,
      leechers: Number.isFinite(leechers) ? leechers : undefined,
      category,
      mediaType: inferMediaType(searchType, category, title),
      isBlocked: blockedGuids.has(guid),
    });
  }

  return results;
}

function normalizeApiEndpointUrl(url: URL, rssOnly?: boolean): URL {
  if (!rssOnly && (url.pathname === '' || url.pathname === '/')) {
    url.pathname = '/api';
  }
  return url;
}

export function buildIndexerSearchUrl(
  indexer: IndexerConfig,
  options: SearchQueryOptions
): URL {
  // Allow localhost/LAN for self-hosted Prowlarr/Jackett Torznab bridges while blocking metadata hosts
  const targetRaw = indexer.rssOnly && indexer.rssUrl ? indexer.rssUrl : indexer.url;
  const url = normalizeApiEndpointUrl(
    validateEndpointUrl(targetRaw, { allowLocalNetwork: true }),
    indexer.rssOnly
  );

  if (!indexer.rssOnly) {
    const searchType: IndexerSearchType = options.type ?? 'search';
    url.searchParams.set('t', searchType);
    url.searchParams.set('o', 'json');
    if (indexer.apiKey) {
      url.searchParams.set('apikey', indexer.apiKey);
    }
    if (options.query.trim().length > 0) {
      url.searchParams.set('q', options.query.trim());
    }
    if (searchType === 'tvsearch' && options.season) {
      url.searchParams.set('season', options.season.trim());
    }
    if (searchType === 'tvsearch' && options.ep) {
      url.searchParams.set('ep', options.ep.trim());
    }
    if (options.limitPerIndexer) {
      url.searchParams.set('limit', String(options.limitPerIndexer));
    }
  }

  return url;
}

function extractIndexerApiError(trimmed: string): string | null {
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const topError = parsed.error as Record<string, unknown> | string | undefined;
      if (typeof topError === 'string' && topError.trim()) {
        return topError.trim();
      }
      if (topError && typeof topError === 'object') {
        const attrs = (topError['@attributes'] as Record<string, unknown> | undefined) ?? topError;
        if (typeof attrs.description === 'string' && attrs.description.trim()) {
          return attrs.description.trim();
        }
        return 'Indexer API error';
      }

      const channel = parsed.channel as Record<string, unknown> | undefined;
      const account = channel?.account as Record<string, unknown> | undefined;
      const accountAttrs =
        (account?.['@attributes'] as Record<string, unknown> | undefined) ?? account;
      const accountStatus =
        typeof accountAttrs?.status === 'string' ? accountAttrs.status.trim() : '';
      if (
        accountStatus &&
        !['ok', 'active', 'valid', 'enabled'].includes(accountStatus.toLowerCase())
      ) {
        return accountStatus;
      }

      const channelError = channel?.error as Record<string, unknown> | string | undefined;
      if (typeof channelError === 'string' && channelError.trim()) {
        return channelError.trim();
      }
      if (channelError && typeof channelError === 'object') {
        const attrs =
          (channelError['@attributes'] as Record<string, unknown> | undefined) ?? channelError;
        if (typeof attrs.description === 'string' && attrs.description.trim()) {
          return attrs.description.trim();
        }
        return 'Indexer channel error';
      }
    } catch {
      return 'Invalid JSON response from indexer.';
    }
    return null;
  }

  if (trimmed.startsWith('<')) {
    const errMatch = /<error\b[^>]*description=["']([^"']+)["']/i.exec(trimmed);
    if (errMatch) {
      return decodeXmlEntities(errMatch[1]);
    }
    const codeMatch = /<error\b[^>]*code=["']([^"']+)["']/i.exec(trimmed);
    if (codeMatch) {
      return `API error code ${codeMatch[1]}`;
    }
  }

  return null;
}

async function querySingleIndexer(
  indexer: IndexerConfig,
  options: SearchQueryOptions,
  blockedGuids: Set<string>
): Promise<IndexerRelease[]> {
  const searchType: IndexerSearchType = options.type ?? 'search';
  const requestUrl = buildIndexerSearchUrl(indexer, options);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(requestUrl.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json, application/rss+xml, application/xml, text/xml;q=0.9',
        'User-Agent': 'VaultEngine/1.0',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const bodyText = await response.text();
    const trimmed = bodyText.trim();

    const apiErr = extractIndexerApiError(trimmed);
    if (apiErr) {
      throw new Error(apiErr);
    }

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed);
      return parseJsonItems(parsed, indexer, searchType, blockedGuids);
    }

    if (trimmed.startsWith('<')) {
      return parseXmlItems(trimmed, indexer, searchType, blockedGuids, options.query);
    }

    throw new Error('Unsupported response payload from indexer.');
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchAllIndexers(
  config: EngineConfig,
  options: SearchQueryOptions
): Promise<IndexerSearchResponse> {
  const blockedGuids = getBlockedGuidSet();
  const sortedIndexers = [...config.indexers].sort((a, b) => a.priority - b.priority);

  const collected: IndexerRelease[] = [];

  const indexerStatus = await Promise.all(
    sortedIndexers.map(async (indexer): Promise<IndexerSearchResponse['indexerStatus'][number]> => {
      const dlProtocol = protocolToDownloadProtocol(indexer.protocol);

      if (!indexer.enabled) {
        return {
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'skipped',
          count: 0,
          message: 'Disabled in config.json',
        };
      }

      if (dlProtocol === 'usenet' && !config.usenet.enabled) {
        return {
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'skipped',
          count: 0,
          message: 'Usenet protocol is toggled off',
        };
      }

      if (dlProtocol === 'torrent' && !config.torrent.enabled) {
        return {
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'skipped',
          count: 0,
          message: 'Torrent protocol is toggled off',
        };
      }

      if (
        options.protocolFilter &&
        options.protocolFilter !== 'all' &&
        dlProtocol !== options.protocolFilter
      ) {
        return {
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'skipped',
          count: 0,
          message: `Filtered out (${dlProtocol})`,
        };
      }

      try {
        const items = await querySingleIndexer(indexer, options, blockedGuids);
        collected.push(...items);
        return {
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'ok',
          count: items.length,
        };
      } catch (err) {
        const errMessage =
          err instanceof Error && err.message.trim().length > 0
            ? err.message.trim()
            : 'Indexer request failed';
        return {
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'error',
          count: 0,
          message: errMessage,
        };
      }
    })
  );

  // Deduplicate by GUID, preferring lower priority number (higher priority)
  collected.sort((a, b) => {
    if (a.indexerPriority !== b.indexerPriority) {
      return a.indexerPriority - b.indexerPriority;
    }
    return (b.seeders ?? 0) - (a.seeders ?? 0);
  });

  const seen = new Set<string>();
  const deduped = collected.filter((r) => {
    if (seen.has(r.guid)) return false;
    seen.add(r.guid);
    return true;
  });

  return {
    results: deduped,
    indexerStatus,
  };
}

export async function testIndexerConnection(
  indexer: IndexerConfig
): Promise<{ ok: boolean; message: string }> {
  try {
    const rawTarget = indexer.rssOnly && indexer.rssUrl ? indexer.rssUrl : indexer.url;
    if (!rawTarget.trim()) {
      return { ok: false, message: 'Endpoint URL is required.' };
    }

    const url = normalizeApiEndpointUrl(
      validateEndpointUrl(rawTarget, { allowLocalNetwork: true }),
      indexer.rssOnly
    );

    if (!indexer.rssOnly) {
      if (!indexer.apiKey || /^YOUR_/i.test(indexer.apiKey.trim())) {
        return {
          ok: false,
          message: 'Enter a valid API key before testing authentication.',
        };
      }
      // Use authenticated t=search&limit=1 probe instead of unauthenticated t=caps
      url.searchParams.set('t', 'search');
      url.searchParams.set('limit', '1');
      url.searchParams.set('o', 'json');
      url.searchParams.set('apikey', indexer.apiKey.trim());
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetch(url.toString(), {
        headers: {
          Accept: 'application/json, application/rss+xml, application/xml, text/xml;q=0.9',
          'User-Agent': 'VaultEngine/1.0',
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        return { ok: false, message: `HTTP ${res.status} ${res.statusText}` };
      }

      const trimmed = (await res.text()).trim();
      const apiErr = extractIndexerApiError(trimmed);
      if (apiErr) {
        return { ok: false, message: `Authentication failed: ${apiErr}` };
      }

      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        const channel = (parsed.channel as Record<string, unknown> | undefined) ?? parsed;
        const title =
          typeof channel.title === 'string' && channel.title.trim()
            ? channel.title.trim()
            : indexer.name;
        const items = parseJsonItems(parsed, indexer, 'search', new Set());
        return {
          ok: true,
          message: `Authenticated with ${title} (${indexer.protocol.toUpperCase()} verified · ${items.length} sample item)`,
        };
      }

      if (trimmed.startsWith('<')) {
        if (/^<!doctype\s+html|^<html\b/i.test(trimmed)) {
          return {
            ok: false,
            message: 'Endpoint returned an HTML page instead of an API feed (use /api path, e.g. https://api.nzbgeek.info/api).',
          };
        }
        if (!/<(?:rss|feed|caps)\b/i.test(trimmed)) {
          return { ok: false, message: 'Endpoint did not return a valid RSS/Newznab/Torznab feed.' };
        }
        const items = parseXmlItems(trimmed, indexer, 'search', new Set());
        return {
          ok: true,
          message: `Verified ${indexer.rssOnly ? 'RSS feed' : indexer.protocol.toUpperCase()} (${items.length} item${items.length === 1 ? '' : 's'} parsed)`,
        };
      }

      return { ok: false, message: 'Unexpected non-JSON/XML payload returned by endpoint.' };
    } finally {
      clearTimeout(timeout);
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Connection test failed',
    };
  }
}
