import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Film,
  Loader2,
  Play,
  Plus,
  Search,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type {
  CatalogDetailResponse,
  CatalogEpisode,
  CatalogItem,
  DiscoverItem,
  LibraryItem,
} from '../types.ts';
import { normalizeTitleKey } from './HudMicroCalendar.tsx';
import { ToggleSwitch } from './ToggleSwitch.tsx';

export interface MediaPeekTarget {
  id: string;
  title: string;
  mediaType: 'movie' | 'tv';
  year?: number;
  releaseDate?: string;
  network?: string;
  status?: string;
  rating?: number | null;
  genres?: string[];
  overview?: string;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  imdbId?: string | null;
  tvmazeId?: number | null;
  tmdbId?: number | null;
  trailerUrl?: string | null;
  trailerType?: 'youtube' | 'video' | null;
  trailerYoutubeKey?: string | null;
}

interface MediaDetailDrawerProps {
  target: MediaPeekTarget | null;
  libraryItems: LibraryItem[];
  onClose: () => void;
  onFollow: (item: MediaPeekTarget, meta?: { seasonsCount?: number; episodesCount?: number }) => Promise<void>;
  onUnfollow: (libraryItem: LibraryItem) => Promise<void>;
  onToggleMonitored: (libraryItem: LibraryItem) => Promise<void>;
  onWatchTrailer: (item: DiscoverItem) => void;
  onSearchIndexers: (query: string, mediaType: 'movie' | 'tv') => void;
}

export function catalogItemToPeekTarget(item: CatalogItem): MediaPeekTarget {
  return {
    id: item.id,
    title: item.title,
    mediaType: item.mediaType,
    year: item.year,
    releaseDate: item.releaseDate,
    network: item.network,
    status: item.status,
    rating: item.rating,
    genres: item.genres,
    overview: item.overview,
    posterUrl: item.posterUrl,
    backdropUrl: item.backdropUrl,
    imdbId: item.imdbId,
    tvmazeId: item.tvmazeId,
    tmdbId: item.tmdbId,
  };
}

export function discoverItemToPeekTarget(item: DiscoverItem): MediaPeekTarget {
  // Extract tvmaze show ID from id format "tvmaze-{epId}-{showId}" if present
  let tvmazeId: number | null = null;
  const tvMatch = /^tvmaze-\d+-(\d+)$/.exec(item.id);
  if (tvMatch) {
    tvmazeId = Number(tvMatch[1]);
  }
  return {
    id: item.id,
    title: item.title,
    mediaType: item.mediaType,
    year: item.year,
    releaseDate: item.releaseDate,
    network: item.network,
    rating: item.rating,
    genres: item.genres,
    overview: item.overview,
    posterUrl: item.posterUrl,
    backdropUrl: item.backdropUrl,
    imdbId: item.imdbId,
    tvmazeId,
    tmdbId: item.tmdbId,
    trailerUrl: item.trailerUrl,
    trailerType: item.trailerType,
    trailerYoutubeKey: item.trailerYoutubeKey,
  };
}

export function libraryItemToPeekTarget(item: LibraryItem): MediaPeekTarget {
  return {
    id: `library-${item.id}`,
    title: item.title,
    mediaType: item.media_type,
    year: item.year,
    posterUrl: item.poster_url,
    backdropUrl: item.poster_url,
    imdbId: item.imdb_id,
    overview: item.notes ?? undefined,
  };
}

export function MediaDetailDrawer({
  target,
  libraryItems,
  onClose,
  onFollow,
  onUnfollow,
  onToggleMonitored,
  onWatchTrailer,
  onSearchIndexers,
}: MediaDetailDrawerProps) {
  const [detail, setDetail] = useState<CatalogDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [busyAction, setBusyAction] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    if (!target) {
      setDetail(null);
      return;
    }
    setBackdropFailed(false);
    setPosterFailed(false);
    setDetail(null);
    setLoading(true);

    const controller = new AbortController();
    const params = new URLSearchParams();
    params.set('title', target.title);
    params.set('mediaType', target.mediaType);
    if (target.tvmazeId) params.set('tvmazeId', String(target.tvmazeId));
    if (target.tmdbId) params.set('tmdbId', String(target.tmdbId));

    fetch(`/api/catalog/details?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as CatalogDetailResponse;
      })
      .then((data) => {
        if (data) {
          setDetail(data);
          if (data.seasons.length > 0) {
            setSelectedSeason(data.seasons[data.seasons.length - 1].number);
          } else {
            setSelectedSeason(1);
          }
        }
      })
      .catch(() => {
        // Non-fatal: still render target preview
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  const matchedLibraryItem = useMemo(() => {
    if (!target) return null;
    const norm = normalizeTitleKey(target.title);
    return (
      libraryItems.find(
        (l) => normalizeTitleKey(l.title) === norm && l.media_type === target.mediaType
      ) ??
      libraryItems.find((l) => normalizeTitleKey(l.title) === norm) ??
      null
    );
  }, [target, libraryItems]);

  const merged = useMemo(() => {
    if (!target) return null;
    const d = detail?.item;
    return {
      ...target,
      title: d?.title || target.title,
      year: d?.year ?? target.year,
      releaseDate: d?.releaseDate || target.releaseDate,
      network: d?.network || target.network,
      status: d?.status || target.status,
      rating: d?.rating ?? target.rating,
      genres: d?.genres?.length ? d.genres : target.genres,
      overview: d?.overview || target.overview,
      posterUrl: d?.posterUrl || target.posterUrl,
      backdropUrl: d?.backdropUrl || target.backdropUrl || d?.posterUrl || target.posterUrl,
      imdbId: d?.imdbId || target.imdbId,
      tvmazeId: d?.tvmazeId ?? target.tvmazeId,
      tmdbId: d?.tmdbId ?? target.tmdbId,
      runtime: d?.runtime ?? null,
    };
  }, [target, detail]);

  const seasonEpisodes = useMemo<CatalogEpisode[]>(() => {
    if (!detail?.episodes?.length) return [];
    return detail.episodes.filter((ep) => ep.season === selectedSeason);
  }, [detail, selectedSeason]);

  if (!target || !merged) return null;

  const handleFollowToggle = async () => {
    setBusyAction(true);
    try {
      if (matchedLibraryItem) {
        await onUnfollow(matchedLibraryItem);
      } else {
        await onFollow(merged, {
          seasonsCount: detail?.seasonsCount,
          episodesCount: detail?.episodesCount,
        });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleMonitorToggle = async () => {
    if (!matchedLibraryItem) return;
    setBusyAction(true);
    try {
      await onToggleMonitored(matchedLibraryItem);
    } finally {
      setBusyAction(false);
    }
  };

  const handleTrailerClick = () => {
    onWatchTrailer({
      id: merged.id,
      title: merged.title,
      mediaType: merged.mediaType,
      releaseDate: merged.releaseDate || `${merged.year ?? new Date().getFullYear()}-01-01`,
      network: merged.network,
      posterUrl: merged.posterUrl,
      backdropUrl: merged.backdropUrl,
      overview: merged.overview,
      rating: merged.rating,
      year: merged.year,
      genres: merged.genres,
      imdbId: merged.imdbId,
      tmdbId: merged.tmdbId,
      source: merged.mediaType === 'tv' ? 'tvmaze' : 'tmdb',
      trailerUrl: merged.trailerUrl,
      trailerType: merged.trailerType,
      trailerYoutubeKey: merged.trailerYoutubeKey,
    });
  };

  const metaParts: string[] = [];
  if (merged.year) metaParts.push(String(merged.year));
  metaParts.push(merged.mediaType === 'tv' ? 'TV Series' : 'Film');
  if (merged.network) metaParts.push(merged.network);
  if (merged.status) metaParts.push(merged.status);
  if (merged.runtime) metaParts.push(`${merged.runtime}m`);
  if (typeof merged.rating === 'number' && merged.rating > 0) {
    metaParts.push(`★ ${merged.rating.toFixed(1)}`);
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[2px]">
      <div className="flex-1" onClick={onClose} aria-hidden="true" />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`${merged.title} details`}
        className="relative flex h-full w-full max-w-xl flex-col border-l border-[#1e2530] bg-[#0b1017] text-slate-100 shadow-2xl"
      >
        {/* Top Hero Backdrop Header */}
        <div className="relative shrink-0 overflow-hidden border-b border-[#1a202b] bg-[#080c12]">
          {merged.backdropUrl && !backdropFailed ? (
            <img
              src={merged.backdropUrl}
              alt={`${merged.title} backdrop`}
              referrerPolicy="no-referrer"
              onError={() => setBackdropFailed(true)}
              className="absolute inset-0 h-full w-full object-cover opacity-35"
            />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b1017] via-[#0b1017]/80 to-[#07090d]/45" />

          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="absolute top-4 right-4 z-20 rounded border border-[#253041] bg-[#07090d]/85 p-1.5 text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="relative z-10 flex items-end gap-4 px-6 pt-8 pb-5">
            <div className="aspect-[2/3] w-[96px] shrink-0 overflow-hidden rounded border border-[#243040] bg-[#090d14] shadow-xl">
              {merged.posterUrl && !posterFailed ? (
                <img
                  src={merged.posterUrl}
                  alt={`${merged.title} poster`}
                  referrerPolicy="no-referrer"
                  onError={() => setPosterFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-2 text-center text-slate-500">
                  {merged.mediaType === 'tv' ? (
                    <Tv className="h-5 w-5 text-cyan-400" />
                  ) : (
                    <Film className="h-5 w-5 text-cyan-400" />
                  )}
                  <span className="line-clamp-2 text-[10px] text-slate-400">{merged.title}</span>
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 pr-6">
              <h2 className="font-display text-xl leading-tight font-semibold text-slate-50">
                {merged.title}
              </h2>

              {detail?.tagline && (
                <p className="mt-1 line-clamp-1 text-xs italic text-slate-400">
                  {detail.tagline}
                </p>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tabular-nums text-slate-300">
                {metaParts.map((part, idx) => (
                  <React.Fragment key={`${part}-${idx}`}>
                    {idx > 0 && (
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                    )}
                    <span className={part.startsWith('★') ? 'text-amber-300' : undefined}>
                      {part}
                    </span>
                  </React.Fragment>
                ))}
              </div>

              {merged.genres && merged.genres.length > 0 && (
                <div className="mt-1.5 text-xs text-slate-400">
                  {merged.genres.join(' / ')}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Primary Action Strip — Follow / Remove & Monitor right up front */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1a202b] bg-[#090d14] px-6 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleFollowToggle()}
              className={`group inline-flex items-center gap-1.5 rounded border px-3.5 py-2 font-mono text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                matchedLibraryItem
                  ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-300 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-200'
                  : 'border-cyan-500/70 bg-cyan-500/15 text-cyan-200 hover:border-cyan-400 hover:bg-cyan-500/25'
              }`}
            >
              {matchedLibraryItem ? (
                <>
                  <Check className="h-3.5 w-3.5 group-hover:hidden" />
                  <Trash2 className="hidden h-3.5 w-3.5 group-hover:inline" />
                  <span className="group-hover:hidden">Following</span>
                  <span className="hidden group-hover:inline">Remove from Library</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  <span>Follow Title</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleTrailerClick}
              className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#0d1117] px-3 py-2 font-mono text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
            >
              <Play className="h-3 w-3 fill-current" />
              Trailer
            </button>

            <button
              type="button"
              onClick={() => {
                onSearchIndexers(merged.title, merged.mediaType);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#0d1117] px-3 py-2 font-mono text-xs font-medium text-slate-400 transition-colors hover:border-slate-500 hover:text-slate-100 whitespace-nowrap"
            >
              <Search className="h-3 w-3" />
              Indexers
            </button>
          </div>

          {matchedLibraryItem && (
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <ToggleSwitch
                checked={matchedLibraryItem.monitored}
                disabled={busyAction}
                ariaLabel={`Monitor ${matchedLibraryItem.title}`}
                onChange={() => void handleMonitorToggle()}
              />
              <span className="font-mono text-[11px] text-slate-400">
                {matchedLibraryItem.monitored ? 'Monitored' : 'Paused'}
              </span>
            </div>
          )}
        </div>

        {/* Scrollable Details Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Synopsis */}
          <section>
            <h3 className="text-xs font-semibold text-slate-300">Overview</h3>
            {merged.overview ? (
              <p className="mt-2 text-sm leading-relaxed text-slate-300">{merged.overview}</p>
            ) : loading ? (
              <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                Loading full synopsis & metadata...
              </div>
            ) : (
              <p className="mt-2 text-xs text-slate-500">No overview available for this title yet.</p>
            )}

            {(detail?.schedule || merged.imdbId || detail?.seasonsCount) && (
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#1a202b] pt-3 font-mono text-[11px] tabular-nums text-slate-400">
                {detail?.seasonsCount ? (
                  <span>
                    {detail.seasonsCount} Season{detail.seasonsCount === 1 ? '' : 's'}
                    {detail.episodesCount ? ` · ${detail.episodesCount} Episodes` : ''}
                  </span>
                ) : null}
                {detail?.schedule && <span>Airs {detail.schedule}</span>}
                {merged.imdbId && <span>IMDb {merged.imdbId}</span>}
              </div>
            )}
          </section>

          {/* Seasons & Episodes Guide (for TV series) */}
          {merged.mediaType === 'tv' && (
            <section className="border-t border-[#1a202b] pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-300">Seasons & Episodes</h3>
                {loading && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Loader2 className="h-3 w-3 animate-spin text-cyan-400" />
                    Fetching guide...
                  </span>
                )}
              </div>

              {detail && detail.seasons.length > 0 ? (
                <>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {detail.seasons.map((s) => (
                      <button
                        key={s.number}
                        type="button"
                        onClick={() => setSelectedSeason(s.number)}
                        className={`rounded border px-2.5 py-1 font-mono text-[11px] tabular-nums transition-colors whitespace-nowrap ${
                          selectedSeason === s.number
                            ? 'border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                            : 'border-[#1e2530] bg-[#090d14] text-slate-400 hover:border-slate-600 hover:text-slate-100'
                        }`}
                      >
                        S{String(s.number).padStart(2, '0')}
                        {s.episodeCount > 0 ? ` (${s.episodeCount})` : ''}
                      </button>
                    ))}
                  </div>

                  {seasonEpisodes.length > 0 ? (
                    <div className="mt-3 divide-y divide-[#161c26] rounded border border-[#1a202b] bg-[#090d14]">
                      {seasonEpisodes.map((ep) => (
                        <div
                          key={ep.id}
                          className="group flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-[#101622]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-cyan-400">
                                {ep.code}
                              </span>
                              <span className="truncate font-medium text-slate-200">{ep.name}</span>
                            </div>
                            {ep.summary && (
                              <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                                {ep.summary}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-2.5">
                            {ep.airdate && (
                              <span className="font-mono text-[11px] tabular-nums text-slate-500">
                                {ep.airdate}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                onSearchIndexers(`${merged.title} ${ep.code}`, 'tv');
                                onClose();
                              }}
                              title={`Search indexers for ${merged.title} ${ep.code}`}
                              className="rounded border border-transparent p-1 text-slate-500 opacity-60 transition-colors hover:border-cyan-500/40 hover:bg-cyan-500/10 hover:text-cyan-300 group-hover:opacity-100"
                            >
                              <Search className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-slate-500">
                      Episode breakdown not published for Season {selectedSeason} yet.
                    </p>
                  )}
                </>
              ) : !loading ? (
                <p className="mt-2 text-xs text-slate-500">
                  No episode guide found for this title yet. You can still follow it in your Library now.
                </p>
              ) : null}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
