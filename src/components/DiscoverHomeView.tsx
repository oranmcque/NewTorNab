import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  EyeOff,
  Film,
  LayoutGrid,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  Tv,
  Wifi,
} from 'lucide-react';
import type { DiscoverFeedResponse, DiscoverItem, LibraryItem, QueueItem } from '../types.ts';
import {
  createVaultEnricher,
  formatDayLabel,
  type EnrichedDiscoverItem,
  type VaultBadgeKind,
} from './HudMicroCalendar.tsx';
import { TrailerModal } from './TrailerModal.tsx';

interface DiscoverHomeViewProps {
  feed: DiscoverFeedResponse | null;
  queueItems: QueueItem[];
  libraryItems: LibraryItem[];
  loading: boolean;
  selectedDay: string;
  onSelectDay: (day: string) => void;
  scopeMode: 'followed' | 'all';
  onScopeModeChange: (mode: 'followed' | 'all') => void;
  hideDaytimeNoise: boolean;
  onToggleHideDaytimeNoise: () => void;
  onRefresh: () => Promise<void>;
  onFollowItem: (item: DiscoverItem) => Promise<void>;
  onUnfollowItem: (libraryItem: LibraryItem) => Promise<void>;
  onInspectItem: (item: DiscoverItem) => void;
  onSearchIndexers: (item: DiscoverItem) => void;
  onOpenApis: () => void;
}

function formatHumanDate(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d
    .toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .toUpperCase();
}

function computeSpotlightCountdown(
  item: DiscoverItem,
  nowMs: number,
  todayIso: string
): { label: string; isLiveSoon: boolean } {
  if (item.mediaType === 'tv') {
    let targetMs: number | null = null;

    if (item.airStamp) {
      const parsed = Date.parse(item.airStamp);
      if (Number.isFinite(parsed)) targetMs = parsed;
    }

    if (targetMs === null && item.releaseDate) {
      const timeStr =
        item.airTime && /^\d{2}:\d{2}/.test(item.airTime) ? item.airTime.slice(0, 5) : '20:00';
      const parsedLocal = Date.parse(`${item.releaseDate}T${timeStr}:00`);
      if (Number.isFinite(parsedLocal)) targetMs = parsedLocal;
    }

    if (targetMs !== null) {
      const diffMs = targetMs - nowMs;
      const diffMins = Math.round(diffMs / 60_000);

      if (diffMins <= 0 && diffMins >= -60) {
        return { label: 'AIRING NOW', isLiveSoon: true };
      }

      if (diffMins > 0 && diffMins < 60) {
        return { label: `AIRS IN ${diffMins}M`, isLiveSoon: true };
      }

      if (diffMins >= 60 && diffMins < 24 * 60) {
        const hours = Math.floor(diffMins / 60);
        const mins = diffMins % 60;
        return {
          label: mins > 0 ? `AIRS IN ${hours}H ${mins}M` : `AIRS IN ${hours}H`,
          isLiveSoon: true,
        };
      }

      if (diffMins >= 24 * 60) {
        const days = Math.floor(diffMins / (24 * 60));
        const remHours = Math.floor((diffMins % (24 * 60)) / 60);
        if (days <= 7) {
          return {
            label: remHours > 0 ? `AIRS IN ${days}D ${remHours}H` : `AIRS IN ${days}D`,
            isLiveSoon: false,
          };
        }
      }

      if (item.releaseDate === todayIso && item.airTime) {
        return { label: `AIRED TODAY · ${item.airTime}`, isLiveSoon: false };
      }
    }

    return {
      label: item.airTime
        ? `${formatHumanDate(item.releaseDate)} · ${item.airTime}`
        : formatHumanDate(item.releaseDate),
      isLiveSoon: false,
    };
  }

  const todayMid = Date.parse(`${todayIso}T00:00:00Z`);
  const relMid = Date.parse(`${item.releaseDate}T00:00:00Z`);
  if (Number.isFinite(todayMid) && Number.isFinite(relMid)) {
    const diffDays = Math.round((relMid - todayMid) / 86_400_000);
    if (diffDays === 0) {
      return { label: `IN THEATERS TODAY · ${formatHumanDate(item.releaseDate)}`, isLiveSoon: true };
    }
    if (diffDays === 1) {
      return { label: `RELEASES TOMORROW · ${formatHumanDate(item.releaseDate)}`, isLiveSoon: true };
    }
    if (diffDays > 1 && diffDays <= 45) {
      return {
        label: `RELEASES IN ${diffDays}D · ${formatHumanDate(item.releaseDate)}`,
        isLiveSoon: diffDays <= 7,
      };
    }
  }

  return { label: `RELEASE ${formatHumanDate(item.releaseDate)}`, isLiveSoon: false };
}

function getBadgeStyle(kind: VaultBadgeKind): string {
  switch (kind) {
    case 'queue':
    case 'grabbed':
      return 'border-cyan-400/75 bg-[#071822]/92 text-cyan-200';
    case 'vault':
      return 'border-emerald-400/70 bg-[#061d14]/92 text-emerald-300';
    case 'followed':
      return 'border-[#2c3748] bg-[#0a0f18]/92 text-slate-100';
    case 'meta':
    default:
      return 'border-[#222c3a] bg-[#080c12]/88 text-slate-200';
  }
}

function SpotlightHeroBanner({
  candidates,
  todayDate,
  busyFollowId,
  onToggleFollow,
  onInspect,
  onSearch,
  onTrailer,
}: {
  candidates: EnrichedDiscoverItem[];
  todayDate: string;
  busyFollowId: string | null;
  onToggleFollow: (item: EnrichedDiscoverItem) => void;
  onInspect: (item: DiscoverItem) => void;
  onSearch: (item: DiscoverItem) => void;
  onTrailer: (item: DiscoverItem) => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const safeIndex = candidates.length > 0 ? activeIndex % candidates.length : 0;
  const item = candidates[safeIndex];

  useEffect(() => {
    setBackdropFailed(false);
    setPosterFailed(false);
  }, [item?.id]);

  if (!item) return null;

  const countdown = computeSpotlightCountdown(item, nowMs, todayDate);
  const artSrc = item.backdropUrl || item.posterUrl || null;
  const releaseTag =
    item.mediaType === 'movie'
      ? item.releaseDate > todayDate
        ? 'UPCOMING THEATRICAL'
        : 'FEATURED FILM'
      : item.episodeCode
        ? `${item.episodeCode}${item.network ? ` · ${item.network.toUpperCase()}` : ''}`
        : `AIRING SERIES${item.network ? ` · ${item.network.toUpperCase()}` : ''}`;

  return (
    <section
      aria-label="Spotlight feature"
      className="relative overflow-hidden rounded-lg border border-[#1e2530] bg-[#0b1017]"
    >
      <div className="absolute inset-0">
        {artSrc && !backdropFailed ? (
          <img
            src={artSrc}
            alt={`${item.title} backdrop`}
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="h-full w-full scale-[1.02] object-cover object-center opacity-50 transition-transform duration-500"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-[#0e1726] via-[#0a1019] to-[#07090d]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-[#07090d] via-[#07090d]/88 to-[#07090d]/35" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#07090d] via-transparent to-[#07090d]/45" />
      </div>

      <div className="relative z-10 flex flex-col justify-between gap-6 p-5 sm:p-7 md:flex-row md:items-end lg:min-h-[304px] lg:p-8">
        <div className="flex min-w-0 flex-1 items-start gap-5">
          {item.posterUrl && !posterFailed && (
            <div className="hidden aspect-[2/3] w-[132px] shrink-0 overflow-hidden rounded-md border border-[#243040] bg-[#090d14] shadow-2xl md:block lg:w-[144px]">
              <img
                src={item.posterUrl}
                alt={`${item.title} poster`}
                referrerPolicy="no-referrer"
                onError={() => setPosterFailed(true)}
                className="h-full w-full object-cover"
              />
            </div>
          )}

          <div className="min-w-0 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              <span className="rounded border border-cyan-500/45 bg-cyan-500/12 px-2 py-0.5 font-medium text-cyan-300">
                {releaseTag}
              </span>

              <span
                className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-medium tabular-nums ${
                  countdown.isLiveSoon
                    ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-300'
                    : 'border-[#253041] bg-[#0a0f17]/90 text-slate-200'
                }`}
              >
                <Clock className="h-3 w-3" />
                {countdown.label}
              </span>

              {item.badge && item.badge.kind !== 'meta' && (
                <span
                  className={`rounded border px-2 py-0.5 font-medium tracking-wide ${getBadgeStyle(
                    item.badge.kind
                  )}`}
                >
                  {item.badge.label}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => onInspect(item)}
              className="mt-3 block text-left focus-visible:outline-none"
            >
              <h2 className="font-display text-2xl font-bold tracking-tight text-slate-50 text-balance transition-colors hover:text-cyan-200 sm:text-3xl">
                {item.title}
              </h2>
            </button>

            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-300">
              {item.subtitle && <span className="font-medium text-cyan-300">{item.subtitle}</span>}
              {item.network && (
                <>
                  {item.subtitle && (
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                  )}
                  <span>{item.network}</span>
                </>
              )}
              {typeof item.rating === 'number' && item.rating > 0 && (
                <>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-300">
                    <Star className="h-3 w-3 fill-current" />
                    {item.rating.toFixed(1)}
                  </span>
                </>
              )}
              {item.genres && item.genres.length > 0 && (
                <>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-400">{item.genres.slice(0, 3).join(' / ')}</span>
                </>
              )}
            </div>

            {item.overview && (
              <p className="mt-3 line-clamp-2 max-w-xl text-xs leading-relaxed text-slate-300/90 sm:text-sm">
                {item.overview}
              </p>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onTrailer(item)}
                className="inline-flex items-center gap-2 rounded border border-cyan-400/75 bg-cyan-500/20 px-4 py-2 font-mono text-xs font-semibold text-cyan-200 transition-colors hover:border-cyan-300 hover:bg-cyan-500/30 whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Watch Trailer
              </button>

              <button
                type="button"
                onClick={() => onSearch(item)}
                className="inline-flex items-center gap-2 rounded border border-[#2a3648] bg-[#0d1117]/90 px-4 py-2 font-mono text-xs font-medium text-slate-100 transition-colors hover:border-cyan-500/60 hover:text-cyan-200 whitespace-nowrap shrink-0"
              >
                <Search className="h-3.5 w-3.5 text-cyan-400" />
                Search Indexers
              </button>

              <button
                type="button"
                disabled={busyFollowId === item.id}
                onClick={() => onToggleFollow(item)}
                title={
                  item.resolvedInLibrary
                    ? 'Click to remove from Followed Library'
                    : 'Add to Followed Library'
                }
                className={`group/hero-follow inline-flex items-center gap-1.5 rounded border px-3 py-2 font-mono text-xs transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  item.resolvedOnVault
                    ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-300 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-200'
                    : item.resolvedInLibrary
                      ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-300 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-200'
                      : 'border-[#222b38] bg-[#090d14]/85 text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300'
                }`}
              >
                {item.resolvedInLibrary ? (
                  <>
                    <Check className="h-3.5 w-3.5 group-hover/hero-follow:hidden" />
                    <Trash2 className="hidden h-3.5 w-3.5 group-hover/hero-follow:inline" />
                    <span className="group-hover/hero-follow:hidden">
                      {item.resolvedOnVault ? 'On Vault' : 'Following'}
                    </span>
                    <span className="hidden group-hover/hero-follow:inline">Unfollow</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    Follow
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {candidates.length > 1 && (
          <div className="flex items-center gap-1.5 self-end">
            <span className="mr-1 font-mono text-[11px] tabular-nums text-slate-400">
              {String(safeIndex + 1).padStart(2, '0')} / {String(candidates.length).padStart(2, '0')}
            </span>
            <button
              type="button"
              onClick={() =>
                setActiveIndex((prev) => (prev - 1 + candidates.length) % candidates.length)
              }
              aria-label="Previous spotlight"
              className="rounded border border-[#243040] bg-[#090d14]/85 p-1.5 text-slate-300 transition-colors hover:border-cyan-500/55 hover:text-cyan-300"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveIndex((prev) => (prev + 1) % candidates.length)}
              aria-label="Next spotlight"
              className="rounded border border-[#243040] bg-[#090d14]/85 p-1.5 text-slate-300 transition-colors hover:border-cyan-500/55 hover:text-cyan-300"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function MediaPosterCard({
  item,
  busyFollow,
  onToggleFollow,
  onInspect,
  onSearch,
  onTrailer,
}: {
  item: EnrichedDiscoverItem;
  busyFollow: boolean;
  onToggleFollow: (item: EnrichedDiscoverItem) => void;
  onInspect: (item: DiscoverItem) => void;
  onSearch: (item: DiscoverItem) => void;
  onTrailer: (item: DiscoverItem) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <article className="group flex w-[184px] shrink-0 flex-col overflow-hidden rounded-lg border border-[#1e2530] bg-[#0d1117] transition-colors hover:border-cyan-500/45 sm:w-[196px]">
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#090c11]">
        <button
          type="button"
          onClick={() => onInspect(item)}
          aria-label={`View details for ${item.title}`}
          className="block h-full w-full text-left focus-visible:outline-none"
        >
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
          <div className="flex h-full w-full flex-col justify-between bg-[#0a0f18] p-3.5 pt-10">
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
        </button>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#07090d] via-[#07090d]/60 to-transparent" />

        {item.badge && (
          <span
            className={`pointer-events-none absolute top-2 left-2 z-10 max-w-[104px] truncate rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide tabular-nums backdrop-blur-xs ${getBadgeStyle(
              item.badge.kind
            )}`}
          >
            {item.badge.label}
          </span>
        )}

        <button
          type="button"
          onClick={() => onTrailer(item)}
          title={item.trailerUrl ? 'Play trailer' : 'Look up trailer'}
          className="absolute top-2 right-2 z-10 inline-flex items-center gap-1 rounded border border-cyan-400/50 bg-[#07090d]/85 px-1.5 py-0.5 font-mono text-[10px] font-medium text-cyan-300 backdrop-blur-xs transition-colors hover:border-cyan-300 hover:bg-cyan-500/20"
        >
          <Play className="h-2.5 w-2.5 fill-current" />
          Trailer
        </button>

        <div className="pointer-events-none absolute right-2.5 bottom-2 left-2.5 flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate font-mono text-cyan-300">
            {item.episodeCode || item.releaseDate}
          </span>
          {item.airTime && item.badge?.label !== item.airTime ? (
            <span className="shrink-0 font-mono tabular-nums text-slate-200">{item.airTime}</span>
          ) : item.rating && item.badge?.label !== `★ ${item.rating.toFixed(1)}` ? (
            <span className="shrink-0 font-mono tabular-nums text-amber-300">
              {item.rating.toFixed(1)}
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between p-3">
        <button
          type="button"
          onClick={() => onInspect(item)}
          className="text-left focus-visible:outline-none"
        >
          <h3 className="truncate text-xs font-semibold text-slate-100 group-hover:text-cyan-200" title={item.title}>
            {item.title}
          </h3>
          <div className="mt-0.5 truncate text-[11px] text-slate-400">
            {item.subtitle || item.network || item.releaseDate}
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
            <span className="truncate">{item.network || item.source.toUpperCase()}</span>
            <span className="shrink-0 font-mono tabular-nums">{item.releaseDate.slice(5)}</span>
          </div>
        </button>

        <div className="mt-2.5 flex items-center gap-1.5 border-t border-[#1a202b] pt-2.5">
          <button
            type="button"
            disabled={busyFollow}
            onClick={() => onToggleFollow(item)}
            title={
              item.resolvedInLibrary
                ? 'Remove from Followed Library'
                : 'Add to Followed Library'
            }
            className={`group/card-follow inline-flex flex-1 items-center justify-center gap-1 rounded border px-2 py-1 font-mono text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
              item.resolvedOnVault
                ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-300 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-200'
                : item.resolvedInLibrary
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-200'
                  : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:border-cyan-400 hover:bg-cyan-500/20'
            }`}
          >
            {item.resolvedInLibrary ? (
              <>
                <Check className="h-3 w-3 group-hover/card-follow:hidden" />
                <Trash2 className="hidden h-3 w-3 group-hover/card-follow:inline" />
                <span className="group-hover/card-follow:hidden">Following</span>
                <span className="hidden group-hover/card-follow:inline">Remove</span>
              </>
            ) : (
              <>
                <Plus className="h-3 w-3" />
                <span>Follow</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => onSearch(item)}
            title="Search Indexers"
            aria-label={`Search indexers for ${item.title}`}
            className="inline-flex items-center justify-center rounded border border-[#222a36] bg-[#090c11] px-2 py-1 font-mono text-[11px] text-slate-400 transition-colors hover:border-cyan-500/50 hover:text-cyan-300"
          >
            <Search className="h-3 w-3" />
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
  emptyAction,
  headerSlot,
  busyFollowId,
  onToggleFollow,
  onInspect,
  onSearch,
  onTrailer,
}: {
  title: string;
  subtitle: string;
  metaRight?: React.ReactNode;
  items: EnrichedDiscoverItem[];
  emptyMessage: string;
  emptyAction?: React.ReactNode;
  headerSlot?: React.ReactNode;
  busyFollowId: string | null;
  onToggleFollow: (item: EnrichedDiscoverItem) => void;
  onInspect: (item: DiscoverItem) => void;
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
            <span className="font-mono text-[11px] tabular-nums text-emerald-400">
              {items.length}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

      {headerSlot && (
        <div className="border-b border-[#1a202b] bg-[#0a0e14] px-5 py-2.5">{headerSlot}</div>
      )}

      <div className="p-4">
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-8 text-center">
            <div className="text-xs text-slate-400">{emptyMessage}</div>
            {emptyAction}
          </div>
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
                onToggleFollow={onToggleFollow}
                onInspect={onInspect}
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
  queueItems,
  libraryItems,
  loading,
  selectedDay,
  onSelectDay,
  scopeMode,
  onScopeModeChange,
  hideDaytimeNoise,
  onToggleHideDaytimeNoise,
  onRefresh,
  onFollowItem,
  onUnfollowItem,
  onInspectItem,
  onSearchIndexers,
  onOpenApis,
}: DiscoverHomeViewProps) {
  const [viewMode, setViewMode] = useState<'sliders' | 'calendar'>('sliders');
  const [calendarMediaFilter, setCalendarMediaFilter] = useState<'all' | 'tv' | 'movie'>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [busyFollowId, setBusyFollowId] = useState<string | null>(null);
  const [activeTrailerItem, setActiveTrailerItem] = useState<DiscoverItem | null>(null);

  const todayDate = feed?.todayDate ?? new Date().toISOString().slice(0, 10);

  const enrichItems = useMemo(
    () => createVaultEnricher(libraryItems, queueItems),
    [libraryItems, queueItems]
  );

  const enrichedFeed = useMemo(() => {
    if (!feed) {
      return {
        upcomingShows: [] as EnrichedDiscoverItem[],
        airingToday: [] as EnrichedDiscoverItem[],
        comingSoonMovies: [] as EnrichedDiscoverItem[],
        comingSoonShows: [] as EnrichedDiscoverItem[],
      };
    }
    return {
      upcomingShows: enrichItems(feed.upcomingShows),
      airingToday: enrichItems(feed.airingToday),
      comingSoonMovies: enrichItems(feed.comingSoonMovies),
      comingSoonShows: enrichItems(feed.comingSoonShows),
    };
  }, [feed, enrichItems]);

  const hiddenNoiseCount = useMemo(() => {
    const ids = new Set<string>();
    for (const item of [...enrichedFeed.upcomingShows, ...enrichedFeed.airingToday]) {
      if (item.resolvedIsNoise) ids.add(item.id);
    }
    return ids.size;
  }, [enrichedFeed.upcomingShows, enrichedFeed.airingToday]);

  const applyFilters = (items: EnrichedDiscoverItem[]): EnrichedDiscoverItem[] =>
    items.filter((item) => {
      if (hideDaytimeNoise && item.resolvedIsNoise) return false;
      if (scopeMode === 'followed' && !item.resolvedInLibrary) return false;
      return true;
    });

  const upcomingAfterFilters = useMemo(
    () => applyFilters(enrichedFeed.upcomingShows),
    [enrichedFeed.upcomingShows, hideDaytimeNoise, scopeMode]
  );

  const airingAfterFilters = useMemo(
    () => applyFilters(enrichedFeed.airingToday),
    [enrichedFeed.airingToday, hideDaytimeNoise, scopeMode]
  );

  const moviesAfterFilters = useMemo(
    () => applyFilters(enrichedFeed.comingSoonMovies),
    [enrichedFeed.comingSoonMovies, hideDaytimeNoise, scopeMode]
  );

  const comingSoonShowsAfterFilters = useMemo(
    () => applyFilters(enrichedFeed.comingSoonShows),
    [enrichedFeed.comingSoonShows, hideDaytimeNoise, scopeMode]
  );

  const filteredUpcomingSlider = useMemo(() => {
    if (selectedDay === 'all') return upcomingAfterFilters;
    return upcomingAfterFilters.filter((i) => i.releaseDate === selectedDay);
  }, [upcomingAfterFilters, selectedDay]);

  const spotlightCandidates = useMemo(() => {
    const picks: EnrichedDiscoverItem[] = [];
    const seen = new Set<string>();
    const addPick = (item?: EnrichedDiscoverItem) => {
      if (!item || seen.has(item.id)) return;
      seen.add(item.id);
      picks.push(item);
    };

    const moviePool =
      scopeMode === 'followed' && moviesAfterFilters.length > 0
        ? moviesAfterFilters
        : enrichedFeed.comingSoonMovies;

    const upcomingTheatrical = [...moviePool]
      .filter((m) => m.releaseDate >= todayDate && (m.backdropUrl || m.posterUrl))
      .sort((a, b) => {
        const aHasArt = a.backdropUrl ? 1 : 0;
        const bHasArt = b.backdropUrl ? 1 : 0;
        if (a.releaseDate !== b.releaseDate) return a.releaseDate.localeCompare(b.releaseDate);
        if (aHasArt !== bHasArt) return bHasArt - aHasArt;
        return (b.rating ?? 0) - (a.rating ?? 0);
      });

    const fallbackMovies = [...moviePool]
      .filter((m) => m.backdropUrl || m.posterUrl)
      .sort((a, b) => {
        const aTrailer = a.trailerUrl ? 1 : 0;
        const bTrailer = b.trailerUrl ? 1 : 0;
        if (aTrailer !== bTrailer) return bTrailer - aTrailer;
        return (b.rating ?? 0) - (a.rating ?? 0);
      });

    const nonSoapTvSource =
      scopeMode === 'followed' && (airingAfterFilters.length > 0 || upcomingAfterFilters.length > 0)
        ? [...airingAfterFilters, ...upcomingAfterFilters]
        : [...enrichedFeed.airingToday, ...enrichedFeed.upcomingShows];

    const topNonSoapEpisodes = [...nonSoapTvSource]
      .filter((ep) => !ep.resolvedIsNoise && (ep.backdropUrl || ep.posterUrl))
      .sort((a, b) => {
        const aFollowed = a.resolvedInLibrary ? 1 : 0;
        const bFollowed = b.resolvedInLibrary ? 1 : 0;
        if (aFollowed !== bFollowed) return bFollowed - aFollowed;
        const aToday = a.releaseDate === todayDate ? 1 : 0;
        const bToday = b.releaseDate === todayDate ? 1 : 0;
        if (aToday !== bToday) return bToday - aToday;
        return (b.rating ?? 0) - (a.rating ?? 0);
      });

    if (upcomingTheatrical[0]) {
      addPick(upcomingTheatrical[0]);
      addPick(topNonSoapEpisodes[0]);
      addPick(upcomingTheatrical[1] ?? fallbackMovies[0]);
      addPick(topNonSoapEpisodes[1]);
    } else {
      addPick(topNonSoapEpisodes[0]);
      addPick(fallbackMovies[0]);
      addPick(topNonSoapEpisodes[1]);
      addPick(fallbackMovies[1]);
    }

    return picks.slice(0, 4);
  }, [
    enrichedFeed.comingSoonMovies,
    enrichedFeed.airingToday,
    enrichedFeed.upcomingShows,
    moviesAfterFilters,
    airingAfterFilters,
    upcomingAfterFilters,
    scopeMode,
    todayDate,
  ]);

  const calendarGrouped = useMemo(() => {
    const combined: EnrichedDiscoverItem[] = [...upcomingAfterFilters, ...moviesAfterFilters];

    const filtered = combined.filter((item) => {
      if (selectedDay !== 'all' && item.releaseDate !== selectedDay) return false;
      if (calendarMediaFilter === 'tv') return item.mediaType === 'tv';
      if (calendarMediaFilter === 'movie') return item.mediaType === 'movie';
      return true;
    });

    const groups = new Map<string, EnrichedDiscoverItem[]>();
    for (const item of filtered) {
      const key = item.releaseDate || todayDate;
      const existing = groups.get(key) ?? [];
      existing.push(item);
      groups.set(key, existing);
    }

    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [upcomingAfterFilters, moviesAfterFilters, selectedDay, calendarMediaFilter, todayDate]);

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

  const handleToggleFollow = async (item: EnrichedDiscoverItem) => {
    setBusyFollowId(item.id);
    try {
      if (item.resolvedLibraryItem) {
        await onUnfollowItem(item.resolvedLibraryItem);
      } else {
        await onFollowItem(item);
      }
    } finally {
      setBusyFollowId(null);
    }
  };

  const tmdbConfigured = feed?.sources.some((s) => s.id === 'tmdb' && s.status === 'live');

  const filterControlBar = (
    <div className="flex flex-wrap items-center gap-2 shrink-0">
      <div
        role="group"
        aria-label="Library scope filter"
        className="inline-flex items-center rounded-md border border-[#1e2530] bg-[#07090d] p-0.5"
      >
        <button
          type="button"
          onClick={() => onScopeModeChange('followed')}
          className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
            scopeMode === 'followed'
              ? 'border border-cyan-500/70 bg-cyan-500/15 text-cyan-200'
              : 'border border-transparent text-slate-400 hover:text-slate-100'
          }`}
        >
          Followed Only
        </button>
        <button
          type="button"
          onClick={() => onScopeModeChange('all')}
          className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
            scopeMode === 'all'
              ? 'border border-cyan-500/70 bg-cyan-500/15 text-cyan-200'
              : 'border border-transparent text-slate-400 hover:text-slate-100'
          }`}
        >
          All Airing
        </button>
      </div>

      <button
        type="button"
        aria-pressed={hideDaytimeNoise}
        onClick={onToggleHideDaytimeNoise}
        title="Filter out daytime soaps, talk shows, news, game shows, and live sports / bowl games"
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
          hideDaytimeNoise
            ? 'border-cyan-500/60 bg-cyan-500/12 text-cyan-300 hover:border-cyan-400'
            : 'border-[#222a36] bg-[#090c11] text-slate-400 hover:border-[#2e3a4c] hover:text-slate-200'
        }`}
      >
        <EyeOff className="h-3 w-3 shrink-0" />
        <span>Hide Soaps &amp; Daytime</span>
        {hiddenNoiseCount > 0 && (
          <span
            className={`tabular-nums ${
              hideDaytimeNoise ? 'text-emerald-400' : 'text-slate-500'
            }`}
          >
            {hideDaytimeNoise ? `-${hiddenNoiseCount}` : `${hiddenNoiseCount}`}
          </span>
        )}
      </button>
    </div>
  );

  const activeDateChip =
    selectedDay !== 'all' ? (
      <div className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-500/10 px-2 py-1 font-mono text-[11px] text-cyan-200">
        <span className="tabular-nums">
          {formatDayLabel(selectedDay, todayDate).short === 'Today' ||
          formatDayLabel(selectedDay, todayDate).short === 'Tomorrow'
            ? formatDayLabel(selectedDay, todayDate).short
            : selectedDay.slice(5)}
        </span>
        <button
          type="button"
          onClick={() => onSelectDay('all')}
          title="Clear date filter"
          className="ml-0.5 inline-flex items-center gap-0.5 rounded px-1 text-[10px] text-cyan-300 hover:bg-cyan-500/20 hover:text-cyan-100"
        >
          <RotateCcw className="h-2.5 w-2.5" />
          Reset
        </button>
        {selectedDay !== todayDate && (
          <button
            type="button"
            onClick={() => onSelectDay(todayDate)}
            className="rounded border-l border-cyan-500/30 pl-1.5 text-[10px] text-emerald-300 hover:text-emerald-200"
          >
            Today
          </button>
        )}
      </div>
    ) : null;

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
              Live airing schedules, upcoming episodes, coming soon movies, and trailer previews
              connected to your indexers and Vault.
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
                  className={`font-mono text-[11px] tabular-nums ${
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
          <div className="h-[296px] animate-pulse rounded-lg border border-[#1e2530] bg-[#0d1117]" />
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-5">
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
          {/* Widescreen Spotlight Hero Banner */}
          <SpotlightHeroBanner
            candidates={spotlightCandidates}
            todayDate={todayDate}
            busyFollowId={busyFollowId}
            onToggleFollow={(item) => void handleToggleFollow(item)}
            onInspect={onInspectItem}
            onSearch={onSearchIndexers}
            onTrailer={setActiveTrailerItem}
          />

          {/* 1. Upcoming Shows Calendar Slider (cleaned header: filters + active date chip + < > arrows) */}
          <HorizontalSliderSection
            title="Upcoming Shows Calendar"
            subtitle={
              selectedDay !== 'all'
                ? `Filtered to ${formatDayLabel(selectedDay, todayDate).short} (${selectedDay}) — use the top-bar calendar to switch dates or reset.`
                : '7-day broadcast and streaming episode schedule — use the top-bar calendar to jump to any date.'
            }
            items={filteredUpcomingSlider}
            emptyMessage={
              scopeMode === 'followed'
                ? 'None of your followed series have episodes matching this date.'
                : 'No scheduled shows match the active filters for this date.'
            }
            emptyAction={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {selectedDay !== 'all' && (
                  <button
                    type="button"
                    onClick={() => onSelectDay('all')}
                    className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-500/10 px-3 py-1 font-mono text-xs text-cyan-300 hover:bg-cyan-500/20"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset / All Dates
                  </button>
                )}
                {scopeMode === 'followed' && (
                  <button
                    type="button"
                    onClick={() => onScopeModeChange('all')}
                    className="rounded border border-cyan-500/50 bg-cyan-500/10 px-3 py-1 font-mono text-xs text-cyan-300 hover:bg-cyan-500/20"
                  >
                    Switch to All Airing
                  </button>
                )}
              </div>
            }
            busyFollowId={busyFollowId}
            onToggleFollow={(item) => void handleToggleFollow(item)}
            onInspect={onInspectItem}
            onSearch={onSearchIndexers}
            onTrailer={setActiveTrailerItem}
            metaRight={
              <div className="flex flex-wrap items-center gap-2">
                {filterControlBar}
                {activeDateChip}
              </div>
            }
          />

          {/* 2. Airing Today & Tonight Slider */}
          <HorizontalSliderSection
            title="Airing Today & Tonight"
            subtitle="Primetime broadcast networks and streaming episodes dropping today."
            items={airingAfterFilters}
            emptyMessage={
              scopeMode === 'followed'
                ? 'None of your followed series are airing today.'
                : 'No episodes airing today match the active filters.'
            }
            emptyAction={
              scopeMode === 'followed' ? (
                <button
                  type="button"
                  onClick={() => onScopeModeChange('all')}
                  className="rounded border border-cyan-500/50 bg-cyan-500/10 px-3 py-1 font-mono text-xs text-cyan-300 hover:bg-cyan-500/20"
                >
                  Show All Airing
                </button>
              ) : null
            }
            busyFollowId={busyFollowId}
            onToggleFollow={(item) => void handleToggleFollow(item)}
            onInspect={onInspectItem}
            onSearch={onSearchIndexers}
            onTrailer={setActiveTrailerItem}
          />

          {/* 3. Coming Soon Movies & MovieGasm Trailers Slider */}
          <HorizontalSliderSection
            title="Coming Soon Movies & Trailers"
            subtitle="Upcoming theatrical releases and playable MovieGasm / TMDB trailers — click Trailer to watch in-app."
            metaRight={
              <span className="hidden items-center gap-1 font-mono text-[11px] tabular-nums text-emerald-400 sm:inline-flex">
                <Clapperboard className="h-3.5 w-3.5 text-cyan-400" />
                {feed?.trailers.length ?? 0} playable trailers
              </span>
            }
            items={moviesAfterFilters}
            emptyMessage={
              scopeMode === 'followed'
                ? 'No upcoming movies are currently in your Followed Library.'
                : 'Connect TMDB, Watchmode, or a custom MovieGasm feed in APIs to populate upcoming movies.'
            }
            emptyAction={
              scopeMode === 'followed' ? (
                <button
                  type="button"
                  onClick={() => onScopeModeChange('all')}
                  className="rounded border border-cyan-500/50 bg-cyan-500/10 px-3 py-1 font-mono text-xs text-cyan-300 hover:bg-cyan-500/20"
                >
                  Show All Movies
                </button>
              ) : null
            }
            busyFollowId={busyFollowId}
            onToggleFollow={(item) => void handleToggleFollow(item)}
            onInspect={onInspectItem}
            onSearch={onSearchIndexers}
            onTrailer={setActiveTrailerItem}
          />

          {/* 4. Coming Soon Series Slider */}
          <HorizontalSliderSection
            title="Coming Soon & Returning Series"
            subtitle="Upcoming season premieres and anticipated TV shows across TVmaze, TMDB, Watchmode, and Trakt."
            items={comingSoonShowsAfterFilters}
            emptyMessage={
              scopeMode === 'followed'
                ? 'No returning series in your Followed Library match this slate.'
                : 'No upcoming series returned yet.'
            }
            busyFollowId={busyFollowId}
            onToggleFollow={(item) => void handleToggleFollow(item)}
            onInspect={onInspectItem}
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
              <span className="font-mono text-[11px] tabular-nums text-emerald-400">
                {calendarGrouped.reduce((acc, [, list]) => acc + list.length, 0)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-md border border-[#1e2530] bg-[#0a0e14] p-0.5">
                {(
                  [
                    { id: 'all', label: 'All Releases' },
                    { id: 'tv', label: 'TV Shows' },
                    { id: 'movie', label: 'Movies' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCalendarMediaFilter(tab.id)}
                    className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors whitespace-nowrap ${
                      calendarMediaFilter === tab.id
                        ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                        : 'border border-transparent text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {filterControlBar}
              {activeDateChip}
            </div>
          </div>

          <div className="divide-y divide-[#1a202b]">
            {calendarGrouped.length === 0 ? (
              <div className="flex flex-col items-center gap-2.5 px-6 py-12 text-center">
                <div className="text-xs text-slate-400">No calendar entries match this filter.</div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {selectedDay !== 'all' && (
                    <button
                      type="button"
                      onClick={() => onSelectDay('all')}
                      className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-500/10 px-3 py-1 font-mono text-xs text-cyan-300 hover:bg-cyan-500/20"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset / All Dates
                    </button>
                  )}
                  {scopeMode === 'followed' && (
                    <button
                      type="button"
                      onClick={() => onScopeModeChange('all')}
                      className="rounded border border-cyan-500/50 bg-cyan-500/10 px-3 py-1 font-mono text-xs text-cyan-300 hover:bg-cyan-500/20"
                    >
                      Switch to All Airing
                    </button>
                  )}
                </div>
              </div>
            ) : (
              calendarGrouped.map(([date, dayItems]) => {
                const lbl = formatDayLabel(date, todayDate);
                return (
                  <div key={date} className="grid gap-4 p-5 md:grid-cols-[164px_1fr]">
                    <div>
                      <div className="font-mono text-sm font-semibold text-cyan-300">
                        {lbl.short === 'Today' || lbl.short === 'Tomorrow' ? lbl.short : date}
                      </div>
                      <div className="mt-0.5 font-mono text-xs tabular-nums text-slate-400">
                        {date} ·{' '}
                        <span className="text-emerald-400">
                          {dayItems.length} item{dayItems.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                      {dayItems.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-3 rounded-md border border-[#1e2530] bg-[#090c11] p-3 transition-colors hover:border-[#2d384a]"
                        >
                          <button
                            type="button"
                            onClick={() => onInspectItem(item)}
                            className="min-w-0 flex-1 text-left focus-visible:outline-none"
                          >
                            <div className="flex items-center gap-1.5">
                              {item.mediaType === 'tv' ? (
                                <Tv className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                              ) : (
                                <Film className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                              )}
                              <span className="truncate text-xs font-semibold text-slate-100 hover:text-cyan-200">
                                {item.title}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-400">
                              {item.subtitle || item.network || item.source.toUpperCase()}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500">
                              {item.badge && (
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold tracking-wide tabular-nums ${getBadgeStyle(
                                    item.badge.kind
                                  )}`}
                                >
                                  {item.badge.label}
                                </span>
                              )}
                              {item.airTime && item.badge?.label !== item.airTime && (
                                <span className="tabular-nums text-slate-400">{item.airTime}</span>
                              )}
                              {item.network && (
                                <>
                                  {item.airTime && item.badge?.label !== item.airTime && (
                                    <span aria-hidden="true">·</span>
                                  )}
                                  <span className="truncate">{item.network}</span>
                                </>
                              )}
                            </div>
                          </button>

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
                              disabled={busyFollowId === item.id}
                              onClick={() => void handleToggleFollow(item)}
                              title={
                                item.resolvedInLibrary
                                  ? 'Remove from Followed Library'
                                  : 'Follow title'
                              }
                              className={`group/cal-follow rounded border p-1.5 transition-colors disabled:opacity-50 ${
                                item.resolvedOnVault
                                  ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-300 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-200'
                                  : item.resolvedInLibrary
                                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-200'
                                    : 'border-[#222a36] bg-[#0d1117] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300'
                              }`}
                            >
                              {item.resolvedInLibrary ? (
                                <>
                                  <Check className="h-3 w-3 group-hover/cal-follow:hidden" />
                                  <Trash2 className="hidden h-3 w-3 group-hover/cal-follow:inline" />
                                </>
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
