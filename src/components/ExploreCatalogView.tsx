import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  EyeOff,
  Film,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Tv,
} from 'lucide-react';
import type { CatalogBrowseResponse, CatalogItem, LibraryItem } from '../types.ts';
import { normalizeTitleKey } from './HudMicroCalendar.tsx';

interface ExploreCatalogViewProps {
  libraryItems: LibraryItem[];
  onFollowItem: (item: CatalogItem) => Promise<void>;
  onUnfollowItem: (libraryItem: LibraryItem) => Promise<void>;
  onInspectItem: (item: CatalogItem) => void;
  onOpenApis: () => void;
}

function ExplorePosterCard({
  item,
  matchedLibraryItem,
  busy,
  onToggleFollow,
  onInspect,
}: {
  item: CatalogItem;
  matchedLibraryItem: LibraryItem | null;
  busy: boolean;
  onToggleFollow: () => void;
  onInspect: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const isOnVault = Boolean(
    matchedLibraryItem &&
      (matchedLibraryItem.status === 'available' || Boolean(matchedLibraryItem.vault_path))
  );

  const subtitleText = [item.network, item.genres?.slice(0, 2).join(' / ')]
    .filter(Boolean)
    .join(' · ');

  return (
    <article className="group flex flex-col overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117] transition-colors hover:border-cyan-500/45">
      <button
        type="button"
        onClick={onInspect}
        className="relative aspect-[2/3] w-full overflow-hidden bg-[#090d14] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
      >
        {item.posterUrl && !imgFailed ? (
          <img
            src={item.posterUrl}
            alt={`${item.title} poster`}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col justify-between bg-gradient-to-b from-[#0e1522] to-[#080b11] p-3.5">
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
              <span>{item.year ?? 'NEW'}</span>
              {item.mediaType === 'tv' ? (
                <Tv className="h-3.5 w-3.5 text-cyan-400" />
              ) : (
                <Film className="h-3.5 w-3.5 text-cyan-400" />
              )}
            </div>
            <div>
              <div className="line-clamp-3 font-display text-sm font-semibold text-slate-100">
                {item.title}
              </div>
              {item.network && (
                <div className="mt-1 truncate text-[11px] text-cyan-400">{item.network}</div>
              )}
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#07090d] via-[#07090d]/60 to-transparent" />

        {matchedLibraryItem && (
          <span
            className={`pointer-events-none absolute top-2 left-2 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide backdrop-blur-xs ${
              isOnVault
                ? 'border-emerald-400/70 bg-[#061d14]/92 text-emerald-300'
                : 'border-cyan-500/50 bg-[#071520]/90 text-cyan-200'
            }`}
          >
            {isOnVault ? 'ON VAULT' : 'FOLLOWED'}
          </span>
        )}

        <div className="pointer-events-none absolute right-2.5 bottom-2 left-2.5 flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
          <span className="text-slate-200">{item.year ?? (item.mediaType === 'tv' ? 'TV' : 'FILM')}</span>
          {typeof item.rating === 'number' && item.rating > 0 && (
            <span className="text-amber-300">★ {item.rating.toFixed(1)}</span>
          )}
        </div>
      </button>

      <div className="flex flex-1 flex-col justify-between p-3">
        <button
          type="button"
          onClick={onInspect}
          className="text-left focus-visible:outline-none"
        >
          <h3 className="truncate text-xs font-semibold text-slate-100 group-hover:text-cyan-200" title={item.title}>
            {item.title}
          </h3>
          <div className="mt-0.5 truncate text-[11px] text-slate-400">
            {subtitleText || (item.mediaType === 'tv' ? 'TV Series' : 'Feature Film')}
          </div>
        </button>

        <div className="mt-2.5 border-t border-[#1a202b] pt-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onToggleFollow}
            className={`group/btn flex w-full items-center justify-center gap-1.5 rounded border px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
              matchedLibraryItem
                ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-300 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-200'
                : 'border-cyan-500/45 bg-cyan-500/10 text-cyan-300 hover:border-cyan-400 hover:bg-cyan-500/20'
            }`}
          >
            {matchedLibraryItem ? (
              <>
                <Check className="h-3 w-3 group-hover/btn:hidden" />
                <Trash2 className="hidden h-3 w-3 group-hover/btn:inline" />
                <span className="group-hover/btn:hidden">Following</span>
                <span className="hidden group-hover/btn:inline">Remove</span>
              </>
            ) : (
              <>
                <Plus className="h-3 w-3" />
                <span>Follow</span>
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}

export function ExploreCatalogView({
  libraryItems,
  onFollowItem,
  onUnfollowItem,
  onInspectItem,
  onOpenApis,
}: ExploreCatalogViewProps) {
  const [mediaType, setMediaType] = useState<'tv' | 'movie' | 'all'>('tv');
  const [category, setCategory] = useState<'trending' | 'popular' | 'top_rated'>('trending');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('all');
  const [selectedNetwork, setSelectedNetwork] = useState('all');
  const [hideFollowed, setHideFollowed] = useState(false);

  const [browseData, setBrowseData] = useState<CatalogBrowseResponse | null>(null);
  const [searchResults, setSearchResults] = useState<CatalogItem[] | null>(null);
  const [searchSources, setSearchSources] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Load browse catalog when mediaType or category changes
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const params = new URLSearchParams({ category, type: mediaType });
    fetch(`/api/catalog/browse?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Catalog browse failed (HTTP ${res.status})`);
        return (await res.json()) as CatalogBrowseResponse;
      })
      .then((data) => {
        setBrowseData(data);
        setSelectedGenre('all');
        setSelectedNetwork('all');
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Unable to load catalog.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [category, mediaType]);

  // Live debounced search across TVmaze + TMDB / Apple TV
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults(null);
      setSearchSources([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ q: trimmed, type: mediaType });
        const res = await fetch(`/api/catalog/search?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Search failed (HTTP ${res.status})`);
        const data = (await res.json()) as { items: CatalogItem[]; sources: string[] };
        setSearchResults(data.items ?? []);
        setSearchSources(data.sources ?? []);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Catalog search failed.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 260);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, mediaType]);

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

  const findLibraryMatch = (item: CatalogItem): LibraryItem | null => {
    const norm = normalizeTitleKey(item.title);
    return (
      libraryLookup.byKey.get(`${item.mediaType}:${norm}`) ??
      libraryLookup.byTitle.get(norm) ??
      null
    );
  };

  const activeItems = searchResults !== null ? searchResults : browseData?.items ?? [];

  const { genres, networks } = useMemo(() => {
    if (searchResults === null && browseData) {
      return {
        genres: browseData.availableGenres,
        networks: browseData.availableNetworks,
      };
    }
    const gSet = new Set<string>();
    const nSet = new Set<string>();
    for (const item of activeItems) {
      for (const g of item.genres ?? []) gSet.add(g);
      if (item.network) nSet.add(item.network);
    }
    return {
      genres: Array.from(gSet).sort(),
      networks: Array.from(nSet).sort(),
    };
  }, [searchResults, browseData, activeItems]);

  const visibleItems = useMemo(() => {
    return activeItems.filter((item) => {
      if (hideFollowed && findLibraryMatch(item)) return false;
      if (selectedGenre !== 'all') {
        const hasGenre = (item.genres ?? []).some(
          (g) => g.toLowerCase() === selectedGenre.toLowerCase()
        );
        if (!hasGenre) return false;
      }
      if (selectedNetwork !== 'all') {
        if ((item.network ?? '').toLowerCase() !== selectedNetwork.toLowerCase()) return false;
      }
      return true;
    });
  }, [activeItems, hideFollowed, selectedGenre, selectedNetwork, libraryLookup]);

  const handleToggle = async (item: CatalogItem) => {
    setBusyId(item.id);
    try {
      const existing = findLibraryMatch(item);
      if (existing) {
        await onUnfollowItem(existing);
      } else {
        await onFollowItem(item);
      }
    } finally {
      setBusyId(null);
    }
  };

  const hasFilters =
    selectedGenre !== 'all' || selectedNetwork !== 'all' || hideFollowed || Boolean(searchQuery.trim());
  const activeSources = searchResults !== null ? searchSources : browseData?.sources ?? [];

  return (
    <div className="space-y-5">
      {/* Control Header */}
      <section className="rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1a202b] px-5 py-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-base font-semibold text-slate-100">Explore Catalog</h1>
              <span className="font-mono text-xs tabular-nums text-emerald-400">
                {visibleItems.length}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Browse shows and movies, peek at seasons & details, and add or remove from your Library in one click.
            </p>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="font-mono text-[11px] tabular-nums text-slate-400">
              Followed: <span className="text-cyan-400">{libraryItems.length}</span>
            </span>
            {activeSources.length > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-700">
                  ·
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  {activeSources.join(' + ')}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Search + Filter Toolbar */}
        <div className="flex flex-col gap-3 px-5 py-3.5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Live Search */}
            <div className="relative flex-1 lg:max-w-md">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any TV series or movie to follow..."
                className="w-full rounded border border-[#222a36] bg-[#07090d] py-2 pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            {/* Segmented Media Type & Feed Switchers */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex items-center rounded border border-[#1e2530] bg-[#090c11] p-0.5"
                role="tablist"
                aria-label="Media type"
              >
                {(
                  [
                    { key: 'tv', label: 'TV Series' },
                    { key: 'movie', label: 'Movies' },
                    { key: 'all', label: 'All' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={mediaType === tab.key}
                    onClick={() => setMediaType(tab.key)}
                    className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      mediaType === tab.key
                        ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                        : 'border border-transparent text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {!searchQuery.trim() && (
                <div
                  className="inline-flex items-center rounded border border-[#1e2530] bg-[#090c11] p-0.5"
                  role="tablist"
                  aria-label="Sort catalog"
                >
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
                      role="tab"
                      aria-selected={category === tab.key}
                      onClick={() => setCategory(tab.key)}
                      className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        category === tab.key
                          ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                          : 'border border-transparent text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Secondary Filter Strip: Genre, Network, Hide Followed */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#161c26] pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by genre"
                value={selectedGenre}
                onChange={(e) => setSelectedGenre(e.target.value)}
                className="rounded border border-[#1e2530] bg-[#090c11] px-2.5 py-1.5 text-xs text-slate-300 focus:border-cyan-400 focus:outline-none"
              >
                <option value="all">All Genres</option>
                {genres.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by network"
                value={selectedNetwork}
                onChange={(e) => setSelectedNetwork(e.target.value)}
                className="rounded border border-[#1e2530] bg-[#090c11] px-2.5 py-1.5 text-xs text-slate-300 focus:border-cyan-400 focus:outline-none"
              >
                <option value="all">All Networks</option>
                {networks.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setHideFollowed((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  hideFollowed
                    ? 'border-cyan-500/60 bg-cyan-500/12 text-cyan-300'
                    : 'border-[#1e2530] bg-[#090c11] text-slate-400 hover:border-slate-600 hover:text-slate-200'
                }`}
              >
                <EyeOff className="h-3.5 w-3.5" />
                Hide Followed
              </button>

              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedGenre('all');
                    setSelectedNetwork('all');
                    setHideFollowed(false);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 font-mono text-[11px] text-slate-400 transition-colors hover:border-slate-500 hover:text-slate-100 whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              )}
            </div>

            {browseData && !browseData.tmdbConfigured && mediaType !== 'tv' && (
              <button
                type="button"
                onClick={onOpenApis}
                className="font-mono text-[11px] text-cyan-400 underline-offset-4 hover:underline"
              >
                Add TMDB key in APIs for expanded movie catalog
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Catalog Grid */}
      {loading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {Array.from({ length: 12 }).map((_, i) => (
            <div
              key={i}
              className="overflow-hidden rounded-lg border border-[#1a202b] bg-[#0d1117]"
            >
              <div className="aspect-[2/3] animate-pulse bg-[#111722]" />
              <div className="space-y-2 p-3">
                <div className="h-3.5 w-3/4 animate-pulse rounded bg-[#161e2c]" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-[#121926]" />
                <div className="mt-2 h-7 w-full animate-pulse rounded bg-[#121926]" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-rose-500/35 bg-[#120b0e] px-6 py-12 text-center">
          <div className="text-sm font-medium text-rose-300">{error}</div>
          <p className="text-xs text-slate-400">Check your API configuration or try searching again.</p>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-[#1e2530] bg-[#0d1117] px-6 py-14 text-center">
          <div className="text-sm font-medium text-slate-200">No titles match the current filters</div>
          <p className="max-w-md text-xs text-slate-400">
            Clear your genre, network, or Hide Followed filter to view more titles.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSelectedGenre('all');
              setSelectedNetwork('all');
              setHideFollowed(false);
            }}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/12 px-3.5 py-1.5 font-mono text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {visibleItems.map((item) => (
            <ExplorePosterCard
              key={item.id}
              item={item}
              matchedLibraryItem={findLibraryMatch(item)}
              busy={busyId === item.id}
              onToggleFollow={() => void handleToggle(item)}
              onInspect={() => onInspectItem(item)}
            />
          ))}
        </div>
      )}

      {loading && activeItems.length > 0 && (
        <div className="flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
          Updating catalog...
        </div>
      )}
    </div>
  );
}
