import React, { useMemo, useState } from 'react';
import { Check, Download, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { classifyReleaseCategory } from '../lib/classifyRelease.ts';
import { formatBytes, formatShortDate } from '../lib/format.ts';
import type {
  DownloadLinkValidationResult,
  DownloadProtocol,
  IndexerRelease,
  IndexerSearchResponse,
} from '../types.ts';

export interface IndexerSearchState {
  query: string;
  searchType: 'search' | 'tvsearch' | 'movie';
  protocol: 'all' | DownloadProtocol;
  season: string;
  ep: string;
  loading: boolean;
  response: IndexerSearchResponse | null;
  error: string | null;
  notice: string | null;
  grabbedGuids: Record<string, string>;
  validations: Record<string, DownloadLinkValidationResult>;
}

interface IndexerSearchViewProps {
  state: IndexerSearchState;
  onPatchState: (patch: Partial<IndexerSearchState>) => void;
  onRunSearch: (overrides?: {
    query?: string;
    searchType?: 'search' | 'tvsearch' | 'movie';
    protocol?: 'all' | DownloadProtocol;
    season?: string;
    ep?: string;
    notice?: string | null;
  }) => Promise<void>;
  onGrabRelease: (release: IndexerRelease) => Promise<{ ok: boolean; message: string }>;
}

export function IndexerSearchView({
  state,
  onPatchState,
  onRunSearch,
  onGrabRelease,
}: IndexerSearchViewProps) {
  const [grabbingGuid, setGrabbingGuid] = useState<string | null>(null);
  const [validatingGuid, setValidatingGuid] = useState<string | null>(null);
  const [resultFilter, setResultFilter] = useState('');

  const {
    query,
    searchType,
    protocol,
    season,
    ep,
    loading,
    response,
    error,
    notice,
    grabbedGuids,
    validations,
  } = state;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResultFilter('');
    await onRunSearch({ notice: null });
  };

  const handleValidate = async (release: IndexerRelease) => {
    setValidatingGuid(release.guid);
    try {
      const res = await fetch('/api/validate-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          downloadUrl: release.downloadUrl,
          protocol: release.protocol,
          indexerId: release.indexerId,
          indexerName: release.indexerName,
        }),
      });
      const data = (await res.json().catch(() => ({
        valid: false,
        protocol: release.protocol,
        status: 'FETCH_FAILED',
        reason: `Validation request failed (HTTP ${res.status})`,
        checkedAt: new Date().toISOString(),
      }))) as DownloadLinkValidationResult;

      onPatchState({
        validations: {
          ...validations,
          [release.guid]: data,
        },
      });
    } catch (err) {
      onPatchState({
        validations: {
          ...validations,
          [release.guid]: {
            valid: false,
            protocol: release.protocol,
            status: 'FETCH_FAILED',
            reason: err instanceof Error ? err.message : 'Unable to validate link.',
            checkedAt: new Date().toISOString(),
          },
        },
      });
    } finally {
      setValidatingGuid(null);
    }
  };

  const handleGrab = async (release: IndexerRelease) => {
    setGrabbingGuid(release.guid);
    try {
      const outcome = await onGrabRelease(release);
      if (outcome.ok) {
        onPatchState({
          grabbedGuids: {
            ...grabbedGuids,
            [release.guid]: outcome.message || 'Queued',
          },
        });
      } else {
        onPatchState({
          validations: {
            ...validations,
            [release.guid]: {
              valid: false,
              protocol: release.protocol,
              status: release.protocol === 'torrent' ? 'INVALID_TORRENT' : 'INVALID_NZB',
              reason: outcome.message,
              checkedAt: new Date().toISOString(),
            },
          },
        });
      }
    } finally {
      setGrabbingGuid(null);
    }
  };

  const filteredResults = useMemo(() => {
    if (!response) return [];
    const needle = resultFilter.trim().toLowerCase();
    if (!needle) return response.results;
    return response.results.filter((r) => {
      const targetCat =
        r.targetCategory ??
        classifyReleaseCategory({
          category: r.category,
          title: r.title,
          searchType,
        });
      return (
        r.title.toLowerCase().includes(needle) ||
        r.category.toLowerCase().includes(needle) ||
        targetCat.includes(needle) ||
        r.indexerName.toLowerCase().includes(needle)
      );
    });
  }, [response, resultFilter, searchType]);

  const activeStatuses = useMemo(
    () => (response ? response.indexerStatus.filter((idx) => idx.status !== 'skipped') : []),
    [response]
  );

  const skippedStatuses = useMemo(
    () => (response ? response.indexerStatus.filter((idx) => idx.status === 'skipped') : []),
    [response]
  );

  const filteredOutByProtocol = useMemo(
    () =>
      skippedStatuses.some(
        (idx) => idx.message && idx.message.toLowerCase().startsWith('filtered out')
      ),
    [skippedStatuses]
  );

  const errorStatuses = useMemo(
    () => activeStatuses.filter((idx) => idx.status === 'error'),
    [activeStatuses]
  );

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSubmit}
        className="rounded-lg border border-[#1e2530] bg-[#0d1117]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1a202b] px-5 py-3.5">
          <div>
            <h1 className="text-base font-semibold text-slate-100">Multi-Protocol Indexer Search</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Query enabled Newznab (Usenet) and Torznab / RSS (Torrent) indexers in priority order.
            </p>
          </div>
          <span className="font-mono text-[11px] text-cyan-400">
            t={searchType} · o=json
          </span>
        </div>

        <div className="p-5">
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
                  onChange={(e) => onPatchState({ query: e.target.value })}
                  placeholder="Severance S02E04 2160p, Tracker, Dune Part Two..."
                  className="w-full rounded-md border border-[#222a36] bg-[#090c11] py-2 pr-3 pl-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="w-full sm:w-36">
              <label
                htmlFor="search-type"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Query Endpoint
              </label>
              <select
                id="search-type"
                value={searchType}
                onChange={(e) =>
                  onPatchState({ searchType: e.target.value as 'search' | 'tvsearch' | 'movie' })
                }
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
                    onChange={(e) => onPatchState({ season: e.target.value })}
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
                    onChange={(e) => onPatchState({ ep: e.target.value })}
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
                onChange={(e) =>
                  onPatchState({ protocol: e.target.value as 'all' | DownloadProtocol })
                }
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

      {notice && (
        <div className="rounded-lg border border-cyan-500/35 bg-cyan-500/8 px-4 py-2.5 text-xs text-cyan-200">
          {notice}
        </div>
      )}

      {error && error.trim().length > 0 && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {errorStatuses.length > 0 && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {errorStatuses.map((idx) => (
            <div key={idx.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-rose-200">
                {idx.name} ({idx.protocol.toUpperCase()})
              </span>
              <span>{idx.message?.trim() || 'Indexer returned an error.'}</span>
            </div>
          ))}
        </div>
      )}

      {loading && !response && (
        <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-5">
          <div className="mb-3 text-xs text-cyan-300">Querying enabled indexers...</div>
          <div className="space-y-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-9 w-full animate-pulse rounded bg-[#141b25]" />
            ))}
          </div>
        </div>
      )}

      {!loading && !response && !error && (
        <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] px-6 py-10 text-center">
          <p className="text-sm font-medium text-slate-200">Ready to query configured indexers</p>
          <p className="mt-1 text-xs text-slate-400">
            Enter a movie, series, or release name above and press Search Indexers to inspect live
            Newznab and Torznab results.
          </p>
        </div>
      )}

      {response && (
        <div className="overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117]">
          {/* Compact Indexer Status & Quick Filter Header — keeps results immediately above the fold */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1a202b] bg-[#0a0e14] px-5 py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {activeStatuses.map((idx) => (
                <div key={idx.id} className="flex items-center gap-1.5">
                  <span className="font-medium text-slate-100">{idx.name}</span>
                  <span className="font-mono text-[11px] uppercase text-slate-500">
                    {idx.protocol}
                  </span>
                  {idx.status === 'ok' ? (
                    <span className="font-mono tabular-nums text-emerald-400">
                      {idx.count} result{idx.count === 1 ? '' : 's'}
                    </span>
                  ) : (
                    <span className="text-rose-400">
                      {idx.message?.trim() || 'Request failed'}
                    </span>
                  )}
                </div>
              ))}

              {skippedStatuses.length > 0 && (
                <span className="text-[11px] text-slate-500">
                  {skippedStatuses.length} skipped ({skippedStatuses.map((s) => s.name.split(' ')[0]).join(', ')})
                </span>
              )}
            </div>

            {response.results.length > 0 && (
              <div className="relative w-full sm:w-56">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="search"
                  value={resultFilter}
                  onChange={(e) => setResultFilter(e.target.value)}
                  placeholder="Filter returned releases..."
                  className="w-full rounded border border-[#222a36] bg-[#07090d] py-1 pr-2.5 pl-7 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#1a202b] bg-[#090d13] text-xs font-medium text-slate-400">
                  <th className="py-2.5 pr-3 pl-5">Release Title</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Indexer & Protocol</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Size</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Peers</th>
                  <th className="py-2.5 pr-5 pl-3 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a202b]">
                {filteredResults.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-400">
                      {response.results.length > 0 ? (
                        <div>
                          No returned releases match <span className="text-slate-200">&ldquo;{resultFilter}&rdquo;</span>.
                        </div>
                      ) : filteredOutByProtocol && protocol !== 'all' ? (
                        <div className="space-y-3">
                          <p>
                            No enabled indexers matched the <span className="font-mono text-slate-200">{protocol}</span>{' '}
                            protocol filter.
                          </p>
                          <button
                            type="button"
                            onClick={() => void onRunSearch({ protocol: 'all', notice: null })}
                            className="rounded border border-cyan-500/60 bg-cyan-500/15 px-3.5 py-1.5 font-mono text-xs font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-cyan-500/25"
                          >
                            Search All Protocols
                          </button>
                        </div>
                      ) : (
                        <div>
                          No releases returned for this query. Try broadening your terms or switching
                          to <span className="font-mono text-slate-200">t=search</span>.
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredResults.map((rel) => {
                    const isGrabbed = Boolean(grabbedGuids[rel.guid]);
                    const isGrabbing = grabbingGuid === rel.guid;
                    const isValidating = validatingGuid === rel.guid;
                    const check = validations[rel.guid];
                    const targetCategory =
                      rel.targetCategory ??
                      classifyReleaseCategory({
                        category: rel.category,
                        title: rel.title,
                        searchType,
                      });

                    return (
                      <tr key={rel.guid} className="transition-colors hover:bg-[#121822]">
                        <td className="max-w-lg py-3 pr-3 pl-5">
                          <div className="truncate text-sm font-medium text-slate-100">
                            {rel.title}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                            <span>{rel.category}</span>
                            <span
                              title={`Auto-detected target category: ${targetCategory}`}
                              className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium ${
                                targetCategory === 'series'
                                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                              }`}
                            >
                              &rarr; {targetCategory}
                            </span>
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
                            {isGrabbed && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-medium text-emerald-400">
                                  {grabbedGuids[rel.guid]}
                                </span>
                              </>
                            )}
                          </div>
                          {check && (
                            <div
                              className={`mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[11px] ${
                                check.valid ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {check.valid ? (
                                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                              )}
                              {check.valid ? (
                                check.protocol === 'usenet' ? (
                                  <span>
                                    Valid NZB · {check.fileCount ?? 0} files ·{' '}
                                    {(check.segmentCount ?? 0).toLocaleString()} segments
                                    {check.estimatedBytes
                                      ? ` · ${formatBytes(check.estimatedBytes)}`
                                      : ''}
                                    {check.hasPassword ? ' · Passworded' : ''}
                                  </span>
                                ) : (
                                  <span>
                                    Valid {check.infoHash ? 'Magnet' : '.torrent'}
                                    {check.trackerCount !== undefined
                                      ? ` · ${check.trackerCount} tracker${check.trackerCount === 1 ? '' : 's'}`
                                      : ''}
                                    {check.infoHash ? ` · ${check.infoHash.slice(0, 12)}…` : ''}
                                  </span>
                                )
                              ) : (
                                <span>{check.reason || 'Download link failed validation.'}</span>
                              )}
                            </div>
                          )}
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
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isValidating || isGrabbing}
                              onClick={() => handleValidate(rel)}
                              title="Fetch & validate NZB XML or torrent payload before queuing"
                              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors disabled:opacity-50 ${
                                check
                                  ? check.valid
                                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400'
                                    : 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:border-rose-400'
                                  : 'border-[#222a36] bg-[#090c11] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300'
                              }`}
                            >
                              {check && !check.valid ? (
                                <ShieldAlert className="h-3 w-3" />
                              ) : (
                                <ShieldCheck className="h-3 w-3" />
                              )}
                              {isValidating ? 'Checking...' : check?.valid ? 'Valid' : 'Verify'}
                            </button>

                            <button
                              type="button"
                              disabled={rel.isBlocked || isGrabbing}
                              onClick={() => handleGrab(rel)}
                              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 font-mono text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:border-[#222a36] disabled:bg-[#0a0e14] disabled:text-slate-500 ${
                                isGrabbed
                                  ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-300 hover:border-emerald-400 hover:bg-emerald-500/20'
                                  : 'border-cyan-500/50 bg-cyan-500/12 text-cyan-300 hover:border-cyan-400 hover:bg-cyan-500/20'
                              }`}
                            >
                              {isGrabbed ? (
                                <Check className="h-3 w-3" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              {rel.isBlocked
                                ? 'Blocked'
                                : isGrabbing
                                  ? 'Validating...'
                                  : isGrabbed
                                    ? 'Queued'
                                    : 'Grab'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
