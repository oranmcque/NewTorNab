import React, { useEffect, useState } from 'react';
import { Check, Film, Play, Plus, Search, Tv, X } from 'lucide-react';
import type { DiscoverItem } from '../types.ts';

interface TrailerModalProps {
  item: DiscoverItem | null;
  onClose: () => void;
  onFollow: (item: DiscoverItem) => Promise<void>;
  onSearchIndexers: (item: DiscoverItem) => void;
  onOpenApis: () => void;
}

export function TrailerModal({
  item,
  onClose,
  onFollow,
  onSearchIndexers,
  onOpenApis,
}: TrailerModalProps) {
  const [loading, setLoading] = useState(false);
  const [trailerUrl, setTrailerUrl] = useState<string | null>(null);
  const [trailerType, setTrailerType] = useState<'youtube' | 'video' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);

  useEffect(() => {
    if (!item) return;

    if (item.trailerUrl && item.trailerType) {
      setTrailerUrl(item.trailerUrl);
      setTrailerType(item.trailerType);
      setMessage(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setTrailerUrl(null);
    setTrailerType(null);
    setMessage(null);

    const params = new URLSearchParams();
    params.set('title', item.title);
    params.set('mediaType', item.mediaType);
    if (item.tmdbId) params.set('tmdbId', String(item.tmdbId));

    fetch(`/api/discover/trailer?${params.toString()}`)
      .then((res) => res.json())
      .then(
        (data: {
          ok?: boolean;
          trailerUrl?: string;
          trailerType?: 'youtube' | 'video';
          message?: string;
        }) => {
          if (cancelled) return;
          if (data.ok && data.trailerUrl && data.trailerType) {
            setTrailerUrl(data.trailerUrl);
            setTrailerType(data.trailerType);
          } else {
            setMessage(
              data.message ||
                'No direct trailer stream found for this title yet. Configure TMDB in the APIs section for official YouTube trailers.'
            );
          }
        }
      )
      .catch(() => {
        if (!cancelled) {
          setMessage('Unable to fetch trailer right now.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item]);

  if (!item) return null;

  const handleFollowClick = async () => {
    setFollowing(true);
    try {
      await onFollow(item);
    } finally {
      setFollowing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`${item.title} trailer`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[#1a202b] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {item.mediaType === 'tv' ? (
                <Tv className="h-4 w-4 shrink-0 text-cyan-400" />
              ) : (
                <Film className="h-4 w-4 shrink-0 text-cyan-400" />
              )}
              <h2 className="truncate text-sm font-semibold text-slate-100">{item.title}</h2>
              {item.year && (
                <span className="font-mono text-xs tabular-nums text-slate-400">({item.year})</span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
              {item.subtitle && <span>{item.subtitle}</span>}
              {item.network && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-cyan-300">{item.network}</span>
                </>
              )}
              {item.releaseDate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{item.releaseDate}</span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close trailer modal"
            className="rounded border border-[#222a36] bg-[#090c11] p-1.5 text-slate-400 hover:border-cyan-500/40 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Video / Player Area */}
        <div className="relative aspect-video w-full bg-[#05070a]">
          {loading ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-cyan-300">
              <Play className="h-6 w-6 animate-pulse" />
              <span>Resolving trailer stream...</span>
            </div>
          ) : trailerUrl && trailerType === 'youtube' ? (
            <iframe
              src={trailerUrl}
              title={`${item.title} official trailer`}
              className="h-full w-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : trailerUrl && trailerType === 'video' ? (
            <video
              src={trailerUrl}
              controls
              autoPlay
              playsInline
              poster={item.backdropUrl || item.posterUrl || undefined}
              className="h-full w-full bg-black object-contain"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center px-8 text-center">
              <p className="text-sm font-medium text-slate-200">No playable trailer stream linked</p>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                {message ||
                  'Add your TMDB API key in the APIs section to stream official YouTube trailers for every upcoming movie and series.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenApis();
                }}
                className="mt-4 rounded border border-cyan-500/60 bg-cyan-500/12 px-4 py-1.5 font-mono text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20"
              >
                Open APIs Settings
              </button>
            </div>
          )}
        </div>

        {/* Overview & Quick Actions */}
        <div className="flex flex-col gap-4 border-t border-[#1a202b] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="line-clamp-2 flex-1 text-xs leading-relaxed text-slate-400">
            {item.overview || 'Track this release in your library or search configured indexers.'}
          </p>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={item.inLibrary || following}
              onClick={handleFollowClick}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                item.inLibrary
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-[#222a36] bg-[#090c11] text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300'
              }`}
            >
              {item.inLibrary ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {item.inLibrary ? 'Following' : following ? 'Adding...' : 'Follow'}
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onSearchIndexers(item);
              }}
              className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/15 px-3.5 py-1.5 font-mono text-xs font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-cyan-500/25"
            >
              <Search className="h-3.5 w-3.5" />
              Search Indexers
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
