import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { LibraryMediaType, ProtocolPreference } from '../types.ts';
import { ToggleSwitch } from './ToggleSwitch.tsx';

interface AddLibraryModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    title: string;
    media_type: LibraryMediaType;
    year: number;
    quality_profile: string;
    protocol_preference: ProtocolPreference;
    monitored: boolean;
    seasons_count: number;
    episodes_total: number;
    imdb_id?: string;
    notes?: string;
  }) => Promise<void>;
}

const QUALITY_PROFILES = [
  '2160p UHD Remux DV',
  '2160p UHD BluRay HDR',
  '2160p WEB-DL Atmos DV',
  '1080p BluRay Remux',
  '1080p WEB-DL DDP5.1',
];

export function AddLibraryModal({ open, onClose, onSubmit }: AddLibraryModalProps) {
  const [mediaType, setMediaType] = useState<LibraryMediaType>('movie');
  const [title, setTitle] = useState('');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [qualityProfile, setQualityProfile] = useState(QUALITY_PROFILES[0]);
  const [protocolPref, setProtocolPref] = useState<ProtocolPreference>('any');
  const [seasonsCount, setSeasonsCount] = useState('1');
  const [episodesTotal, setEpisodesTotal] = useState('10');
  const [imdbId, setImdbId] = useState('');
  const [notes, setNotes] = useState('');
  const [monitored, setMonitored] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({
        title: title.trim(),
        media_type: mediaType,
        year: Number(year) || new Date().getFullYear(),
        quality_profile: qualityProfile,
        protocol_preference: protocolPref,
        monitored,
        seasons_count: mediaType === 'tv' ? Math.max(1, Number(seasonsCount) || 1) : 1,
        episodes_total: mediaType === 'tv' ? Math.max(1, Number(episodesTotal) || 10) : 1,
        imdb_id: imdbId.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      setTitle('');
      setImdbId('');
      setNotes('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add title to library.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-library-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="flex items-center justify-between border-b border-[#1a202b] px-6 py-4">
          <h2 id="add-library-title" className="text-base font-semibold text-slate-100">
            Follow Movie or Series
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
            <label className="mb-1.5 block text-xs font-medium text-slate-300">Media Type</label>
            <div className="grid grid-cols-2 gap-1 rounded-md border border-[#1e2530] bg-[#090c11] p-1">
              <button
                type="button"
                onClick={() => setMediaType('movie')}
                className={`rounded px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  mediaType === 'movie'
                    ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                Movie
              </button>
              <button
                type="button"
                onClick={() => setMediaType('tv')}
                className={`rounded px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  mediaType === 'tv'
                    ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                TV Series
              </button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <div className="col-span-3">
              <label htmlFor="lib-title" className="mb-1.5 block text-xs font-medium text-slate-300">
                Title
              </label>
              <input
                id="lib-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  mediaType === 'tv' ? 'Silo, Shogun, Fallout...' : 'Interstellar, Arrival...'
                }
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="lib-year" className="mb-1.5 block text-xs font-medium text-slate-300">
                Year
              </label>
              <input
                id="lib-year"
                type="number"
                min="1900"
                max="2100"
                required
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-2 font-mono text-sm tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="lib-quality"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Quality Profile
              </label>
              <select
                id="lib-quality"
                value={qualityProfile}
                onChange={(e) => setQualityProfile(e.target.value)}
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-2 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              >
                {QUALITY_PROFILES.map((profile) => (
                  <option key={profile} value={profile}>
                    {profile}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="lib-protocol"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Protocol Preference
              </label>
              <select
                id="lib-protocol"
                value={protocolPref}
                onChange={(e) => setProtocolPref(e.target.value as ProtocolPreference)}
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-2 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              >
                <option value="any">Any (Usenet + Torrent)</option>
                <option value="usenet">Usenet Only (Newznab)</option>
                <option value="torrent">Torrent Only (Torznab)</option>
              </select>
            </div>
          </div>

          {mediaType === 'tv' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="lib-seasons"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Seasons
                </label>
                <input
                  id="lib-seasons"
                  type="number"
                  min="1"
                  max="50"
                  value={seasonsCount}
                  onChange={(e) => setSeasonsCount(e.target.value)}
                  className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="lib-episodes"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Total Episodes Tracked
                </label>
                <input
                  id="lib-episodes"
                  type="number"
                  min="1"
                  max="1000"
                  value={episodesTotal}
                  onChange={(e) => setEpisodesTotal(e.target.value)}
                  className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-2 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="lib-imdb" className="mb-1.5 block text-xs font-medium text-slate-300">
                IMDb ID (Optional)
              </label>
              <input
                id="lib-imdb"
                type="text"
                value={imdbId}
                onChange={(e) => setImdbId(e.target.value)}
                placeholder="tt15239678"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="flex items-end pb-1.5">
              <div className="flex items-center gap-2.5 text-xs text-slate-300">
                <ToggleSwitch
                  checked={monitored}
                  ariaLabel="Actively monitor for releases"
                  onChange={setMonitored}
                />
                <span>Actively monitor</span>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="lib-notes" className="mb-1.5 block text-xs font-medium text-slate-300">
              Notes (Optional)
            </label>
            <input
              id="lib-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Preferred release group, HDR/Atmos requirement..."
              className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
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
              {submitting ? 'Adding...' : 'Follow Title'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
