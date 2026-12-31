import React, { useState } from 'react';
import {
  Film,
  LayoutGrid,
  List,
  Plus,
  Search,
  Trash2,
  Tv,
} from 'lucide-react';
import type {
  LibraryItem,
  LibraryMediaType,
  LibraryStatus,
  OverviewResponse,
  ProtocolPreference,
} from '../types.ts';
import { ToggleSwitch } from './ToggleSwitch.tsx';

interface LibraryViewProps {
  items: LibraryItem[];
  overview: OverviewResponse | null;
  loading: boolean;
  mediaFilter: 'all' | LibraryMediaType;
  monitoredFilter: 'all' | 'true' | 'false';
  searchQuery: string;
  onMediaFilterChange: (value: 'all' | LibraryMediaType) => void;
  onMonitoredFilterChange: (value: 'all' | 'true' | 'false') => void;
  onSearchQueryChange: (value: string) => void;
  onOpenAddLibrary: () => void;
  onToggleMonitored: (item: LibraryItem) => Promise<void>;
  onUpdateProtocolPref: (item: LibraryItem, pref: ProtocolPreference) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onSearchIndexersForItem: (item: LibraryItem) => void;
  onInspectItem?: (item: LibraryItem) => void;
}

function getLibraryStatusMeta(status: LibraryStatus): { label: string; className: string } {
  switch (status) {
    case 'available':
      return { label: 'In Vault', className: 'text-emerald-400 font-medium' };
    case 'seeding':
      return { label: 'Seeding on SSD', className: 'text-cyan-400 font-medium' };
    case 'downloading':
      return { label: 'Downloading', className: 'text-slate-100 font-medium' };
    case 'continuing':
      return { label: 'Continuing', className: 'text-cyan-400 font-medium' };
    case 'wanted':
      return { label: 'Wanted', className: 'text-amber-400 font-medium' };
    case 'ended':
      return { label: 'Ended', className: 'text-slate-400 font-medium' };
  }
}

function getProtocolPrefLabel(pref: ProtocolPreference): string {
  if (pref === 'usenet') return 'Usenet only';
  if (pref === 'torrent') return 'Torrent only';
  return 'Usenet + Torrent';
}

function PosterFrame({ item }: { item: LibraryItem }) {
  const [failed, setFailed] = useState(false);

  if (item.poster_url && !failed) {
    return (
      <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#090c11]">
        <img
          src={item.poster_url}
          alt={`${item.title} (${item.year}) poster`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#07090d]/90 via-[#07090d]/35 to-transparent" />
        <div className="pointer-events-none absolute right-3 bottom-2.5 left-3 flex items-center justify-between text-[11px] font-medium text-slate-100">
          <span className="font-mono tabular-nums">{item.year}</span>
          <span className="font-mono text-cyan-300">
            {item.media_type === 'tv' ? `${item.seasons_count}S` : 'FILM'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex aspect-[3/4] w-full flex-col justify-between bg-[#090d14] p-4 text-slate-100">
      <div className="flex items-center justify-between text-[11px] text-slate-400">
        <span className="font-mono tabular-nums">{item.year}</span>
        {item.media_type === 'tv' ? (
          <Tv className="h-3.5 w-3.5 text-cyan-400" />
        ) : (
          <Film className="h-3.5 w-3.5 text-cyan-400" />
        )}
      </div>
      <div>
        <div className="font-display text-base leading-snug font-semibold text-slate-100">
          {item.title}
        </div>
        <div className="mt-1 text-[11px] text-slate-400">{item.quality_profile}</div>
      </div>
    </div>
  );
}

export function LibraryView({
  items,
  overview,
  loading,
  mediaFilter,
  monitoredFilter,
  searchQuery,
  onMediaFilterChange,
  onMonitoredFilterChange,
  onSearchQueryChange,
  onOpenAddLibrary,
  onToggleMonitored,
  onUpdateProtocolPref,
  onDelete,
  onSearchIndexersForItem,
  onInspectItem,
}: LibraryViewProps) {
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [busyId, setBusyId] = useState<number | null>(null);

  const runAction = async (id: number, fn: () => Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Main Obsidian Summary Panel */}
      <section className="rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1a202b] px-6 py-4">
          <div>
            <h1 className="text-base font-semibold text-slate-100">Followed Media Library</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Track movies and ongoing series across Newznab and Torznab indexers with vault sync.
            </p>
          </div>
          <div className="font-mono text-[11px] tracking-wide text-cyan-400">
            VAULT: {overview?.rclone.remoteName ?? 'the_vault'}:{overview?.rclone.remotePath ?? 'media'}
          </div>
        </div>

        <div className="grid grid-cols-2 divide-y divide-[#1a202b] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-6 py-4">
            <div className="text-xs font-medium text-slate-400">Total Followed</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-slate-100">
                {overview?.library?.total ?? items.length}
              </span>
              <span className="text-xs text-slate-400 tabular-nums">
                {overview?.library?.monitored ?? items.filter((i) => i.monitored).length} monitored
              </span>
            </div>
          </div>

          <div className="px-6 py-4">
            <div className="text-xs font-medium text-slate-400">Movies</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-slate-100">
                {overview?.library?.movies ?? items.filter((i) => i.media_type === 'movie').length}
              </span>
              <span className="font-mono text-xs text-slate-500">t=movie</span>
            </div>
          </div>

          <div className="px-6 py-4">
            <div className="text-xs font-medium text-slate-400">TV Series</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-cyan-400">
                {overview?.library?.series ?? items.filter((i) => i.media_type === 'tv').length}
              </span>
              <span className="font-mono text-xs text-slate-500">t=tvsearch</span>
            </div>
          </div>

          <div className="flex items-center justify-between px-6 py-4">
            <div>
              <div className="text-xs font-medium text-slate-400">Active Pipelines</div>
              <div className="mt-1 font-mono text-xs text-slate-300">
                {overview?.protocols.usenetEnabled ? 'Usenet' : 'Usenet Off'}
                <span className="mx-1.5 text-slate-600">/</span>
                {overview?.protocols.torrentEnabled ? 'Torrent' : 'Torrent Off'}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenAddLibrary}
              className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/10 px-3 py-1.5 font-mono text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Follow
            </button>
          </div>
        </div>
      </section>

      {/* Segmented Filter & View Bar matching screenshot's dark track + cyan-outlined active tab */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div
            className="inline-flex items-center rounded-md border border-[#1e2530] bg-[#0a0e14] p-1"
            role="tablist"
          >
            {(
              [
                { key: 'all', label: 'All Followed' },
                { key: 'movie', label: 'Movies' },
                { key: 'tv', label: 'Series' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={mediaFilter === tab.key}
                onClick={() => onMediaFilterChange(tab.key)}
                className={`rounded px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mediaFilter === tab.key
                    ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by monitoring state"
            value={monitoredFilter}
            onChange={(e) =>
              onMonitoredFilterChange(e.target.value as 'all' | 'true' | 'false')
            }
            className="rounded-md border border-[#1e2530] bg-[#0d1117] px-3 py-1.5 text-xs font-medium text-slate-300 focus:border-cyan-400 focus:outline-none"
          >
            <option value="all">All Monitoring States</option>
            <option value="true">Monitored Only</option>
            <option value="false">Paused Only</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64 sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Filter title, IMDb, or profile..."
              className="w-full rounded-md border border-[#1e2530] bg-[#0d1117] py-1.5 pr-3 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </div>

          <div className="inline-flex items-center rounded-md border border-[#1e2530] bg-[#0a0e14] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Poster grid view"
              className={`rounded p-1.5 transition-colors ${
                viewMode === 'grid'
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Compact list view"
              className={`rounded p-1.5 transition-colors ${
                viewMode === 'table'
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Empty & Loading States */}
      {loading && items.length === 0 ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-64 animate-pulse rounded-lg border border-[#1e2530] bg-[#0d1117]"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-100">No followed titles match this view</p>
          <p className="mt-1 text-xs text-slate-400">
            Follow movies or TV series to track episode completion, preferred protocols, and vault
            availability.
          </p>
          <button
            type="button"
            onClick={onOpenAddLibrary}
            className="mt-4 rounded border border-cyan-500/60 bg-cyan-500/10 px-4 py-2 font-mono text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/20 whitespace-nowrap"
          >
            Follow Movie or Series
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const statusMeta = getLibraryStatusMeta(item.status);
            const isBusy = busyId === item.id;
            const epPercent =
              item.episodes_total > 0
                ? Math.min(100, Math.round((item.episodes_have / item.episodes_total) * 100))
                : 0;

            return (
              <article
                key={item.id}
                className="group flex overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117] transition-colors hover:border-[#2c3748]"
              >
                <button
                  type="button"
                  onClick={() => onInspectItem?.(item)}
                  className="w-32 shrink-0 border-r border-[#1a202b] text-left focus-visible:outline-none sm:w-36"
                >
                  <PosterFrame item={item} />
                </button>

                <div className="flex min-w-0 flex-1 flex-col justify-between p-4">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onInspectItem?.(item)}
                        className="min-w-0 text-left focus-visible:outline-none"
                      >
                        <h3 className="truncate text-sm font-semibold text-slate-100 hover:text-cyan-200">
                          {item.title}
                        </h3>
                      </button>
                      <ToggleSwitch
                        checked={item.monitored}
                        disabled={isBusy}
                        ariaLabel={
                          item.monitored
                            ? `Pause monitoring ${item.title}`
                            : `Resume monitoring ${item.title}`
                        }
                        onChange={() => void runAction(item.id, () => onToggleMonitored(item))}
                      />
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                      <span>{item.media_type === 'tv' ? 'Series' : 'Movie'}</span>
                      <span aria-hidden="true">·</span>
                      <span className={statusMeta.className}>{statusMeta.label}</span>
                      {!item.monitored && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500">Paused</span>
                        </>
                      )}
                    </div>

                    <div className="mt-2 truncate font-mono text-[11px] text-slate-300">
                      {item.quality_profile}
                    </div>

                    {item.media_type === 'tv' ? (
                      <div className="mt-3">
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>Episodes in vault</span>
                          <span className="font-mono tabular-nums text-cyan-300">
                            {item.episodes_have} / {item.episodes_total}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#171e29]">
                          <div
                            className="h-full rounded-full bg-cyan-400"
                            style={{ width: `${epPercent}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 truncate font-mono text-[11px] text-slate-500">
                        {item.vault_path ?? 'Not yet archived in vault'}
                      </div>
                    )}

                    {item.notes && (
                      <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                        {item.notes}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#1a202b] pt-3">
                    <select
                      aria-label={`Protocol preference for ${item.title}`}
                      disabled={isBusy}
                      value={item.protocol_preference}
                      onChange={(e) =>
                        runAction(item.id, () =>
                          onUpdateProtocolPref(item, e.target.value as ProtocolPreference)
                        )
                      }
                      className="rounded border border-[#222a36] bg-[#090c11] px-2 py-1 text-[11px] font-medium text-slate-300 focus:border-cyan-400 focus:outline-none"
                    >
                      <option value="any">Any</option>
                      <option value="usenet">Usenet</option>
                      <option value="torrent">Torrent</option>
                    </select>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSearchIndexersForItem(item)}
                        className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20 whitespace-nowrap"
                      >
                        <Search className="h-3 w-3" />
                        Search
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runAction(item.id, () => onDelete(item.id))}
                        aria-label={`Unfollow ${item.title}`}
                        className="rounded border border-[#222a36] bg-[#090c11] p-1.5 text-slate-400 transition-colors hover:border-rose-500/50 hover:text-rose-400 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117]">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#1a202b] bg-[#0a0e14] text-xs font-medium text-slate-400">
                  <th className="py-3 pr-3 pl-5">Title</th>
                  <th className="px-3 py-3 whitespace-nowrap">Type & Year</th>
                  <th className="px-3 py-3 whitespace-nowrap">Quality & Protocol</th>
                  <th className="px-3 py-3 whitespace-nowrap">Progress / Status</th>
                  <th className="px-3 py-3 whitespace-nowrap">Monitoring</th>
                  <th className="py-3 pr-5 pl-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a202b]">
                {items.map((item) => {
                  const statusMeta = getLibraryStatusMeta(item.status);
                  const isBusy = busyId === item.id;
                  return (
                    <tr key={item.id} className="transition-colors hover:bg-[#121822]">
                      <td className="max-w-sm py-3.5 pr-3 pl-5">
                        <div className="truncate text-sm font-medium text-slate-100">
                          {item.title}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                          {item.vault_path ?? item.imdb_id ?? 'Awaiting release'}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap text-xs text-slate-300">
                        {item.media_type === 'tv' ? 'TV Series' : 'Movie'}
                        <span className="mx-1.5 text-slate-600">·</span>
                        <span className="font-mono tabular-nums">{item.year}</span>
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <div className="text-xs text-slate-200">{item.quality_profile}</div>
                        <div className="text-[11px] text-slate-400">
                          {getProtocolPrefLabel(item.protocol_preference)}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <div className={`text-xs ${statusMeta.className}`}>{statusMeta.label}</div>
                        {item.media_type === 'tv' && (
                          <div className="font-mono text-[11px] tabular-nums text-slate-400">
                            {item.episodes_have} / {item.episodes_total} eps · {item.seasons_count}S
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <ToggleSwitch
                          checked={item.monitored}
                          disabled={isBusy}
                          ariaLabel={`Toggle monitoring for ${item.title}`}
                          onChange={() => void runAction(item.id, () => onToggleMonitored(item))}
                        />
                      </td>
                      <td className="py-3.5 pr-5 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSearchIndexersForItem(item)}
                            className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 hover:border-cyan-400 hover:bg-cyan-500/20"
                          >
                            <Search className="h-3 w-3" />
                            Search
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => runAction(item.id, () => onDelete(item.id))}
                            aria-label={`Unfollow ${item.title}`}
                            className="rounded border border-[#222a36] bg-[#090c11] p-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
