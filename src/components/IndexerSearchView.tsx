import React, { useEffect, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { formatBytes, formatShortDate } from '../lib/format.ts';
import type { DownloadProtocol, IndexerRelease, IndexerSearchResponse } from '../types.ts';

export interface InitialIndexerSearch {
  query: string;
  type: 'search' | 'tvsearch' | 'movie';
  protocol: 'all' | DownloadProtocol;
  nonce: number;
}

interface IndexerSearchViewProps {
  initialSearch?: InitialIndexerSearch | null;
  onGrabRelease: (release: IndexerRelease) => Promise<void>;
}

export function IndexerSearchView({ initialSearch, onGrabRelease }: IndexerSearchViewProps) {
  const [query, setQuery] = useState(initialSearch?.query ?? '');
  const [searchType, setSearchType] = useState<'search' | 'tvsearch' | 'movie'>(
    initialSearch?.type ?? 'search'
  );
  const [protocol, setProtocol] = useState<'all' | DownloadProtocol>(
    initialSearch?.protocol ?? 'all'
  );
  const [season, setSeason] = useState('');
  const [ep, setEp] = useState('');
  const [loading, setLoading] = useState(false);
  const [grabbingGuid, setGrabbingGuid] = useState<string | null>(null);
  const [response, setResponse] = useState<IndexerSearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!initialSearch) return;
    setQuery(initialSearch.query);
    setSearchType(initialSearch.type);
    setProtocol(initialSearch.protocol);
  }, [initialSearch]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('q', query.trim());
      params.set('type', searchType);
      params.set('protocol', protocol);
      if (searchType === 'tvsearch' && season.trim()) params.set('season', season.trim());
      if (searchType === 'tvsearch' && ep.trim()) params.set('ep', ep.trim());

      const res = await fetch(`/api/search?${params.toString()}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Search failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as IndexerSearchResponse;
      setResponse(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Indexer search failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGrab = async (release: IndexerRelease) => {
    setGrabbingGuid(release.guid);
    try {
      await onGrabRelease(release);
    } finally {
      setGrabbingGuid(null);
    }
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSearch}
        className="rounded-lg border border-[#1e2530] bg-[#0d1117]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1a202b] px-6 py-4">
          <div>
            <h1 className="text-base font-semibold text-slate-100">Multi-Protocol Indexer Search</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Fan out across enabled Newznab (Usenet) and Torznab / RSS (Torrent) indexers by
              priority.
            </p>
          </div>
          <span className="font-mono text-[11px] text-cyan-400">
            t={searchType} · o=json
          </span>
        </div>

        <div className="p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <div className="flex-1">
              <label
                htmlFor="indexer-query"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Release Query
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  id="indexer-query"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Severance S02E04 2160p, Dune Part Two REMUX..."
                  className="w-full rounded-md border border-[#222a36] bg-[#090c11] py-2 pr-3 pl-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="w-full sm:w-40">
              <label
                htmlFor="search-type"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Query Endpoint
              </label>
              <select
                id="search-type"
                value={searchType}
                onChange={(e) => setSearchType(e.target.value as 'search' | 'tvsearch' | 'movie')}
                className="w-full rounded-md border border-[#222a36] bg-[#090c11] px-3 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              >
                <option value="search">t=search</option>
                <option value="tvsearch">t=tvsearch</option>
                <option value="movie">t=movie</option>
              </select>
            </div>

            {searchType === 'tvsearch' && (
              <div className="flex gap-2">
                <div className="w-20">
                  <label
                    htmlFor="tv-season"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Season
                  </label>
                  <input
                    id="tv-season"
                    type="text"
                    value={season}
                    onChange={(e) => setSeason(e.target.value)}
                    placeholder="2"
                    className="w-full rounded-md border border-[#222a36] bg-[#090c11] px-2.5 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div className="w-20">
                  <label htmlFor="tv-ep" className="mb-1.5 block text-xs font-medium text-slate-300">
                    Episode
                  </label>
                  <input
                    id="tv-ep"
                    type="text"
                    value={ep}
                    onChange={(e) => setEp(e.target.value)}
                    placeholder="4"
                    className="w-full rounded-md border border-[#222a36] bg-[#090c11] px-2.5 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="w-full sm:w-44">
              <label
                htmlFor="search-protocol"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Protocol Scope
              </label>
              <select
                id="search-protocol"
                value={protocol}
                onChange={(e) => setProtocol(e.target.value as 'all' | DownloadProtocol)}
                className="w-full rounded-md border border-[#222a36] bg-[#090c11] px-3 py-2 text-xs font-medium text-slate-100 focus:border-cyan-400 focus:outline-none"
              >
                <option value="all">Newznab + Torznab</option>
                <option value="usenet">Newznab (Usenet)</option>
                <option value="torrent">Torznab (Torrent)</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="rounded border border-cyan-500/60 bg-cyan-500/15 px-5 py-2 font-mono text-xs font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-cyan-500/25 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {loading ? 'Querying...' : 'Search Indexers'}
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {response && (
        <div className="space-y-4">
          <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] px-6 py-4">
            <h3 className="text-xs font-semibold text-slate-200">Indexer Query Summary</h3>
            <div className="mt-3 divide-y divide-[#1a202b] text-xs">
              {response.indexerStatus.map((idx) => (
                <div
                  key={idx.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-100">{idx.name}</span>
                    <span aria-hidden="true" className="text-slate-600">
                      ·
                    </span>
                    <span className="font-mono text-[11px] uppercase text-slate-400">
                      {idx.protocol}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {idx.status === 'ok' && (
                      <span className="font-mono tabular-nums text-emerald-400">
                        OK ({idx.count} results)
                      </span>
                    )}
                    {idx.status === 'skipped' && (
                      <span className="text-slate-500">Skipped — {idx.message}</span>
                    )}
                    {idx.status === 'error' && (
                      <span className="text-rose-400">Error — {idx.message}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117]">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#1a202b] bg-[#0a0e14] text-xs font-medium text-slate-400">
                    <th className="py-3 pr-3 pl-5">Release Title</th>
                    <th className="px-3 py-3 whitespace-nowrap">Indexer & Protocol</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Size</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Peers</th>
                    <th className="py-3 pr-5 pl-3 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a202b]">
                  {response.results.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-400">
                        No releases returned. Verify indexer API keys in Configuration or widen your
                        search terms.
                      </td>
                    </tr>
                  ) : (
                    response.results.map((rel) => (
                      <tr key={rel.guid} className="transition-colors hover:bg-[#121822]">
                        <td className="max-w-lg py-3 pr-3 pl-5">
                          <div className="truncate text-sm font-medium text-slate-100">
                            {rel.title}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
                            <span>{rel.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-slate-500">
                              {formatShortDate(rel.pubDate)}
                            </span>
                            {rel.isBlocked && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-medium text-rose-400">Blocklisted</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="text-xs font-medium text-slate-200">
                            {rel.indexerName}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {rel.protocol === 'torrent' ? 'Torrent (Torznab)' : 'Usenet (Newznab)'}{' '}
                            · P{rel.indexerPriority}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-200 whitespace-nowrap">
                          {formatBytes(rel.sizeBytes)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-400 whitespace-nowrap">
                          {rel.protocol === 'torrent' && rel.seeders !== undefined
                            ? `${rel.seeders} S / ${rel.leechers ?? 0} L`
                            : 'Usenet'}
                        </td>
                        <td className="py-3 pr-5 pl-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={rel.isBlocked || grabbingGuid === rel.guid}
                            onClick={() => handleGrab(rel)}
                            className="inline-flex items-center gap-1.5 rounded border border-cyan-500/50 bg-cyan-500/12 px-3 py-1.5 font-mono text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:border-[#222a36] disabled:bg-[#0a0e14] disabled:text-slate-500"
                          >
                            <Download className="h-3 w-3" />
                            {rel.isBlocked
                              ? 'Blocked'
                              : grabbingGuid === rel.guid
                                ? 'Sending...'
                                : 'Grab'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
