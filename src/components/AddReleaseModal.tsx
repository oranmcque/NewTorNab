import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { DownloadProtocol, MediaType } from '../types.ts';

interface AddReleaseModalProps {
  open: boolean;
  usenetEnabled: boolean;
  torrentEnabled: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    title: string;
    downloadUrl: string;
    protocol: DownloadProtocol;
    mediaType: MediaType;
    indexerName: string;
    sizeBytes: number;
  }) => Promise<void>;
}

export function AddReleaseModal({
  open,
  usenetEnabled,
  torrentEnabled,
  onClose,
  onSubmit,
}: AddReleaseModalProps) {
  const defaultProtocol: DownloadProtocol = usenetEnabled ? 'usenet' : 'torrent';
  const [protocol, setProtocol] = useState<DownloadProtocol>(defaultProtocol);
  const [title, setTitle] = useState('');
  const [downloadUrl, setDownloadUrl] = useState('');
  const [mediaType, setMediaType] = useState<MediaType>('movie');
  const [indexerName, setIndexerName] = useState('');
  const [sizeGb, setSizeGb] = useState('12.4');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const parsedGb = Number(sizeGb);
      const sizeBytes =
        Number.isFinite(parsedGb) && parsedGb > 0 ? Math.round(parsedGb * 1024 ** 3) : 0;
      await onSubmit({
        title: title.trim(),
        downloadUrl: downloadUrl.trim(),
        protocol,
        mediaType,
        indexerName:
          indexerName.trim() ||
          (protocol === 'torrent' ? 'Manual Torznab / Magnet' : 'Manual Newznab'),
        sizeBytes,
      });
      setTitle('');
      setDownloadUrl('');
      setIndexerName('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add release.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-release-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="flex items-center justify-between border-b border-[#1a202b] px-6 py-4">
          <h2 id="add-release-title" className="text-base font-semibold text-slate-100">
            Add Release to Queue
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-[#151c27] hover:text-slate-100"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">Protocol</label>
            <div className="grid grid-cols-2 gap-1 rounded-md border border-[#1e2530] bg-[#090c11] p-1">
              <button
                type="button"
                onClick={() => setProtocol('usenet')}
                disabled={!usenetEnabled}
                className={`rounded px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  protocol === 'usenet'
                    ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                } disabled:cursor-not-allowed disabled:opacity-40`}
              >
                Usenet (NZBGet · rclone move)
              </button>
              <button
                type="button"
                onClick={() => setProtocol('torrent')}
                disabled={!torrentEnabled}
                className={`rounded px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  protocol === 'torrent'
                    ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                } disabled:cursor-not-allowed disabled:opacity-40`}
              >
                Torrent (qBittorrent · rclone copy)
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="release-title"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Release Title
            </label>
            <input
              id="release-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                protocol === 'torrent'
                  ? 'Blade.Runner.2049.2017.2160p.UHD.BluRay.REMUX'
                  : 'The.Last.of.Us.S02E01.2160p.MAX.WEB-DL'
              }
              className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="release-url" className="mb-1.5 block text-xs font-medium text-slate-300">
              {protocol === 'torrent' ? 'Torrent URL or Magnet URI' : 'NZB Download URL'}
            </label>
            <input
              id="release-url"
              type="text"
              required
              value={downloadUrl}
              onChange={(e) => setDownloadUrl(e.target.value)}
              placeholder={
                protocol === 'torrent'
                  ? 'magnet:?xt=urn:btih:... or https://tracker.example/download.torrent'
                  : 'https://api.nzbgeek.info/api?t=get&id=...'
              }
              className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="release-media-type"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Media Type
              </label>
              <select
                id="release-media-type"
                value={mediaType}
                onChange={(e) => setMediaType(e.target.value as MediaType)}
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-2 text-sm text-slate-100 focus:border-cyan-400 focus:outline-none"
              >
                <option value="movie">Movie</option>
                <option value="tv">TV Series</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="release-indexer"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Indexer Source
              </label>
              <input
                id="release-indexer"
                type="text"
                value={indexerName}
                onChange={(e) => setIndexerName(e.target.value)}
                placeholder={protocol === 'torrent' ? 'TorrentDay' : 'NZBGeek'}
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="release-size"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Size (GB)
              </label>
              <input
                id="release-size"
                type="number"
                step="0.1"
                min="0"
                value={sizeGb}
                onChange={(e) => setSizeGb(e.target.value)}
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-2 font-mono text-sm tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <p className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[#1a202b] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-[#222a36] bg-[#090c11] px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-500 hover:text-slate-100 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded border border-cyan-500/60 bg-cyan-500/15 px-4 py-2 font-mono text-xs font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-cyan-500/25 disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Queuing...' : 'Send to Download Client'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
