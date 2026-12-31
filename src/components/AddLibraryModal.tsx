import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Film, Loader2, Plus, Search, Trash2, Tv, X } from 'lucide-react';
import type {
  CatalogBrowseResponse,
  CatalogItem,
  LibraryItem,
  LibraryMediaType,
  ProtocolPreference,
} from '../types.ts';
import { normalizeTitleKey } from './HudMicroCalendar.tsx';
import { ToggleSwitch } from './ToggleSwitch.tsx';

interface AddLibraryModalProps {
  open: boolean;
  libraryItems: LibraryItem[];
  onClose: () => void;
  onFollowCatalogItem: (item: CatalogItem) => Promise<void>;
  onUnfollowLibraryItem: (libraryItem: LibraryItem) => Promise<void>;
  onInspectCatalogItem: (item: CatalogItem) => void;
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

function ModalPosterThumb({ item }: { item: CatalogItem }) {
  const [failed, setFailed] = useState(false);
  if (item.posterUrl && !failed) {
    return (
      <img
        src={item.posterUrl}
        alt={`${item.title} poster`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-14 w-10 shrink-0 rounded border border-[#222a36] object-cover bg-[#090c11]"
      />
    );
  }
  return (
    <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded border border-[#222a36] bg-[#090d14] text-cyan-400">
      {item.mediaType === 'tv' ? <Tv className="h-4 w-4" /> : <Film className="h-4 w-4" />}
    </div>
  );
}

export function AddLibraryModal({
  open,
  libraryItems,
  onClose,
  onFollowCatalogItem,
  onUnfollowLibraryItem,
  onInspectCatalogItem,
  onSubmit,
}: AddLibraryModalProps) {
  const [mode, setMode] = useState<'search' | 'manual'>('search');

  // Live catalog search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchType, setSearchType] = useState<'all' | 'tv' | 'movie'>('all');
  const [browseTab, setBrowseTab] = useState<'trending' | 'popular' | 'top_rated'>('trending');
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [catalogSources, setCatalogSources] = useState<string[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Manual entry state (preserved for power users)
  const [mediaType, setMediaType] = useState<LibraryMediaType>('tv');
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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open && mode === 'search') {
      const timer = setTimeout(() => searchInputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
  }, [open, mode]);

  useEffect(() => {
    if (!open || mode !== 'search') return;

    const trimmed = searchQuery.trim();
    const controller = new AbortController();
    const debounceMs = trimmed ? 260 : 0;

    const timer = setTimeout(async () => {
      setLoadingCatalog(true);
      setCatalogError(null);
      try {
        if (trimmed) {
          const params = new URLSearchParams({ q: trimmed, type: searchType });
          const res = await fetch(`/api/catalog/search?${params.toString()}`, {
            signal: controller.signal,
          });
          if (!res.ok) throw new Error(`Catalog search failed (HTTP ${res.status})`);
          const data = (await res.json()) as { items: CatalogItem[]; sources: string[] };
          setCatalogItems(data.items ?? []);
          setCatalogSources(data.sources ?? []);
        } else {
          const params = new URLSearchParams({
            category: browseTab,
            type: searchType === 'all' ? 'tv' : searchType,
          });
          const res = await fetch(`/api/catalog/browse?${params.toString()}`, {
            signal: controller.signal,
          });
          if (!res.ok) throw new Error(`Catalog browse failed (HTTP ${res.status})`);
          const data = (await res.json()) as CatalogBrowseResponse;
          setCatalogItems((data.items ?? []).slice(0, 24));
          setCatalogSources(data.sources ?? []);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setCatalogError(err instanceof Error ? err.message : 'Unable to reach catalog.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingCatalog(false);
        }
      }
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, mode, searchQuery, searchType, browseTab]);

  const libraryLookup = useMemo(() => {
    const byKey = new Map<string, LibraryItem>();
    const byTitle = new Map<string, LibraryItem>();
    for (const lib of libraryItems) {
      const norm = normalizeTitleKey(lib.title);
      byKey.set(`${lib.media_type}:${norm}`, lib);
      byTitle.set(norm, lib);
    }
    return { byKey, byTitle };
  }, [libraryItems]);

  if (!open) return null;

  const findLibraryMatch = (item: CatalogItem): LibraryItem | null => {
    const norm = normalizeTitleKey(item.title);
    return (
      libraryLookup.byKey.get(`${item.mediaType}:${norm}`) ??
      libraryLookup.byTitle.get(norm) ??
      null
    );
  };

  const handleToggleItem = async (item: CatalogItem) => {
    setBusyId(item.id);
    try {
      const existing = findLibraryMatch(item);
      if (existing) {
        await onUnfollowLibraryItem(existing);
      } else {
        await onFollowCatalogItem(item);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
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
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117] shadow-2xl">
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1a202b] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <h2 id="add-library-title" className="text-sm font-semibold text-slate-100">
              Follow Shows & Movies
            </h2>

            <div className="inline-flex items-center rounded border border-[#1e2530] bg-[#090c11] p-0.5">
              <button
                type="button"
                onClick={() => setMode('search')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  mode === 'search'
                    ? 'border border-cyan-500/60 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                Search Catalog
              </button>
              <button
                type="button"
                onClick={() => setMode('manual')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  mode === 'manual'
                    ? 'border border-cyan-500/60 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                Manual Entry
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-[#151c27] hover:text-slate-100"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode === 'search' ? (
          <>
            {/* Search & Quick Browse Controls */}
            <div className="space-y-2.5 border-b border-[#1a202b] bg-[#090d14] px-5 py-3.5">
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search TV shows or movies (e.g. Severance, Silo, Dune)..."
                    className="w-full rounded border border-[#222a36] bg-[#07090d] py-2 pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div className="inline-flex shrink-0 items-center rounded border border-[#1e2530] bg-[#07090d] p-0.5">
                  {(
                    [
                      { key: 'all', label: 'All' },
                      { key: 'tv', label: 'TV Series' },
                      { key: 'movie', label: 'Movies' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setSearchType(opt.key)}
                      className={`rounded px-2.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        searchType === opt.key
                          ? 'border border-cyan-500/60 bg-cyan-500/12 text-cyan-300'
                          : 'border border-transparent text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {!searchQuery.trim() && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-500">Quick picks:</span>
                    {(
                      [
                        { key: 'trending', label: 'Trending' },
                        { key: 'popular', label: 'Popular' },
                        { key: 'top_rated', label: 'Top Rated' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setBrowseTab(tab.key)}
                        className={`rounded border px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                          browseTab === tab.key
                            ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300'
                            : 'border-transparent text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {catalogSources.length > 0 && (
                    <span className="font-mono text-[10px] text-slate-500">
                      Live via {catalogSources.join(' + ')}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Results List */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#161c26]">
              {loadingCatalog ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                  <span>{searchQuery.trim() ? 'Searching catalog...' : 'Loading quick picks...'}</span>
                </div>
              ) : catalogError ? (
                <div className="px-5 py-10 text-center text-xs text-rose-400">{catalogError}</div>
              ) : catalogItems.length === 0 ? (
                <div className="px-5 py-12 text-center text-xs text-slate-400">
                  No matching titles found. Try a different spelling or switch to Manual Entry.
                </div>
              ) : (
                catalogItems.map((item) => {
                  const matched = findLibraryMatch(item);
                  const isBusy = busyId === item.id;
                  const meta: string[] = [];
                  if (item.year) meta.push(String(item.year));
                  meta.push(item.mediaType === 'tv' ? 'TV Series' : 'Movie');
                  if (item.network) meta.push(item.network);
                  if (typeof item.rating === 'number' && item.rating > 0) {
                    meta.push(`★ ${item.rating.toFixed(1)}`);
                  }

                  return (
                    <div
                      key={item.id}
                      className="flex items-center gap-3.5 px-5 py-3 transition-colors hover:bg-[#111722]"
                    >
                      <button
                        type="button"
                        onClick={() => onInspectCatalogItem(item)}
                        className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                      >
                        <ModalPosterThumb item={item} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-slate-100">
                            {item.title}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-400">
                            {meta.map((part, i) => (
                              <React.Fragment key={`${part}-${i}`}>
                                {i > 0 && <span className="text-slate-600">·</span>}
                                <span className={part.startsWith('★') ? 'text-amber-300' : undefined}>
                                  {part}
                                </span>
                              </React.Fragment>
                            ))}
                          </div>
                          {item.overview && (
                            <p className="mt-1 line-clamp-1 text-xs text-slate-500">
                              {item.overview}
                            </p>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleItem(item)}
                        className={`group inline-flex shrink-0 items-center gap-1.5 rounded border px-3 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                          matched
                            ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-200'
                            : 'border-cyan-500/60 bg-cyan-500/10 text-cyan-300 hover:border-cyan-400 hover:bg-cyan-500/20'
                        }`}
                      >
                        {matched ? (
                          <>
                            <Check className="h-3.5 w-3.5 group-hover:hidden" />
                            <Trash2 className="hidden h-3.5 w-3.5 group-hover:inline" />
                            <span className="group-hover:hidden">Following</span>
                            <span className="hidden group-hover:inline">Remove</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" />
                            <span>Follow</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between border-t border-[#1a202b] bg-[#090d14] px-5 py-3 text-xs">
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                <span className="text-emerald-400">{libraryItems.length}</span> titles in Followed Library
              </span>
              <button
                type="button"
                onClick={onClose}
                className="rounded border border-[#222a36] bg-[#0d1117] px-4 py-1.5 font-mono text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-white whitespace-nowrap"
              >
                Done
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={handleManualSubmit} className="space-y-4 overflow-y-auto px-6 py-5">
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
        )}
      </div>
    </div>
  );
}
