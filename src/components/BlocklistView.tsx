import React, { useMemo, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import { formatShortDate } from '../lib/format.ts';
import type { BlocklistItem, DownloadProtocol } from '../types.ts';

interface BlocklistViewProps {
  items: BlocklistItem[];
  onRemove: (id: number) => Promise<void>;
}

export function BlocklistView({ items, onRemove }: BlocklistViewProps) {
  const [protocolFilter, setProtocolFilter] = useState<'all' | DownloadProtocol>('all');
  const [search, setSearch] = useState('');
  const [removingId, setRemovingId] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (protocolFilter !== 'all' && item.protocol !== protocolFilter) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.release_guid.toLowerCase().includes(q) &&
        !item.reason.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, protocolFilter, search]);

  const handleRemove = async (id: number) => {
    setRemovingId(id);
    try {
      await onRemove(id);
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex items-center rounded-md border border-[#1e2530] bg-[#0a0e14] p-1">
          {(
            [
              { key: 'all', label: `All (${items.length})` },
              {
                key: 'usenet',
                label: `Usenet (${items.filter((i) => i.protocol === 'usenet').length})`,
              },
              {
                key: 'torrent',
                label: `Torrent (${items.filter((i) => i.protocol === 'torrent').length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setProtocolFilter(tab.key)}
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

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search release, GUID, or reason..."
            className="w-full rounded-md border border-[#1e2530] bg-[#0d1117] py-1.5 pr-3 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#1a202b] bg-[#0a0e14] text-xs font-medium text-slate-400">
                <th className="py-3 pr-3 pl-5">Release & GUID</th>
                <th className="px-3 py-3 whitespace-nowrap">Protocol & Indexer</th>
                <th className="px-3 py-3">Reason</th>
                <th className="px-3 py-3 whitespace-nowrap">Added</th>
                <th className="py-3 pr-5 pl-3 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1a202b]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-400">
                    No blocklisted releases match this filter.
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#121822]">
                    <td className="max-w-md py-3.5 pr-3 pl-5">
                      <div className="truncate text-sm font-medium text-slate-100">
                        {entry.title}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        {entry.release_guid}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap">
                      <div className="text-xs font-medium capitalize text-slate-200">
                        {entry.protocol}
                      </div>
                      <div className="text-[11px] text-slate-400">{entry.indexer_name}</div>
                    </td>
                    <td className="max-w-sm px-3 py-3.5 text-xs text-slate-400">{entry.reason}</td>
                    <td className="px-3 py-3.5 font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {formatShortDate(entry.created_at)}
                    </td>
                    <td className="py-3.5 pr-5 pl-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={removingId === entry.id}
                        onClick={() => handleRemove(entry.id)}
                        className="inline-flex items-center gap-1 rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/50 hover:text-rose-400 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        Unblock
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
  );
}
