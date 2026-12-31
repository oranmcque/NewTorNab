import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import type { DiscoverItem, LibraryItem, QueueItem, QueueStatus } from '../types.ts';

export type VaultBadgeKind = 'queue' | 'grabbed' | 'vault' | 'followed' | 'meta';

export interface ResolvedVaultBadge {
  kind: VaultBadgeKind;
  label: string;
}

export interface EnrichedDiscoverItem extends DiscoverItem {
  resolvedInLibrary: boolean;
  resolvedLibraryItem: LibraryItem | null;
  resolvedOnVault: boolean;
  resolvedQueueStatus: QueueStatus | null;
  resolvedIsNoise: boolean;
  badge: ResolvedVaultBadge | null;
}

const ACTIVE_QUEUE_STATUSES = new Set<QueueStatus>([
  'queued',
  'downloading',
  'moving',
  'copying',
  'seeding',
  'retrying',
]);

const CLIENT_NOISE_SHOW_TYPES = new Set([
  'talk show',
  'news',
  'game show',
  'sports',
  'panel show',
  'variety',
]);

const CLIENT_NOISE_GENRES = new Set([
  'sports',
  'news',
  'talk',
  'talk show',
  'game-show',
  'game show',
  'soap',
  'daytime',
]);

const CLIENT_NOISE_PATTERN =
  /\b(general hospital|days of our lives|young and the restless|bold and the beautiful|beyond the gates|coronation street|eastenders|emmerdale|hollyoaks|home and away|neighbours|shortland street|the view|the talk|kelly clarkson|drew barrymore|jennifer hudson|tamron hall|live with kelly|kelly and mark|today show|good morning america|cbs mornings|gma3|access hollywood|entertainment tonight|inside edition|people'?s court|judge judy|judge mathis|divorce court|hot bench|price is right|let'?s make a deal|wheel of fortune|jeopardy|family feud|deal or no deal|25 words or less|press your luck|nightly news|world news tonight|evening news|newshour|meet the press|face the nation|sportscenter|first take|undisputed|pat mcafee|pardon the interruption|around the horn|good morning football|nfl live|nba today|nhl tonight|mlb tonight|tonight show|late show with|jimmy kimmel|late night with|daily show|watch what happens live|gutfeld|bowl game|\bbowl\b|college football|college basketball|ncaa|nfl|nba|nhl|mlb|mls|ufc|wwe|aew|nascar|formula 1|premier league|champions league|la liga|bundesliga|serie a|pga tour|lpga|sunday night football|monday night football|thursday night football|football night|hockey night|friday night smackdown|monday night raw|aew dynamite|aew collision|wrestling|boxing|vs\.)\b/i;

export function normalizeTitleKey(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isItemDaytimeNoise(item: DiscoverItem): boolean {
  if (item.mediaType !== 'tv') return false;
  if (typeof item.isDaytimeNoise === 'boolean') return item.isDaytimeNoise;

  const typeNorm = (item.showType ?? '').trim().toLowerCase();
  if (typeNorm && CLIENT_NOISE_SHOW_TYPES.has(typeNorm)) return true;

  if (Array.isArray(item.genres)) {
    for (const g of item.genres) {
      if (CLIENT_NOISE_GENRES.has(g.trim().toLowerCase())) return true;
    }
  }

  if (CLIENT_NOISE_PATTERN.test(`${item.title} ${item.subtitle ?? ''}`)) {
    return true;
  }

  if (item.airTime && /^\d{2}:\d{2}/.test(item.airTime)) {
    const hour = Number(item.airTime.slice(0, 2));
    if (
      Number.isFinite(hour) &&
      hour >= 6 &&
      hour < 18 &&
      typeNorm !== 'scripted' &&
      typeNorm !== 'animation'
    ) {
      return true;
    }
  }

  return false;
}

export function formatDayLabel(isoDate: string, todayIso: string): { short: string; dayNum: string } {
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

export function resolveItemBadge(item: {
  resolvedQueueStatus: QueueStatus | null;
  resolvedOnVault: boolean;
  resolvedInLibrary: boolean;
  airTime?: string;
  rating?: number | null;
}): ResolvedVaultBadge | null {
  if (item.resolvedQueueStatus) {
    const isQueuedOnly =
      item.resolvedQueueStatus === 'queued' || item.resolvedQueueStatus === 'retrying';
    return {
      kind: isQueuedOnly ? 'queue' : 'grabbed',
      label: isQueuedOnly ? 'IN QUEUE' : 'GRABBED',
    };
  }

  if (item.resolvedOnVault) {
    return {
      kind: 'vault',
      label: 'ON VAULT',
    };
  }

  if (item.resolvedInLibrary) {
    return {
      kind: 'followed',
      label: 'FOLLOWED',
    };
  }

  if (item.airTime) {
    return {
      kind: 'meta',
      label: item.airTime,
    };
  }

  if (typeof item.rating === 'number' && item.rating > 0) {
    return {
      kind: 'meta',
      label: `★ ${item.rating.toFixed(1)}`,
    };
  }

  return null;
}

export function createVaultEnricher(
  libraryItems: LibraryItem[],
  queueItems: QueueItem[]
): (items: DiscoverItem[]) => EnrichedDiscoverItem[] {
  const libraryByTitle = new Map<string, LibraryItem>();
  for (const lib of libraryItems) {
    libraryByTitle.set(normalizeTitleKey(lib.title), lib);
  }

  const normalizedQueue = queueItems.map((q) => ({
    raw: q,
    normTitle: normalizeTitleKey(q.title),
  }));

  return (items: DiscoverItem[]): EnrichedDiscoverItem[] =>
    items.map((item) => {
      const normTitle = normalizeTitleKey(item.title);
      const libMatch = libraryByTitle.get(normTitle);

      let liveQueueStatus: QueueStatus | null = item.queueStatus ?? null;
      let completedOnVault = false;

      if (normTitle.length >= 2) {
        const escaped = normTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const titleRe = new RegExp(`(^|\\s)${escaped}(\\s|$)`, 'i');
        for (const q of normalizedQueue) {
          if (!titleRe.test(q.normTitle)) continue;
          if (ACTIVE_QUEUE_STATUSES.has(q.raw.status)) {
            liveQueueStatus = q.raw.status;
            break;
          }
          if (q.raw.status === 'completed' && q.raw.vault_path) {
            completedOnVault = true;
          }
        }
      }

      const resolvedInLibrary = Boolean(libMatch);
      const resolvedOnVault = Boolean(
        item.onVault ||
          completedOnVault ||
          (libMatch &&
            (libMatch.status === 'available' ||
              Boolean(libMatch.vault_path) ||
              (libMatch.media_type === 'movie' && libMatch.episodes_have > 0)))
      );
      const resolvedIsNoise = isItemDaytimeNoise(item);
      const badge = resolveItemBadge({
        resolvedQueueStatus: liveQueueStatus,
        resolvedOnVault,
        resolvedInLibrary,
        airTime: item.airTime,
        rating: item.rating,
      });

      return {
        ...item,
        resolvedInLibrary,
        resolvedLibraryItem: libMatch ?? null,
        resolvedOnVault,
        resolvedQueueStatus: liveQueueStatus,
        resolvedIsNoise,
        badge,
      };
    });
}

const MONTH_SHORT_NAMES = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];

const MONTH_FULL_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function parseIsoYearMonth(isoDate: string): { year: number; month: number } {
  const parts = isoDate.split('-').map(Number);
  const year =
    Number.isFinite(parts[0]) && parts[0] > 1900 ? parts[0] : new Date().getUTCFullYear();
  const month =
    Number.isFinite(parts[1]) && parts[1] >= 1 && parts[1] <= 12
      ? parts[1] - 1
      : new Date().getUTCMonth();
  return { year, month };
}

function buildIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

interface DayBucketInfo {
  items: EnrichedDiscoverItem[];
  hasQueued: boolean;
  hasVaultOrAiring: boolean;
}

export function HudMicroCalendar({
  items,
  todayDate,
  selectedDay,
  onSelectDay,
  onResetDay,
}: {
  items: EnrichedDiscoverItem[];
  todayDate: string;
  selectedDay: string;
  onSelectDay: (isoDate: string) => void;
  onResetDay: () => void;
}) {
  const initialYM = useMemo(
    () => parseIsoYearMonth(selectedDay !== 'all' ? selectedDay : todayDate),
    [selectedDay, todayDate]
  );

  const [viewYear, setViewYear] = useState(initialYM.year);
  const [viewMonth, setViewMonth] = useState(initialYM.month);
  const [isOpen, setIsOpen] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (selectedDay !== 'all') {
      const ym = parseIsoYearMonth(selectedDay);
      setViewYear(ym.year);
      setViewMonth(ym.month);
    }
  }, [selectedDay]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsPinned(false);
        setHoveredDate(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setIsPinned(false);
        setHoveredDate(null);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleMouseEnter = () => {
    clearCloseTimer();
    setIsOpen(true);
  };

  const handleMouseLeave = () => {
    if (isPinned) return;
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setIsOpen(false);
      setHoveredDate(null);
    }, 150);
  };

  const handleToggleTap = () => {
    clearCloseTimer();
    if (isOpen && isPinned) {
      setIsOpen(false);
      setIsPinned(false);
      setHoveredDate(null);
    } else {
      setIsOpen(true);
      setIsPinned(true);
    }
  };

  const shiftMonth = (delta: -1 | 1) => {
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
    setHoveredDate(null);
  };

  const bucketsByDate = useMemo(() => {
    const map = new Map<string, DayBucketInfo>();
    for (const item of items) {
      const dateKey = item.releaseDate;
      if (!dateKey) continue;
      let bucket = map.get(dateKey);
      if (!bucket) {
        bucket = { items: [], hasQueued: false, hasVaultOrAiring: false };
        map.set(dateKey, bucket);
      }
      bucket.items.push(item);
      if (item.resolvedQueueStatus) {
        bucket.hasQueued = true;
      }
      bucket.hasVaultOrAiring = true;
    }

    for (const bucket of map.values()) {
      bucket.items.sort((a, b) => {
        const aTime = a.airTime || '99:99';
        const bTime = b.airTime || '99:99';
        if (aTime !== bTime) return aTime.localeCompare(bTime);
        return a.title.localeCompare(b.title);
      });
    }
    return map;
  }, [items]);

  const monthCells = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const cells: Array<{ day: number | null; iso: string | null }> = [];

    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ day: null, iso: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d, iso: buildIsoDate(viewYear, viewMonth, d) });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ day: null, iso: null });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const monthTotalCount = useMemo(() => {
    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-`;
    let total = 0;
    for (const [dateKey, bucket] of bucketsByDate.entries()) {
      if (dateKey.startsWith(prefix)) total += bucket.items.length;
    }
    return total;
  }, [bucketsByDate, viewYear, viewMonth]);

  const agendaDate = hoveredDate ?? (selectedDay !== 'all' ? selectedDay : todayDate);
  const agendaBucket = bucketsByDate.get(agendaDate);
  const agendaItems = agendaBucket?.items ?? [];
  const agendaLabel = formatDayLabel(agendaDate, todayDate);

  const handleJumpToday = () => {
    const ym = parseIsoYearMonth(todayDate);
    setViewYear(ym.year);
    setViewMonth(ym.month);
    setHoveredDate(null);
    onSelectDay(todayDate);
    setIsOpen(false);
    setIsPinned(false);
  };

  return (
    <div
      ref={containerRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="relative inline-flex shrink-0 items-center"
    >
      {/* Tiny Resting HUD Micro-Calendar (~42x40px footprint, 7-col dot heatmap, NO unreadable numbers) */}
      <button
        type="button"
        onClick={handleToggleTap}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={`Release calendar heatmap for ${MONTH_FULL_NAMES[viewMonth]} ${viewYear}`}
        title="Hover or tap for quick-glance release calendar"
        className={`group flex flex-col items-center justify-center rounded-md border px-1.5 py-[3px] transition-colors ${
          selectedDay !== 'all' || isOpen
            ? 'border-cyan-500/75 bg-[#0a141f]'
            : 'border-[#222c3a] bg-[#080c12] hover:border-cyan-500/55 hover:bg-[#0b111a]'
        }`}
      >
        <span className="mb-[2px] font-mono text-[8px] font-semibold leading-none tracking-[0.14em] text-slate-400 group-hover:text-cyan-300">
          {MONTH_SHORT_NAMES[viewMonth]}
        </span>
        <span className="grid grid-cols-7 gap-[2px]" aria-hidden="true">
          {monthCells.map((cell, idx) => {
            if (!cell.iso) {
              return <span key={`pad-${idx}`} className="h-[3px] w-[3px] opacity-0" />;
            }
            const bucket = bucketsByDate.get(cell.iso);
            const isToday = cell.iso === todayDate;
            const isSelected = selectedDay === cell.iso;

            let dotColor = 'bg-slate-700/75';
            if (bucket?.hasQueued || isSelected) {
              dotColor = isSelected ? 'bg-cyan-300' : 'bg-cyan-400';
            } else if (bucket?.hasVaultOrAiring) {
              dotColor = 'bg-emerald-400';
            }

            return (
              <span
                key={cell.iso}
                className={`h-[3px] w-[3px] rounded-full ${dotColor} ${
                  isToday ? 'ring-1 ring-slate-200/85' : ''
                }`}
              />
            );
          })}
        </span>
      </button>

      {/* Hover / Tap Quick-Glance Floating Pop-Out (right-aligned, downward, high z-index) */}
      {isOpen && (
        <div
          role="dialog"
          aria-label={`${MONTH_FULL_NAMES[viewMonth]} ${viewYear} release calendar`}
          className="absolute top-full right-0 z-50 mt-2 w-[268px] max-w-[calc(100vw-24px)] overflow-hidden rounded-lg border border-[#243042] bg-[#0b1018] shadow-2xl shadow-black/80"
        >
          {/* Month Navigation + Total Count Pill */}
          <div className="flex items-center justify-between gap-2 border-b border-[#1a2230] bg-[#090d14] px-3 py-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Previous month"
                className="rounded border border-transparent p-1 text-slate-400 transition-colors hover:border-[#253142] hover:bg-[#111824] hover:text-cyan-300"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[106px] text-center font-mono text-[11px] font-semibold text-slate-100">
                {MONTH_FULL_NAMES[viewMonth]} {viewYear}
              </span>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label="Next month"
                className="rounded border border-transparent p-1 text-slate-400 transition-colors hover:border-[#253142] hover:bg-[#111824] hover:text-cyan-300"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-emerald-300">
              {monthTotalCount}
            </span>
          </div>

          {/* Crisp Month Grid */}
          <div className="p-2.5">
            <div className="mb-1 grid grid-cols-7 text-center font-mono text-[9px] font-medium text-slate-500">
              {WEEKDAY_INITIALS.map((wd, i) => (
                <span key={i}>{wd}</span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-0.5">
              {monthCells.map((cell, idx) => {
                if (!cell.iso || cell.day === null) {
                  return <div key={`empty-${idx}`} className="h-7" />;
                }
                const bucket = bucketsByDate.get(cell.iso);
                const isToday = cell.iso === todayDate;
                const isSelected = selectedDay === cell.iso;
                const isPreviewed = hoveredDate === cell.iso;

                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onMouseEnter={() => setHoveredDate(cell.iso)}
                    onClick={() => {
                      onSelectDay(cell.iso!);
                      setIsOpen(false);
                      setIsPinned(false);
                    }}
                    className={`relative flex h-7 flex-col items-center justify-center rounded border font-mono text-[11px] tabular-nums transition-colors ${
                      isSelected
                        ? 'border-cyan-400/80 bg-cyan-500/20 font-semibold text-cyan-100'
                        : isPreviewed
                          ? 'border-[#2c3a4f] bg-[#131b27] text-slate-100'
                          : bucket
                            ? 'border-transparent text-slate-100 hover:border-[#253244] hover:bg-[#111823]'
                            : 'border-transparent text-slate-500 hover:bg-[#10151f] hover:text-slate-300'
                    } ${isToday && !isSelected ? 'ring-1 ring-inset ring-slate-300/60' : ''}`}
                  >
                    <span className="leading-none">{cell.day}</span>
                    <span
                      className={`mt-0.5 h-[3.5px] w-[3.5px] rounded-full ${
                        bucket?.hasQueued
                          ? 'bg-cyan-400'
                          : bucket?.hasVaultOrAiring
                            ? 'bg-emerald-400'
                            : 'bg-transparent'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compact Day Agenda List */}
          <div className="border-t border-[#1a2230] bg-[#080c12]">
            <div className="flex items-center justify-between gap-2 border-b border-[#151c27] px-3 py-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-mono text-[10px] font-semibold text-cyan-300">
                  {agendaLabel.short === 'Today' || agendaLabel.short === 'Tomorrow'
                    ? `${agendaLabel.short} · ${agendaDate.slice(5)}`
                    : agendaDate}
                </span>
                <span className="rounded-full border border-[#222c3a] bg-[#0e141e] px-1.5 py-0.5 font-mono text-[9px] tabular-nums text-emerald-400">
                  {agendaItems.length}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1 font-mono text-[10px]">
                {selectedDay !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      onResetDay();
                      setHoveredDate(null);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-cyan-500/45 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    Reset
                  </button>
                )}
                {selectedDay !== todayDate && (
                  <button
                    type="button"
                    onClick={handleJumpToday}
                    className="rounded border border-[#232d3c] bg-[#0d121b] px-1.5 py-0.5 text-slate-300 transition-colors hover:border-cyan-500/50 hover:text-cyan-300"
                  >
                    Today
                  </button>
                )}
              </div>
            </div>

            {agendaItems.length === 0 ? (
              <div className="px-3 py-3 text-center font-mono text-[10px] text-slate-500">
                No releases scheduled for this date.
              </div>
            ) : (
              <ul
                className="max-h-[156px] divide-y divide-[#141b25] overflow-y-auto px-2 py-1"
                style={{ scrollbarWidth: 'thin' }}
              >
                {agendaItems.map((item) => {
                  const dotClass = item.resolvedQueueStatus
                    ? 'bg-cyan-400'
                    : item.resolvedOnVault || item.mediaType === 'tv'
                      ? 'bg-emerald-400'
                      : 'bg-slate-400';

                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectDay(item.releaseDate);
                          setIsOpen(false);
                          setIsPinned(false);
                        }}
                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left font-mono text-[10px] transition-colors hover:bg-[#111824]"
                      >
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
                        {item.airTime && (
                          <>
                            <span className="shrink-0 tabular-nums text-slate-400">
                              {item.airTime}
                            </span>
                            <span className="text-slate-600" aria-hidden="true">
                              ·
                            </span>
                          </>
                        )}
                        <span className="min-w-0 flex-1 truncate font-sans text-[11px] font-medium text-slate-100">
                          {item.title}
                        </span>
                        {item.episodeCode ? (
                          <>
                            <span className="text-slate-600" aria-hidden="true">
                              ·
                            </span>
                            <span className="shrink-0 tabular-nums text-cyan-300">
                              {item.episodeCode}
                            </span>
                          </>
                        ) : item.mediaType === 'movie' ? (
                          <>
                            <span className="text-slate-600" aria-hidden="true">
                              ·
                            </span>
                            <span className="shrink-0 text-emerald-300">FILM</span>
                          </>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
