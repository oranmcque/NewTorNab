import React, { useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  LayoutGrid,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Tv,
  Wifi,
} from 'lucide-react';
import type { DiscoverFeedResponse, DiscoverItem } from '../types.ts';
import { TrailerModal } from './TrailerModal.tsx';

interface DiscoverHomeViewProps {
  feed: DiscoverFeedResponse | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onFollowItem: (item: DiscoverItem) => Promise<void>;
  onSearchIndexers: (item: DiscoverItem) => void;
  onOpenApis: () => void;
}

function formatDayLabel(isoDate: string, todayIso: string): { short: string; dayNum: string } {
  if (isoDate === todayIso) {
    return { short: 'Today', dayNum: isoDate.slice(8, 10) };
  }
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    return { short: isoDate.slice(5), dayNum: '' };
  }
  const today = new Date(`${todayIso}T12:00:00Z`);
  const diffDays = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (diffDays === 1) {
    return { short: 'Tomorrow', dayNum: isoDate.slice(8, 10) };
  }
  return {
    short: d.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' }),
    dayNum: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  };
}

function MediaPosterCard({
  item,
  busyFollow,
  onFollow,
  onSearch,
  onTrailer,
}: {
  item: DiscoverItem;
  busyFollow: boolean;
  onFollow: (item: DiscoverItem) => void;
  onSearch: (item: DiscoverItem) => void;
  onTrailer: (item: DiscoverItem) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <article className="group flex w-[184px] shrink-0 flex-col overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117] transition-colors hover:border-cyan-500/45 sm:w-[196px]">
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#090c11]">
        {item.posterUrl && !imgFailed ? (
          <img
            src={item.posterUrl}
            alt={`${item.title} poster`}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col justify-between bg-[#0a0f18] p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-mono tabular-nums">{item.releaseDate.slice(5)}</span>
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

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#07090d] via-[#07090d]/60 to-transparent" />

        {/* Play Trailer button overlay */}
        <button
          type="button"
          onClick={() => onTrailer(item)}
          title={item.trailerUrl ? 'Play trailer' : 'Look up trailer'}
          className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded border border-cyan-400/50 bg-[#07090d]/85 px-2 py-1 font-mono text-[10px] font-medium text-cyan-300 backdrop-blur-xs transition-colors hover:border-cyan-300 hover:bg-cyan-500/20"
        >
          <Play className="h-2.5 w-2.5 fill-current" />
          Trailer
        </button>

        {/* Bottom metadata strip */}
        <div className="pointer-events-none absolute right-2.5 bottom-2 left-2.5 flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate font-mono text-cyan-300">
            {item.episodeCode || item.releaseDate}
          </span>
          {item.airTime ? (
            <span className="shrink-0 font-mono tabular-nums text-slate-200">{item.airTime}</span>
          ) : item.rating ? (
            <span className="shrink-0 font-mono tabular-nums text-amber-300">
              {item.rating.toFixed(1)}
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between p-3">
        <div>
          <h3 className="truncate text-xs font-semibold text-slate-100" title={item.title}>
            {item.title}
          </h3>
          <div className="mt-0.5 truncate text-[11px] text-slate-400">
            {item.subtitle || item.network || item.releaseDate}
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
            <span className="truncate">{item.network || item.source.toUpperCase()}</span>
            <span className="shrink-0 font-mono tabular-nums">{item.releaseDate.slice(5)}</span>
          </div>
        </div>

        <div className="mt-2.5 flex items-center gap-1.5 border-t border-[#1a202b] pt-2.5">
          <button
            type="button"
            onClick={() => onSearch(item)}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 font-mono text-[11px] font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20"
          >
            <Search className="h-3 w-3" />
            Search
          </button>
          <button
            type="button"
            disabled={item.inLibrary || busyFollow}
            onClick={() => onFollow(item)}
            title={item.inLibrary ? 'Already in Followed Library' : 'Add to Followed Library'}
            className={`inline-flex items-center justify-center rounded border px-2 py-1 font-mono text-[11px] transition-colors ${
              item.inLibrary
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-[#222a36] bg-[#090c11] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300'
            }`}
          >
            {item.inLibrary ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
          </button>
        </div>
      </div>
    </article>
  );
}

function HorizontalSliderSection({
  title,
  subtitle,
  metaRight,
  items,
  emptyMessage,
  headerSlot,
  busyFollowId,
  onFollow,
  onSearch,
  onTrailer,
}: {
  title: string;
  subtitle: string;
  metaRight?: React.ReactNode;
  items: DiscoverItem[];
  emptyMessage: string;
  headerSlot?: React.ReactNode;
  busyFollowId: string | null;
  onFollow: (item: DiscoverItem) => void;
  onSearch: (item: DiscoverItem) => void;
  onTrailer: (item: DiscoverItem) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);

  const scrollByAmount = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.max(420, el.clientWidth * 0.78), behavior: 'smooth' });
  };

  return (
    <section className="rounded-lg border border-[#1e2530] bg-[#0d1117]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1a202b] px-5 py-3.5">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
            <span className="font-mono text-[11px] tabular-nums text-cyan-400">
              {items.length}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          {metaRight}
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => scrollByAmount(-1)}
              aria-label={`Scroll ${title} left`}
              className="rounded border border-[#222a36] bg-[#090c11] p-1.5 text-slate-300 transition-colors hover:border-cyan-500/50 hover:text-cyan-300"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => scrollByAmount(1)}
              aria-label={`Scroll ${title} right`}
              className="rounded border border-[#222a36] bg-[#090c11] p-1.5 text-slate-300 transition-colors hover:border-cyan-500/50 hover:text-cyan-300"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {headerSlot && <div className="border-b border-[#1a202b] bg-[#0a0e14] px-5 py-2.5">{headerSlot}</div>}

      <div className="p-4">
        {items.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">{emptyMessage}</div>
        ) : (
          <div
            ref={trackRef}
            className="flex gap-3.5 overflow-x-auto pb-2"
            style={{ scrollbarWidth: 'thin' }}
          >
            {items.map((item) => (
              <MediaPosterCard
                key={item.id}
                item={item}
                busyFollow={busyFollowId === item.id}
                onFollow={onFollow}
                onSearch={onSearch}
                onTrailer={onTrailer}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export function DiscoverHomeView({
  feed,
  loading,
  onRefresh,
  onFollowItem,
  onSearchIndexers,
  onOpenApis,
}: DiscoverHomeViewProps) {
  const [viewMode, setViewMode] = useState<'sliders' | 'calendar'>('sliders');
  const [selectedDay, setSelectedDay] = useState<string>('all');
  const [calendarFilter, setCalendarFilter] = useState<'all' | 'tv' | 'movie' | 'followed'>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [busyFollowId, setBusyFollowId] = useState<string | null>(null);
  const [activeTrailerItem, setActiveTrailerItem] = useState<DiscoverItem | null>(null);

  const todayDate = feed?.todayDate ?? new Date().toISOString().slice(0, 10);

  const calendarDays = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of feed?.upcomingShows ?? []) {
      counts.set(item.releaseDate, (counts.get(item.releaseDate) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, count]) => ({ date, count }));
  }, [feed?.upcomingShows]);

  const filteredUpcomingSlider = useMemo(() => {
    const list = feed?.upcomingShows ?? [];
    if (selectedDay === 'all') return list;
    return list.filter((i) => i.releaseDate === selectedDay);
  }, [feed?.upcomingShows, selectedDay]);

  const calendarGrouped = useMemo(() => {
    const combined: DiscoverItem[] = [
      ...(feed?.upcomingShows ?? []),
      ...(feed?.comingSoonMovies ?? []),
    ];

    const filtered = combined.filter((item) => {
      if (calendarFilter === 'tv') return item.mediaType === 'tv';
      if (calendarFilter === 'movie') return item.mediaType === 'movie';
      if (calendarFilter === 'followed') return Boolean(item.inLibrary);
      return true;
    });

    const groups = new Map<string, DiscoverItem[]>();
    for (const item of filtered) {
      const key = item.releaseDate || todayDate;
      const existing = groups.get(key) ?? [];
      existing.push(item);
      groups.set(key, existing);
    }

    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [feed?.upcomingShows, feed?.comingSoonMovies, calendarFilter, todayDate]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleFollow = async (item: DiscoverItem) => {
    setBusyFollowId(item.id);
    try {
      await onFollowItem(item);
    } finally {
      setBusyFollowId(null);
    }
  };

  const tmdbConfigured = feed?.sources.some((s) => s.id === 'tmdb' && s.status === 'live');

  return (
    <div className="space-y-5">
      {/* Home Console Top Bar */}
      <section className="rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1a202b] px-5 py-4">
          <div>
            <h1 className="text-base font-semibold text-slate-100">
              Upcoming Calendar, Airing Shows &amp; Trailers
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Live airing schedules, upcoming episodes, coming soon movies, and MovieGasm-style
              trailer previews connected to your indexers.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-md border border-[#1e2530] bg-[#0a0e14] p-1">
              <button
                type="button"
                onClick={() => setViewMode('sliders')}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'sliders'
                    ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Home Sliders
              </button>
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'calendar'
                    ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                <Calendar className="h-3.5 w-3.5" />
                Release Calendar
              </button>
            </div>

            <button
              type="button"
              disabled={refreshing || loading}
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-300 transition-colors hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <button
              type="button"
              onClick={onOpenApis}
              className="inline-flex items-center gap-1.5 rounded border border-cyan-500/50 bg-cyan-500/10 px-3 py-1.5 font-mono text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20"
            >
              <Wifi className="h-3.5 w-3.5" />
              Metadata APIs
            </button>
          </div>
        </div>

        {/* Connected Feeds Summary Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0a0e14] px-5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {(feed?.sources ?? []).map((src) => (
              <div key={src.id} className="flex items-center gap-1.5">
                <span className="font-medium text-slate-200">{src.name}</span>
                <span
                  className={`font-mono text-[11px] ${
                    src.status === 'live'
                      ? 'text-emerald-400'
                      : src.status === 'error'
                        ? 'text-rose-400'
                        : 'text-slate-500'
                  }`}
                >
                  {src.message || src.status}
                </span>
              </div>
            ))}
          </div>

          {!tmdbConfigured && (
            <button
              type="button"
              onClick={onOpenApis}
              className="font-mono text-[11px] text-cyan-400 hover:text-cyan-300"
            >
              + Add TMDB / Watchmode / Trakt keys for full theatrical slate
            </button>
          )}
        </div>
      </section>

      {loading && !feed ? (
        <div className="space-y-5">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-5"
            >
              <div className="mb-4 h-4 w-56 animate-pulse rounded bg-[#151c27]" />
              <div className="flex gap-4 overflow-hidden">
                {Array.from({ length: 6 }).map((__, j) => (
                  <div
                    key={j}
                    className="h-72 w-[184px] shrink-0 animate-pulse rounded-lg bg-[#141b25]"
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : viewMode === 'sliders' ? (
        <div className="space-y-5">
          {/* 1. Upcoming Shows Calendar Slider */}
          <HorizontalSliderSection
            title="Upcoming Shows Calendar"
            subtitle="7-day broadcast and streaming episode schedule — pick a day or browse the full week."
            items={filteredUpcomingSlider}
            emptyMessage="No scheduled shows found for this date."
            busyFollowId={busyFollowId}
            onFollow={(item) => void handleFollow(item)}
            onSearch={onSearchIndexers}
            onTrailer={setActiveTrailerItem}
            headerSlot={
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedDay('all')}
                  className={`rounded px-3 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                    selectedDay === 'all'
                      ? 'border border-cyan-500/70 bg-cyan-500/15 text-cyan-200'
                      : 'border border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  All 7 Days ({feed?.upcomingShows.length ?? 0})
                </button>
                {calendarDays.map((day) => {
                  const lbl = formatDayLabel(day.date, todayDate);
                  const active = selectedDay === day.date;
                  return (
                    <button
                      key={day.date}
                      type="button"
                      onClick={() => setSelectedDay(day.date)}
                      className={`rounded px-3 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'border border-cyan-500/70 bg-cyan-500/15 text-cyan-200'
                          : 'border border-transparent text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {lbl.short}
                      {lbl.short !== 'Today' && lbl.short !== 'Tomorrow' ? ` ${lbl.dayNum}` : ''}{' '}
                      <span className="text-slate-500">({day.count})</span>
                    </button>
                  );
                })}
              </div>
            }
          />

          {/* 2. Airing Today & Tonight Slider */}
          <HorizontalSliderSection
            title="Airing Today & Tonight"
            subtitle="Broadcast networks and streaming episodes dropping today."
            items={feed?.airingToday ?? []}
            emptyMessage="No episodes airing today from active TV providers."
            busyFollowId={busyFollowId}
            onFollow={(item) => void handleFollow(item)}
            onSearch={onSearchIndexers}
            onTrailer={setActiveTrailerItem}
          />

          {/* 3. Coming Soon Movies & MovieGasm Trailers Slider */}
          <HorizontalSliderSection
            title="Coming Soon Movies & Trailers"
            subtitle="Upcoming theatrical releases and playable MovieGasm / TMDB trailers — click Trailer to watch in-app."
            metaRight={
              <span className="hidden items-center gap-1 font-mono text-[11px] text-slate-400 sm:inline-flex">
                <Clapperboard className="h-3.5 w-3.5 text-cyan-400" />
                {feed?.trailers.length ?? 0} playable trailers
              </span>
            }
            items={feed?.comingSoonMovies ?? []}
            emptyMessage="Connect TMDB, Watchmode, or a custom MovieGasm feed in APIs to populate upcoming movies."
            busyFollowId={busyFollowId}
            onFollow={(item) => void handleFollow(item)}
            onSearch={onSearchIndexers}
            onTrailer={setActiveTrailerItem}
          />

          {/* 4. Coming Soon Series Slider */}
          <HorizontalSliderSection
            title="Coming Soon & Returning Series"
            subtitle="Upcoming season premieres and anticipated TV shows across TVmaze, TMDB, Watchmode, and Trakt."
            items={feed?.comingSoonShows ?? []}
            emptyMessage="No upcoming series returned yet."
            busyFollowId={busyFollowId}
            onFollow={(item) => void handleFollow(item)}
            onSearch={onSearchIndexers}
            onTrailer={setActiveTrailerItem}
          />
        </div>
      ) : (
        /* Full Release Calendar Grid View */
        <section className="rounded-lg border border-[#1e2530] bg-[#0d1117]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1a202b] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <LayoutGrid className="h-4 w-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-slate-100">Release &amp; Airing Calendar</h2>
            </div>

            <div className="inline-flex items-center rounded-md border border-[#1e2530] bg-[#0a0e14] p-1">
              {(
                [
                  { id: 'all', label: 'All Releases' },
                  { id: 'tv', label: 'TV Shows' },
                  { id: 'movie', label: 'Movies' },
                  { id: 'followed', label: 'Followed Only' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCalendarFilter(tab.id)}
                  className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    calendarFilter === tab.id
                      ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                      : 'border border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[#1a202b]">
            {calendarGrouped.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-slate-400">
                No calendar entries match this filter.
              </div>
            ) : (
              calendarGrouped.map(([date, dayItems]) => {
                const lbl = formatDayLabel(date, todayDate);
                return (
                  <div key={date} className="grid gap-4 p-5 md:grid-cols-[160px_1fr]">
                    <div>
                      <div className="font-mono text-sm font-semibold text-cyan-300">
                        {lbl.short === 'Today' || lbl.short === 'Tomorrow' ? lbl.short : date}
                      </div>
                      <div className="mt-0.5 font-mono text-xs tabular-nums text-slate-400">
                        {date} · {dayItems.length} item{dayItems.length === 1 ? '' : 's'}
                      </div>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                      {dayItems.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-3 rounded-md border border-[#1e2530] bg-[#090c11] p-3 transition-colors hover:border-[#2d384a]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              {item.mediaType === 'tv' ? (
                                <Tv className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                              ) : (
                                <Film className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                              )}
                              <span className="truncate text-xs font-semibold text-slate-100">
                                {item.title}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-400">
                              {item.subtitle || item.network || item.source.toUpperCase()}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-slate-500">
                              {item.airTime && <span>{item.airTime}</span>}
                              {item.network && (
                                <>
                                  {item.airTime && <span aria-hidden="true">·</span>}
                                  <span>{item.network}</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setActiveTrailerItem(item)}
                              title="Watch trailer"
                              className="rounded border border-[#222a36] bg-[#0d1117] p-1.5 text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300"
                            >
                              <Play className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onSearchIndexers(item)}
                              title="Search indexers"
                              className="rounded border border-cyan-500/40 bg-cyan-500/10 p-1.5 text-cyan-300 hover:border-cyan-400 hover:bg-cyan-500/20"
                            >
                              <Search className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={item.inLibrary || busyFollowId === item.id}
                              onClick={() => void handleFollow(item)}
                              title={item.inLibrary ? 'Following' : 'Follow title'}
                              className={`rounded border p-1.5 ${
                                item.inLibrary
                                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                                  : 'border-[#222a36] bg-[#0d1117] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300'
                              }`}
                            >
                              {item.inLibrary ? (
                                <Check className="h-3 w-3" />
                              ) : (
                                <Plus className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      <TrailerModal
        item={activeTrailerItem}
        onClose={() => setActiveTrailerItem(null)}
        onFollow={handleFollow}
        onSearchIndexers={onSearchIndexers}
        onOpenApis={onOpenApis}
      />
    </div>
  );
}
