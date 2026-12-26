import type { QueueStatus, SeedStatus } from '../types.ts';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exp;
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(value >= 10 ? 1 : 2)} ${units[exp]}`;
}

export function formatSeedHours(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0.0h';
  return `${(seconds / 3600).toFixed(1)}h`;
}

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getStatusDisplay(status: QueueStatus): { label: string; className: string } {
  switch (status) {
    case 'completed':
      return { label: 'Completed', className: 'text-emerald-400 font-medium' };
    case 'seeding':
      return { label: 'Seeding', className: 'text-cyan-400 font-medium' };
    case 'downloading':
      return { label: 'Downloading', className: 'text-slate-100 font-medium' };
    case 'moving':
      return { label: 'Moving (rclone move)', className: 'text-cyan-400 font-medium' };
    case 'copying':
      return { label: 'Copying (rclone copy)', className: 'text-cyan-400 font-medium' };
    case 'queued':
      return { label: 'Queued', className: 'text-slate-400 font-medium' };
    case 'retrying':
      return { label: 'Retrying', className: 'text-amber-400 font-medium' };
    case 'failed':
      return { label: 'Failed', className: 'text-rose-400 font-medium' };
    case 'blocked':
      return { label: 'Blocked', className: 'text-rose-400 font-medium' };
  }
}

export function getSeedStatusLabel(seedStatus: SeedStatus): string {
  switch (seedStatus) {
    case 'none':
      return 'Not applicable';
    case 'seeding':
      return 'Seeding on SSD';
    case 'ratio_met':
      return 'Ratio threshold met';
    case 'time_met':
      return 'Time threshold met';
    case 'cleared':
      return 'Cleared from qBittorrent';
  }
}
