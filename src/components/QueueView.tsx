import React, { useState } from 'react';
import {
  ArrowRightLeft,
  Ban,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  formatBytes,
  formatSeedHours,
  formatShortDate,
  getSeedStatusLabel,
  getStatusDisplay,
} from '../lib/format.ts';
import type { DownloadProtocol, OverviewResponse, QueueItem, QueueStatus } from '../types.ts';

interface QueueViewProps {
  items: QueueItem[];
  overview: OverviewResponse | null;
  loading: boolean;
  protocolFilter: 'all' | DownloadProtocol;
  statusFilter: 'all' | QueueStatus;
  searchQuery: string;
  onProtocolFilterChange: (value: 'all' | DownloadProtocol) => void;
  onStatusFilterChange: (value: 'all' | QueueStatus) => void;
  onSearchQueryChange: (value: string) => void;
  onOpenAddModal: () => void;
  onRunTransfer: (id: number) => Promise<void>;
  onSeedTick: (id: number, ratioDelta?: number, hoursDelta?: number) => Promise<void>;
  onRetry: (id: number) => Promise<void>;
  onBlocklist: (id: number) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}

export function QueueView({
  items,
  overview,
  loading,
  protocolFilter,
  statusFilter,
  searchQuery,
  onProtocolFilterChange,
  onStatusFilterChange,
  onSearchQueryChange,
  onOpenAddModal,
  onRunTransfer,
  onSeedTick,
  onRetry,
  onBlocklist,
  onDelete,
}: QueueViewProps) {
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const runAction = async (id: number, fn: () => Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  const minRatio = overview?.seedPolicy.minSeedRatio ?? 1.5;
  const minHours = overview?.seedPolicy.minSeedTimeHours ?? 72;

  return (
    <div className="space-y-6">
      {/* Unified KPI Panel */}
      <section className="rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1a202b] px-6 py-4">
          <div>
            <h1 className="text-base font-semibold text-slate-100">Unified Download Queue</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Shared orchestration for Usenet (NZBGet) and Torrent (qBittorrent) pipelines.
            </p>
          </div>
          <div className="font-mono text-[11px] tracking-wide text-cyan-400">
            SEED GATE: {minRatio.toFixed(2)}X / {minHours}H
          </div>
        </div>

        <div className="grid grid-cols-2 divide-y divide-[#1a202b] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-6 py-4">
            <div className="text-xs font-medium text-slate-400">Total Jobs</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-slate-100">
                {overview?.counts.total ?? 0}
              </span>
              <span className="text-xs text-slate-400 tabular-nums">
                {overview?.counts.usenet ?? 0} Usenet · {overview?.counts.torrent ?? 0} Torrent
              </span>
            </div>
          </div>

          <div className="px-6 py-4">
            <div className="text-xs font-medium text-slate-400">Active Transfers</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-slate-100">
                {overview?.counts.downloading ?? 0}
              </span>
              <span className="text-xs text-slate-400">
                {overview?.rclone.dryRun ? 'Dry-run mode' : `Live to ${overview?.rclone.remoteName}`}
              </span>
            </div>
          </div>

          <div className="px-6 py-4">
            <div className="text-xs font-medium text-slate-400">Seeding on SSD</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-cyan-400">
                {overview?.counts.seeding ?? 0}
              </span>
              <span className="text-xs text-slate-400">rclone copy retained</span>
            </div>
          </div>

          <div className="px-6 py-4">
            <div className="text-xs font-medium text-slate-400">Vault Completed</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-emerald-400">
                {overview?.counts.completed ?? 0}
              </span>
              <span className="text-xs text-slate-400 tabular-nums">
                {overview?.counts.failed ?? 0} failed · {overview?.counts.blocklisted ?? 0} blocked
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Filter Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div
            className="inline-flex items-center rounded-md border border-[#1e2530] bg-[#0a0e14] p-1"
            role="tablist"
          >
            {(
              [
                { key: 'all', label: 'All Protocols' },
                { key: 'usenet', label: 'Usenet' },
                { key: 'torrent', label: 'Torrent' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={protocolFilter === tab.key}
                onClick={() => onProtocolFilterChange(tab.key)}
                className={`rounded px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  protocolFilter === tab.key
                    ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by job status"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value as 'all' | QueueStatus)}
            className="rounded-md border border-[#1e2530] bg-[#0d1117] px-3 py-1.5 text-xs font-medium text-slate-300 focus:border-cyan-400 focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="queued">Queued</option>
            <option value="downloading">Downloading</option>
            <option value="seeding">Seeding</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
            <option value="blocked">Blocked</option>
          </select>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Filter title, indexer, or hash..."
            className="w-full rounded-md border border-[#1e2530] bg-[#0d1117] py-1.5 pr-3 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
          />
        </div>
      </div>

      {/* Unified Queue Table */}
      <div className="overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#1a202b] bg-[#0a0e14] text-xs font-medium text-slate-400">
                <th className="py-3 pr-3 pl-5">Release</th>
                <th className="px-3 py-3 whitespace-nowrap">Protocol & Client</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Size</th>
                <th className="px-3 py-3 whitespace-nowrap">Status & Mover</th>
                <th className="px-3 py-3 whitespace-nowrap">Seeding Lifecycle</th>
                <th className="py-3 pr-5 pl-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1a202b]">
              {loading && items.length === 0 ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="px-5 py-4">
                      <div className="h-5 w-full animate-pulse rounded bg-[#151c27]" />
                    </td>
                  </tr>
                ))
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center">
                    <p className="text-sm font-medium text-slate-100">
                      No jobs match the current filter
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Search configured Newznab/Torznab indexers or add a release URL manually.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenAddModal}
                      className="mt-4 rounded border border-cyan-500/60 bg-cyan-500/10 px-4 py-2 font-mono text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/20 whitespace-nowrap"
                    >
                      Add Release
                    </button>
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const statusMeta = getStatusDisplay(item.status);
                  const isExpanded = expandedId === item.id;
                  const isBusy = busyId === item.id;
                  const canTransfer =
                    item.status === 'queued' ||
                    item.status === 'downloading' ||
                    item.status === 'retrying';
                  const canRetry =
                    (item.status === 'failed' || item.status === 'blocked') &&
                    item.retry_count < item.max_retries;

                  return (
                    <React.Fragment key={item.id}>
                      <tr className="transition-colors hover:bg-[#121822]">
                        <td className="max-w-md py-3.5 pr-3 pl-5">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : item.id)}
                            className="group flex w-full items-start gap-2 text-left"
                          >
                            <span className="mt-0.5 text-slate-500 group-hover:text-cyan-400">
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-slate-100 group-hover:text-cyan-300">
                                {item.title}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                                <span>{item.indexer_name}</span>
                                <span aria-hidden="true">·</span>
                                <span className="capitalize">{item.media_type}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums text-slate-500">
                                  {formatShortDate(item.updated_at)}
                                </span>
                              </div>
                            </div>
                          </button>
                        </td>

                        <td className="px-3 py-3.5 align-top whitespace-nowrap">
                          <div className="text-xs font-medium text-slate-200">
                            {item.protocol === 'torrent' ? 'Torrent' : 'Usenet'}
                            <span className="mx-1.5 text-slate-600">/</span>
                            <span className="font-normal text-slate-400">
                              {item.protocol === 'torrent' ? 'qBittorrent' : 'NZBGet'}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                            {item.client_id
                              ? item.protocol === 'torrent'
                                ? `${item.client_id.slice(0, 12)}…`
                                : `NZBID #${item.client_id}`
                              : 'Unassigned'}
                          </div>
                        </td>

                        <td className="px-3 py-3.5 text-right align-top whitespace-nowrap">
                          <div className="font-mono text-xs font-medium tabular-nums text-slate-100">
                            {formatBytes(item.size_bytes)}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                            {item.progress.toFixed(0)}%
                          </div>
                        </td>

                        <td className="px-3 py-3.5 align-top whitespace-nowrap">
                          <div className={`text-xs ${statusMeta.className}`}>{statusMeta.label}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                            {item.protocol === 'torrent' ? 'rclone copy' : 'rclone move'}
                          </div>
                        </td>

                        <td className="px-3 py-3.5 align-top whitespace-nowrap">
                          {item.protocol === 'torrent' ? (
                            <div>
                              <div className="font-mono text-xs tabular-nums text-slate-200">
                                {item.seed_ratio.toFixed(2)} / {minRatio.toFixed(2)}
                                <span className="mx-1.5 text-slate-600">·</span>
                                {formatSeedHours(item.seed_time_seconds)} / {minHours}h
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-400">
                                {getSeedStatusLabel(item.seed_status)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-500">Direct move (no seed)</span>
                          )}
                        </td>

                        <td className="py-3.5 pr-5 pl-3 text-right align-top whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {canTransfer && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => runAction(item.id, () => onRunTransfer(item.id))}
                                title={
                                  item.protocol === 'torrent'
                                    ? 'Run rclone copy to vault and begin seeding'
                                    : 'Run rclone move to vault and delete staging'
                                }
                                className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20 disabled:opacity-50"
                              >
                                <ArrowRightLeft className="h-3 w-3" />
                                {item.protocol === 'torrent' ? 'Copy' : 'Move'}
                              </button>
                            )}

                            {item.protocol === 'torrent' && item.status === 'seeding' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  runAction(item.id, () => onSeedTick(item.id, 0.25, 12))
                                }
                                title="Evaluate seeding gate (+0.25 ratio / +12h check)"
                                className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20 disabled:opacity-50"
                              >
                                Check Seed
                              </button>
                            )}

                            {canRetry && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => runAction(item.id, () => onRetry(item.id))}
                                title="Retry download job"
                                className="rounded border border-[#222a36] bg-[#090c11] p-1.5 text-slate-300 transition-colors hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {item.status !== 'blocked' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => runAction(item.id, () => onBlocklist(item.id))}
                                title="Blocklist release GUID"
                                className="rounded border border-[#222a36] bg-[#090c11] p-1.5 text-slate-400 transition-colors hover:border-rose-500/50 hover:text-rose-400 disabled:opacity-50"
                              >
                                <Ban className="h-3.5 w-3.5" />
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runAction(item.id, () => onDelete(item.id))}
                              title="Remove from queue"
                              className="rounded border border-[#222a36] bg-[#090c11] p-1.5 text-slate-500 transition-colors hover:border-rose-500/50 hover:text-rose-400 disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#090c11]">
                          <td colSpan={6} className="px-6 py-4">
                            <div className="grid gap-4 text-xs md:grid-cols-2">
                              <div className="space-y-1.5">
                                <div className="font-medium text-slate-200">
                                  Pipeline & Storage Paths
                                </div>
                                <div className="font-mono text-[11px] text-slate-400">
                                  <span className="text-slate-500">GUID:</span> {item.release_guid}
                                </div>
                                <div className="font-mono text-[11px] text-slate-400">
                                  <span className="text-slate-500">Local SSD:</span>{' '}
                                  {item.local_path ?? 'Not staged'}
                                </div>
                                <div className="font-mono text-[11px] text-slate-400">
                                  <span className="text-slate-500">Vault Dest:</span>{' '}
                                  {item.vault_path ?? 'Pending transfer'}
                                </div>
                                <div className="font-mono text-[11px] text-slate-400">
                                  <span className="text-slate-500">Retries:</span> {item.retry_count}{' '}
                                  / {item.max_retries}
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <div className="font-medium text-slate-200">
                                  Protocol-Aware rclone Command
                                </div>
                                <pre className="overflow-x-auto rounded border border-[#1e2530] bg-[#07090d] px-3 py-2 font-mono text-[11px] text-cyan-300">
                                  {item.rclone_command ?? 'Pending'}
                                </pre>
                                {item.error_message && (
                                  <p className="text-xs text-rose-400">{item.error_message}</p>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
