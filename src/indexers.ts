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
    const guid = extractXmlTag(block, 'guid') || attrs.infohash || link || `${indexer.id}:${title}`;
    const downloadUrl = attrs.magneturl || enclosure.url || link;
    if (!downloadUrl) continue;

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
    const downloadUrl = attrMap.magneturl || enclosureUrl || link;
    if (!downloadUrl) continue;

    const rawGuid = item.guid;
    const guid =
      typeof rawGuid === 'string'
        ? rawGuid
        : typeof (rawGuid as Record<string, unknown> | undefined)?.['#text'] === 'string'
          ? String((rawGuid as Record<string, unknown>)['#text'])
          : attrMap.infohash || downloadUrl;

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

export function buildIndexerSearchUrl(
  indexer: IndexerConfig,
  options: SearchQueryOptions
): URL {
  // Allow localhost/LAN for self-hosted Prowlarr/Jackett Torznab bridges while blocking metadata hosts
  const targetRaw = indexer.rssOnly && indexer.rssUrl ? indexer.rssUrl : indexer.url;
  const url = validateEndpointUrl(targetRaw, { allowLocalNetwork: true });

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

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && '@attributes' in parsed && 'error' in parsed) {
        throw new Error('Indexer returned an API error (verify API key).');
      }
      return parseJsonItems(parsed, indexer, searchType, blockedGuids);
    }

    if (trimmed.startsWith('<')) {
      const errMatch = /<error\b[^>]*description=["']([^"']+)["']/i.exec(trimmed);
      if (errMatch) {
        throw new Error(`Indexer API error: ${errMatch[1]}`);
      }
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

  const indexerStatus: IndexerSearchResponse['indexerStatus'] = [];
  const collected: IndexerRelease[] = [];

  await Promise.all(
    sortedIndexers.map(async (indexer) => {
      const dlProtocol = protocolToDownloadProtocol(indexer.protocol);

      if (!indexer.enabled) {
        indexerStatus.push({
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'skipped',
          count: 0,
          message: 'Disabled in config.json',
        });
        return;
      }

      if (dlProtocol === 'usenet' && !config.usenet.enabled) {
        indexerStatus.push({
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'skipped',
          count: 0,
          message: 'Usenet protocol is toggled off',
        });
        return;
      }

      if (dlProtocol === 'torrent' && !config.torrent.enabled) {
        indexerStatus.push({
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'skipped',
          count: 0,
          message: 'Torrent protocol is toggled off',
        });
        return;
      }

      if (options.protocolFilter && options.protocolFilter !== 'all' && dlProtocol !== options.protocolFilter) {
        indexerStatus.push({
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'skipped',
          count: 0,
          message: `Filtered out (${dlProtocol})`,
        });
        return;
      }

      try {
        const items = await querySingleIndexer(indexer, options, blockedGuids);
        collected.push(...items);
        indexerStatus.push({
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'ok',
          count: items.length,
        });
      } catch (err) {
        indexerStatus.push({
          id: indexer.id,
          name: indexer.name,
          protocol: indexer.protocol,
          status: 'error',
          count: 0,
          message: err instanceof Error ? err.message : 'Indexer request failed',
        });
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
    const url = validateEndpointUrl(
      indexer.rssOnly && indexer.rssUrl ? indexer.rssUrl : indexer.url,
      { allowLocalNetwork: true }
    );
    if (!indexer.rssOnly) {
      url.searchParams.set('t', 'caps');
      url.searchParams.set('o', 'json');
      if (indexer.apiKey) {
        url.searchParams.set('apikey', indexer.apiKey);
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetch(url.toString(), {
        headers: { 'User-Agent': 'VaultEngine/1.0' },
        signal: controller.signal,
      });
      if (!res.ok) {
        return { ok: false, message: `HTTP ${res.status} ${res.statusText}` };
      }
      return { ok: true, message: `Reachable (${indexer.protocol.toUpperCase()} endpoint responded HTTP ${res.status})` };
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
