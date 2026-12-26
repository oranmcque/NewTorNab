import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  formatBytes,
  formatSeedHours,
  formatShortDate,
  getSeedStatusLabel,
} from '../lib/format.ts';
import type { OverviewResponse, QueueItem } from '../types.ts';

interface MoverSeedingViewProps {
  items: QueueItem[];
  overview: OverviewResponse | null;
  onRunSweep: () => Promise<void>;
  onSeedTick: (id: number, ratioDelta?: number, hoursDelta?: number) => Promise<void>;
}

export function MoverSeedingView({
  items,
  overview,
  onRunSweep,
  onSeedTick,
}: MoverSeedingViewProps) {
  const [sweeping, setSweeping] = useState(false);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const seedingTorrents = items.filter(
    (item) => item.protocol === 'torrent' && item.status === 'seeding'
  );
  const minRatio = overview?.seedPolicy.minSeedRatio ?? 1.5;
  const minHours = overview?.seedPolicy.minSeedTimeHours ?? 72;
  const gateMode = overview?.seedPolicy.seedGateMode ?? 'all';
  const remote = overview?.rclone.remoteName ?? 'the_vault';
  const remotePath = overview?.rclone.remotePath ?? 'media';

  const handleSweep = async () => {
    setSweeping(true);
    try {
      await onRunSweep();
    } finally {
      setSweeping(false);
    }
  };

  const handleSeedProgress = async (id: number, ratioDelta: number, hoursDelta: number) => {
    setUpdatingId(id);
    try {
      await onSeedTick(id, ratioDelta, hoursDelta);
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Side-by-side Protocol-Aware Mover Contract */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">Usenet Pipeline (NZBGet)</h2>
            <span className="font-mono text-xs font-medium text-slate-300">rclone move</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            Completed NZBGet payloads are transferred with{' '}
            <code className="text-slate-200">rclone move</code> directly into{' '}
            <code className="text-cyan-300">
              {remote}:{remotePath}
            </code>
            . Local VPS staging files are deleted immediately after transfer verification.
          </p>
          <pre className="mt-3 overflow-x-auto rounded border border-[#1e2530] bg-[#07090d] px-3 py-2.5 font-mono text-[11px] text-slate-300">
            {`rclone move ./data/staging/usenet/<release> ${remote}:${remotePath}/movies${
              overview?.rclone.dryRun ? ' --dry-run' : ''
            }`}
          </pre>
        </div>

        <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">Torrent Pipeline (qBittorrent)</h2>
            <span className="font-mono text-xs font-medium text-cyan-400">rclone copy</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            Completed qBittorrent jobs always run <code className="text-cyan-300">rclone copy</code>{' '}
            (never <code className="text-slate-200">move</code>) so local SSD files stay intact for
            seeding. Cleanup calls{' '}
            <code className="text-slate-200">removeTorrent(hash, true)</code> only after the vault
            copy succeeds and {gateMode === 'all' ? 'both' : 'either'}{' '}
            <span className="font-mono tabular-nums text-cyan-300">{minRatio.toFixed(2)}x</span>{' '}
            ratio {gateMode === 'all' ? 'and' : 'or'}{' '}
            <span className="font-mono tabular-nums text-cyan-300">{minHours}h</span> seed time are
            met.
          </p>
          <pre className="mt-3 overflow-x-auto rounded border border-[#1e2530] bg-[#07090d] px-3 py-2.5 font-mono text-[11px] text-cyan-300">
            {`rclone copy ./data/staging/torrents/<release> ${remote}:${remotePath}/movies${
              overview?.rclone.dryRun ? ' --dry-run' : ''
            }`}
          </pre>
        </div>
      </div>

      {/* Active Seeding Tracker */}
      <div className="overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1a202b] px-6 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Active Seeding Torrents ({seedingTorrents.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Tracked on local VPS SSD after verified <code className="text-cyan-300">rclone copy</code>{' '}
              to <code className="text-slate-200">{remote}</code>.
            </p>
          </div>
          <button
            type="button"
            disabled={sweeping}
            onClick={handleSweep}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/12 px-3.5 py-1.5 font-mono text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${sweeping ? 'animate-spin' : ''}`} />
            {sweeping ? 'Evaluating...' : 'Run Seeding Sweep'}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#1a202b] bg-[#0a0e14] text-xs font-medium text-slate-400">
                <th className="py-3 pr-3 pl-5">Torrent Release & Hash</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">SSD Size</th>
                <th className="px-3 py-3 whitespace-nowrap">Ratio Gate</th>
                <th className="px-3 py-3 whitespace-nowrap">Seed Time Gate</th>
                <th className="px-3 py-3 whitespace-nowrap">Gate Status</th>
                <th className="py-3 pr-5 pl-3 text-right whitespace-nowrap">Sync / Evaluate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1a202b]">
              {seedingTorrents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-400">
                    No torrents are currently seeding on local SSD. Torrents appear here once{' '}
                    <code>rclone copy</code> finishes.
                  </td>
                </tr>
              ) : (
                seedingTorrents.map((item) => {
                  const ratioPct =
                    minRatio > 0 ? Math.min(100, (item.seed_ratio / minRatio) * 100) : 100;
                  const timeHours = item.seed_time_seconds / 3600;
                  const timePct = minHours > 0 ? Math.min(100, (timeHours / minHours) * 100) : 100;
                  const ratioOk = minRatio <= 0 || item.seed_ratio >= minRatio;
                  const timeOk = minHours <= 0 || timeHours >= minHours;
                  const readyToRemove =
                    Boolean(item.vault_path) &&
                    (gateMode === 'any' ? ratioOk || timeOk : ratioOk && timeOk);

                  return (
                    <tr key={item.id} className="hover:bg-[#121822]">
                      <td className="max-w-md py-3.5 pr-3 pl-5">
                        <div className="truncate text-sm font-medium text-slate-100">
                          {item.title}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {item.client_id ?? 'No hash'} · {item.vault_path ?? 'Pending vault copy'}
                        </div>
                      </td>

                      <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums text-slate-200 whitespace-nowrap">
                        {formatBytes(item.size_bytes)}
                      </td>

                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums">
                          <span className={ratioOk ? 'font-medium text-emerald-400' : 'text-slate-100'}>
                            {item.seed_ratio.toFixed(2)}x
                          </span>
                          <span className="text-slate-500">/ {minRatio.toFixed(2)}x</span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-28 overflow-hidden rounded-full bg-[#171e29]">
                          <div
                            className={`h-full rounded-full ${ratioOk ? 'bg-emerald-400' : 'bg-cyan-400'}`}
                            style={{ width: `${ratioPct}%` }}
                          />
                        </div>
                      </td>

                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums">
                          <span className={timeOk ? 'font-medium text-emerald-400' : 'text-slate-100'}>
                            {formatSeedHours(item.seed_time_seconds)}
                          </span>
                          <span className="text-slate-500">/ {minHours}h</span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-28 overflow-hidden rounded-full bg-[#171e29]">
                          <div
                            className={`h-full rounded-full ${timeOk ? 'bg-emerald-400' : 'bg-cyan-400'}`}
                            style={{ width: `${timePct}%` }}
                          />
                        </div>
                      </td>

                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <div
                          className={`text-xs font-medium ${
                            readyToRemove ? 'text-emerald-400' : 'text-cyan-400'
                          }`}
                        >
                          {readyToRemove
                            ? 'Eligible for removal'
                            : getSeedStatusLabel(item.seed_status)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {readyToRemove ? 'Calls removeTorrent(hash, true)' : 'Retained on SSD'}
                        </div>
                      </td>

                      <td className="py-3.5 pr-5 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={updatingId === item.id}
                            onClick={() => handleSeedProgress(item.id, 0.25, 18)}
                            className="rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1 font-mono text-xs text-slate-300 transition-colors hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
                          >
                            +0.25x / +18h
                          </button>
                          <button
                            type="button"
                            disabled={updatingId === item.id}
                            onClick={() => handleSeedProgress(item.id, 0, 0)}
                            className="rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20 disabled:opacity-50"
                          >
                            Evaluate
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

      {/* Recent Engine Activity */}
      <div className="overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="border-b border-[#1a202b] px-6 py-3.5">
          <h2 className="text-sm font-semibold text-slate-100">Recent Mover & Client Events</h2>
        </div>
        <div className="divide-y divide-[#1a202b]">
          {(overview?.recentActivity ?? []).length === 0 ? (
            <div className="px-6 py-8 text-center text-xs text-slate-400">
              No events recorded yet.
            </div>
          ) : (
            (overview?.recentActivity ?? []).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col gap-1 px-6 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-2.5">
                  <span
                    className={`font-mono text-[11px] uppercase ${
                      entry.level === 'error'
                        ? 'text-rose-400'
                        : entry.level === 'warn'
                          ? 'text-amber-400'
                          : 'text-cyan-400'
                    }`}
                  >
                    {entry.component}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="text-slate-300">{entry.message}</span>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                  {formatShortDate(entry.created_at)}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
