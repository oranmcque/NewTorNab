import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Ban,
  Compass,
  Film,
  HardDrive,
  Home,
  Layers,
  Menu,
  Plus,
  Search,
  Settings,
  Webhook,
  X,
} from 'lucide-react';
import { AddLibraryModal } from './components/AddLibraryModal.tsx';
import { AddReleaseModal } from './components/AddReleaseModal.tsx';
import { ApisView } from './components/ApisView.tsx';
import { BlocklistView } from './components/BlocklistView.tsx';
import { ConfigView } from './components/ConfigView.tsx';
import { DiscoverHomeView } from './components/DiscoverHomeView.tsx';
import { ExploreCatalogView } from './components/ExploreCatalogView.tsx';
import { createVaultEnricher, HudMicroCalendar } from './components/HudMicroCalendar.tsx';
import {
  IndexerSearchView,
  type IndexerSearchState,
} from './components/IndexerSearchView.tsx';
import { LibraryView } from './components/LibraryView.tsx';
import {
  catalogItemToPeekTarget,
  discoverItemToPeekTarget,
  libraryItemToPeekTarget,
  MediaDetailDrawer,
  type MediaPeekTarget,
} from './components/MediaDetailDrawer.tsx';
import { MoverSeedingView } from './components/MoverSeedingView.tsx';
import { QueueView } from './components/QueueView.tsx';
import { TrailerModal } from './components/TrailerModal.tsx';
import type {
  BlocklistItem,
  CatalogItem,
  DiscoverFeedResponse,
  DiscoverItem,
  DownloadProtocol,
  EngineConfig,
  ExternalApisConfig,
  IndexerRelease,
  IndexerSearchResponse,
  LibraryItem,
  LibraryMediaType,
  MediaType,
  OverviewResponse,
  ProtocolPreference,
  QueueItem,
  QueueStatus,
} from './types.ts';

type NavSection =
  | 'home'
  | 'explore'
  | 'library'
  | 'queue'
  | 'search'
  | 'mover'
  | 'blocklist'
  | 'apis'
  | 'config';

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'home', label: 'Home & Calendar', icon: Home },
  { id: 'explore', label: 'Explore', icon: Compass },
  { id: 'library', label: 'Library', icon: Film },
  { id: 'queue', label: 'Queue', icon: Layers },
  { id: 'search', label: 'Indexers', icon: Search },
  { id: 'mover', label: 'Mover', icon: ArrowRightLeft },
  { id: 'blocklist', label: 'Blocklist', icon: Ban },
  { id: 'apis', label: 'APIs', icon: Webhook },
  { id: 'config', label: 'Config', icon: Settings },
];

export default function App() {
  const [section, setSection] = useState<NavSection>('home');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addLibraryOpen, setAddLibraryOpen] = useState(false);
  const [peekTarget, setPeekTarget] = useState<MediaPeekTarget | null>(null);
  const [globalTrailerItem, setGlobalTrailerItem] = useState<DiscoverItem | null>(null);

  const [discoverFeed, setDiscoverFeed] = useState<DiscoverFeedResponse | null>(null);
  const [loadingDiscover, setLoadingDiscover] = useState(true);
  const [selectedCalendarDay, setSelectedCalendarDay] = useState<string>('all');
  const [calendarScopeMode, setCalendarScopeMode] = useState<'followed' | 'all'>('all');
  const [hideDaytimeNoise, setHideDaytimeNoise] = useState<boolean>(true);

  const [indexerSearch, setIndexerSearch] = useState<IndexerSearchState>({
    query: '',
    searchType: 'search',
    protocol: 'all',
    season: '',
    ep: '',
    loading: false,
    response: null,
    error: null,
    notice: null,
    grabbedGuids: {},
    validations: {},
  });

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [blocklist, setBlocklist] = useState<BlocklistItem[]>([]);
  const [config, setConfig] = useState<EngineConfig | null>(null);
  const [exampleConfig, setExampleConfig] = useState<EngineConfig | null>(null);
  const [webhookEnvConfigured, setWebhookEnvConfigured] = useState(false);

  const [libraryMediaFilter, setLibraryMediaFilter] = useState<'all' | LibraryMediaType>('all');
  const [libraryMonitoredFilter, setLibraryMonitoredFilter] = useState<'all' | 'true' | 'false'>('all');
  const [librarySearch, setLibrarySearch] = useState('');
  const [loadingLibrary, setLoadingLibrary] = useState(true);

  const [protocolFilter, setProtocolFilter] = useState<'all' | DownloadProtocol>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | QueueStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingQueue, setLoadingQueue] = useState(true);

  const [toast, setToast] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  const showToast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    const safeText = text.trim() || (kind === 'error' ? 'An unexpected error occurred.' : 'Done.');
    setToast({ text: safeText, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const fetchOverview = useCallback(async () => {
    const res = await fetch('/api/overview');
    if (res.ok) {
      setOverview((await res.json()) as OverviewResponse);
    }
  }, []);

  const fetchQueue = useCallback(async () => {
    setLoadingQueue(true);
    try {
      const params = new URLSearchParams();
      if (protocolFilter !== 'all') params.set('protocol', protocolFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      const res = await fetch(`/api/queue?${params.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { items: QueueItem[] };
        setQueueItems(data.items);
      }
    } finally {
      setLoadingQueue(false);
    }
  }, [protocolFilter, statusFilter, searchQuery]);

  const fetchBlocklist = useCallback(async () => {
    const res = await fetch('/api/blocklist');
    if (res.ok) {
      const data = (await res.json()) as { items: BlocklistItem[] };
      setBlocklist(data.items);
    }
  }, []);

  const fetchConfig = useCallback(async () => {
    const res = await fetch('/api/config');
    if (res.ok) {
      const data = (await res.json()) as {
        config: EngineConfig;
        exampleConfig: EngineConfig;
        webhookEnvConfigured?: boolean;
      };
      setConfig(data.config);
      setExampleConfig(data.exampleConfig);
      setWebhookEnvConfigured(Boolean(data.webhookEnvConfigured));
    }
  }, []);

  const fetchLibrary = useCallback(async () => {
    setLoadingLibrary(true);
    try {
      const res = await fetch('/api/library');
      if (res.ok) {
        const data = (await res.json()) as { items: LibraryItem[] };
        setLibraryItems(data.items);
      }
    } finally {
      setLoadingLibrary(false);
    }
  }, []);

  const filteredLibraryItems = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    return libraryItems.filter((item) => {
      if (libraryMediaFilter !== 'all' && item.media_type !== libraryMediaFilter) return false;
      if (libraryMonitoredFilter === 'true' && !item.monitored) return false;
      if (libraryMonitoredFilter === 'false' && item.monitored) return false;
      if (q) {
        const haystack = `${item.title} ${item.notes ?? ''} ${item.quality_profile}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [libraryItems, libraryMediaFilter, libraryMonitoredFilter, librarySearch]);

  const fetchDiscover = useCallback(async (forceRefresh = false) => {
    setLoadingDiscover(true);
    try {
      const res = await fetch(forceRefresh ? '/api/discover?refresh=1' : '/api/discover');
      if (res.ok) {
        setDiscoverFeed((await res.json()) as DiscoverFeedResponse);
      }
    } finally {
      setLoadingDiscover(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      fetchDiscover(false),
      fetchOverview(),
      fetchLibrary(),
      fetchQueue(),
      fetchBlocklist(),
      fetchConfig(),
    ]);
  }, [fetchDiscover, fetchOverview, fetchLibrary, fetchQueue, fetchBlocklist, fetchConfig]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    void fetchQueue();
  }, [fetchQueue]);

  const handleEnqueueManual = async (payload: {
    title: string;
    downloadUrl: string;
    protocol: DownloadProtocol;
    mediaType: MediaType;
    indexerName: string;
    sizeBytes: number;
  }) => {
    const res = await fetch('/api/queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { message?: string; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to queue release.');
    }
    showToast(data.message || 'Release queued.');
    await Promise.all([fetchOverview(), fetchQueue()]);
  };

  const patchIndexerSearch = useCallback((patch: Partial<IndexerSearchState>) => {
    setIndexerSearch((prev) => ({ ...prev, ...patch }));
  }, []);

  const runIndexerSearch = useCallback(
    async (overrides?: {
      query?: string;
      searchType?: 'search' | 'tvsearch' | 'movie';
      protocol?: 'all' | DownloadProtocol;
      season?: string;
      ep?: string;
      notice?: string | null;
    }) => {
      const nextQuery = overrides?.query ?? indexerSearch.query;
      const nextType = overrides?.searchType ?? indexerSearch.searchType;
      const nextProtocol = overrides?.protocol ?? indexerSearch.protocol;
      const nextSeason = overrides?.season ?? indexerSearch.season;
      const nextEp = overrides?.ep ?? indexerSearch.ep;
      const nextNotice = overrides?.notice !== undefined ? overrides.notice : indexerSearch.notice;

      setIndexerSearch((prev) => ({
        ...prev,
        query: nextQuery,
        searchType: nextType,
        protocol: nextProtocol,
        season: nextSeason,
        ep: nextEp,
        notice: nextNotice,
        loading: true,
        error: null,
      }));

      try {
        const params = new URLSearchParams();
        params.set('q', nextQuery.trim());
        params.set('type', nextType);
        params.set('protocol', nextProtocol);
        if (nextType === 'tvsearch' && nextSeason.trim()) params.set('season', nextSeason.trim());
        if (nextType === 'tvsearch' && nextEp.trim()) params.set('ep', nextEp.trim());

        const res = await fetch(`/api/search?${params.toString()}`);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error?.trim() || `Search failed (HTTP ${res.status})`);
        }
        const data = (await res.json()) as IndexerSearchResponse;
        setIndexerSearch((prev) => ({
          ...prev,
          loading: false,
          response: data,
          error: null,
        }));
      } catch (err) {
        const msg =
          err instanceof Error && err.message.trim().length > 0
            ? err.message.trim()
            : 'Indexer search failed.';
        setIndexerSearch((prev) => ({
          ...prev,
          loading: false,
          error: msg,
        }));
      }
    },
    [
      indexerSearch.query,
      indexerSearch.searchType,
      indexerSearch.protocol,
      indexerSearch.season,
      indexerSearch.ep,
      indexerSearch.notice,
    ]
  );

  const handleGrabRelease = async (
    release: IndexerRelease
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      const res = await fetch('/api/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: release.title,
          downloadUrl: release.downloadUrl,
          protocol: release.protocol,
          mediaType: release.mediaType,
          category: release.category,
          targetCategory: release.targetCategory,
          searchType: indexerSearch.searchType,
          indexerId: release.indexerId,
          indexerName: release.indexerName,
          releaseGuid: release.guid,
          infoHash: release.infoHash,
          sizeBytes: release.sizeBytes,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        const errText = data.error?.trim() || `Unable to grab release (HTTP ${res.status}).`;
        showToast(errText, 'error');
        return { ok: false, message: errText };
      }
      const okMsg = data.message?.trim() || `Queued "${release.title}".`;
      showToast(okMsg);
      await Promise.all([fetchOverview(), fetchQueue()]);
      return { ok: true, message: okMsg };
    } catch (err) {
      const errText =
        err instanceof Error && err.message.trim().length > 0
          ? err.message.trim()
          : 'Unable to grab release.';
      showToast(errText, 'error');
      return { ok: false, message: errText };
    }
  };

  const handleRunTransfer = async (id: number) => {
    const res = await fetch(`/api/queue/${id}/transfer`, { method: 'POST' });
    const data = (await res.json()) as { message?: string; error?: string };
    if (!res.ok) {
      showToast(data.error || 'Transfer failed.', 'error');
      return;
    }
    showToast(data.message || 'Transfer completed.');
    await Promise.all([fetchOverview(), fetchQueue()]);
  };

  const handleSeedTick = async (id: number, ratioDelta = 0, hoursDelta = 0) => {
    const res = await fetch(`/api/queue/${id}/seed-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ratioDelta, hoursDelta }),
    });
    const data = (await res.json()) as {
      sweep?: { removed: number; details: Array<{ message: string }> };
      error?: string;
    };
    if (!res.ok) {
      showToast(data.error || 'Seeding evaluation failed.', 'error');
      return;
    }
    const detailMsg = data.sweep?.details[0]?.message;
    showToast(detailMsg || 'Seeding status updated.');
    await Promise.all([fetchOverview(), fetchQueue()]);
  };

  const handleRunSweep = async () => {
    const res = await fetch('/api/mover/sweep', { method: 'POST' });
    const data = (await res.json()) as { checked: number; removed: number };
    if (!res.ok) {
      showToast('Seeding sweep failed.', 'error');
      return;
    }
    showToast(
      `Seeding sweep checked ${data.checked} torrent(s); ${data.removed} cleared after meeting ratio/time thresholds.`
    );
    await Promise.all([fetchOverview(), fetchQueue()]);
  };

  const handleRetry = async (id: number) => {
    const res = await fetch(`/api/queue/${id}/retry`, { method: 'POST' });
    const data = (await res.json()) as { message?: string; error?: string };
    if (!res.ok) {
      showToast(data.error || 'Retry failed.', 'error');
      return;
    }
    showToast(data.message || 'Job retried.');
    await Promise.all([fetchOverview(), fetchQueue()]);
  };

  const handleBlocklist = async (id: number) => {
    const res = await fetch(`/api/queue/${id}/blocklist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Blocklisted from unified queue' }),
    });
    if (!res.ok) {
      showToast('Unable to blocklist item.', 'error');
      return;
    }
    showToast('Release added to shared blocklist.');
    await Promise.all([fetchOverview(), fetchQueue(), fetchBlocklist()]);
  };

  const handleDeleteQueueItem = async (id: number) => {
    const res = await fetch(`/api/queue/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      showToast('Unable to remove item.', 'error');
      return;
    }
    showToast('Removed item from queue.');
    await Promise.all([fetchOverview(), fetchQueue()]);
  };

  const handleRemoveBlocklist = async (id: number) => {
    const res = await fetch(`/api/blocklist/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      showToast('Unable to unblock release.', 'error');
      return;
    }
    showToast('Release removed from blocklist.');
    await Promise.all([fetchOverview(), fetchBlocklist()]);
  };

  const handleSaveConfig = async (next: EngineConfig) => {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const data = (await res.json()) as { config?: EngineConfig; message?: string; error?: string };
    if (!res.ok) {
      showToast(data.error || 'Failed to save configuration.', 'error');
      return;
    }
    if (data.config) setConfig(data.config);
    showToast(data.message || 'Saved ./data/config.json.');
    await Promise.all([fetchOverview(), fetchQueue(), fetchDiscover(true)]);
  };

  const handleTestClient = async (
    target: 'nzbget' | 'qbittorrent' | 'indexer',
    indexerId?: string,
    draft?: unknown
  ) => {
    const res = await fetch('/api/clients/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target, indexerId, draft }),
    });
    return (await res.json()) as { ok: boolean; message: string };
  };

  const handleTestWebhook = async (
    client: 'nzbget' | 'qbittorrent'
  ): Promise<{ ok: boolean; message: string; rclonePreview?: string }> => {
    const res = await fetch('/api/webhooks/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client }),
    });
    return (await res.json()) as { ok: boolean; message: string; rclonePreview?: string };
  };

  const handleTestExternalApi = async (
    provider: keyof ExternalApisConfig,
    draft: unknown
  ): Promise<{ ok: boolean; message: string }> => {
    const res = await fetch('/api/apis/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, draft }),
    });
    return (await res.json()) as { ok: boolean; message: string };
  };

  const handleAddLibraryItem = async (payload: {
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
  }) => {
    const res = await fetch('/api/library', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to add title to library.');
    }
    showToast(`Now following "${payload.title}" (${payload.year}).`);
    await Promise.all([fetchOverview(), fetchLibrary()]);
  };

  const handleToggleMonitored = async (item: LibraryItem) => {
    const res = await fetch(`/api/library/${item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ monitored: !item.monitored }),
    });
    if (!res.ok) {
      showToast('Unable to update monitoring state.', 'error');
      return;
    }
    showToast(
      !item.monitored
        ? `Resumed monitoring "${item.title}".`
        : `Paused monitoring "${item.title}".`
    );
    await Promise.all([fetchOverview(), fetchLibrary()]);
  };

  const handleUpdateProtocolPref = async (item: LibraryItem, pref: ProtocolPreference) => {
    const res = await fetch(`/api/library/${item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ protocol_preference: pref }),
    });
    if (!res.ok) {
      showToast('Unable to update protocol preference.', 'error');
      return;
    }
    showToast(`Updated protocol preference for "${item.title}" to ${pref}.`);
    await fetchLibrary();
  };

  const handleDeleteLibraryItem = async (id: number, title?: string) => {
    const res = await fetch(`/api/library/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      showToast('Unable to unfollow title.', 'error');
      return;
    }
    showToast(title ? `Removed "${title}" from Followed Library.` : 'Removed title from followed library.');
    await Promise.all([fetchOverview(), fetchLibrary()]);
  };

  const handleUnfollowLibraryItem = async (item: LibraryItem) => {
    await handleDeleteLibraryItem(item.id, item.title);
  };

  const handleFollowCatalogItem = async (
    item: CatalogItem | MediaPeekTarget,
    meta?: { seasonsCount?: number; episodesCount?: number }
  ) => {
    const parsedYear =
      item.year ??
      (item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : NaN);
    const res = await fetch('/api/library', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: item.title,
        media_type: item.mediaType,
        year: Number.isFinite(parsedYear) && parsedYear > 1890 ? parsedYear : new Date().getFullYear(),
        quality_profile: '2160p Remux / WEB-DL',
        protocol_preference: 'any',
        monitored: true,
        seasons_count: item.mediaType === 'tv' ? Math.max(1, meta?.seasonsCount ?? 1) : 1,
        episodes_total: item.mediaType === 'tv' ? Math.max(1, meta?.episodesCount ?? 10) : 1,
        poster_url: item.posterUrl ?? undefined,
        imdb_id: item.imdbId ?? undefined,
        notes: [item.network, item.genres?.slice(0, 2).join(' / ')].filter(Boolean).join(' · ') || undefined,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      showToast(data.error || 'Failed to follow title.', 'error');
      return;
    }
    showToast(`Now following "${item.title}" in Library.`);
    await Promise.all([fetchOverview(), fetchLibrary()]);
  };

  const handleFollowDiscoverItem = async (item: DiscoverItem) => {
    const res = await fetch('/api/library', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: item.title,
        media_type: item.mediaType,
        year: item.year ?? Number(item.releaseDate.slice(0, 4)) ?? new Date().getFullYear(),
        quality_profile: '2160p Remux / WEB-DL',
        protocol_preference: 'any',
        monitored: true,
        seasons_count: 1,
        episodes_total: item.mediaType === 'tv' ? 10 : 1,
        poster_url: item.posterUrl ?? undefined,
        imdb_id: item.imdbId ?? undefined,
        notes: item.network ? `${item.network} · ${item.releaseDate}` : item.subtitle,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      showToast(data.error || 'Failed to follow title.', 'error');
      return;
    }
    showToast(`Now following "${item.title}" in Library.`);
    await Promise.all([fetchOverview(), fetchLibrary()]);
  };

  const handleSearchIndexersQuery = (query: string, mediaType: 'movie' | 'tv') => {
    setSection('search');
    void runIndexerSearch({
      query,
      searchType: mediaType === 'tv' ? 'tvsearch' : 'movie',
      protocol: 'all',
      season: '',
      ep: '',
      notice: null,
    });
  };

  const handleSearchIndexersForDiscoverItem = (item: DiscoverItem) => {
    const queryText =
      item.mediaType === 'tv' && item.episodeCode
        ? `${item.title} ${item.episodeCode}`
        : item.title;
    handleSearchIndexersQuery(queryText, item.mediaType);
  };

  const handleSearchIndexersForItem = (item: LibraryItem) => {
    let targetProtocol: 'all' | DownloadProtocol =
      item.protocol_preference === 'any' ? 'all' : item.protocol_preference;
    let fallbackNotice: string | null = null;

    if (
      targetProtocol === 'torrent' &&
      overview &&
      overview.protocols.activeTorznabIndexers === 0 &&
      overview.protocols.activeNewznabIndexers > 0
    ) {
      targetProtocol = 'all';
      fallbackNotice = `No Torznab indexers are enabled yet; searched all active indexers (Newznab) for "${item.title}".`;
    } else if (
      targetProtocol === 'usenet' &&
      overview &&
      overview.protocols.activeNewznabIndexers === 0 &&
      overview.protocols.activeTorznabIndexers > 0
    ) {
      targetProtocol = 'all';
      fallbackNotice = `No Newznab indexers are enabled yet; searched all active indexers (Torznab) for "${item.title}".`;
    }

    setSection('search');
    void runIndexerSearch({
      query: item.title,
      searchType: item.media_type === 'tv' ? 'tvsearch' : 'movie',
      protocol: targetProtocol,
      season: '',
      ep: '',
      notice: fallbackNotice,
    });
  };

  const discoverTodayDate = discoverFeed?.todayDate ?? new Date().toISOString().slice(0, 10);

  const topNavCalendarItems = useMemo(() => {
    if (!discoverFeed) return [];
    const enrich = createVaultEnricher(libraryItems, queueItems);
    const enriched = enrich([...discoverFeed.upcomingShows, ...discoverFeed.comingSoonMovies]);
    const byId = new Map<string, (typeof enriched)[number]>();
    for (const item of enriched) {
      if (hideDaytimeNoise && item.resolvedIsNoise) continue;
      if (calendarScopeMode === 'followed' && !item.resolvedInLibrary) continue;
      byId.set(item.id, item);
    }
    return Array.from(byId.values());
  }, [discoverFeed, libraryItems, queueItems, hideDaytimeNoise, calendarScopeMode]);

  const handleSelectTopNavCalendarDay = useCallback((isoDate: string) => {
    setSelectedCalendarDay(isoDate);
    setSection('home');
  }, []);

  const usenetEnabled = overview?.protocols.usenetEnabled ?? true;
  const torrentEnabled = overview?.protocols.torrentEnabled ?? true;

  return (
    <div className="flex min-h-screen bg-[#07090d] text-slate-100">
      {/* Mobile Drawer Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/70 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Slim Obsidian Left Icon Rail (Desktop) / Expandable Drawer (Mobile) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-[#1a202b] bg-[#080b10] transition-transform duration-150 lg:static lg:w-[68px] lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-[#1a202b] px-4 lg:justify-center lg:px-0">
          <button
            type="button"
            onClick={() => setSection('home')}
            title="Vault Engine Home"
            className="flex items-center gap-2.5 text-cyan-400 transition-colors hover:text-cyan-300"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-md border border-cyan-500/40 bg-cyan-500/10">
              <HardDrive className="h-4 w-4 text-cyan-400" />
            </span>
            <span className="font-display text-sm font-semibold tracking-tight text-slate-100 lg:hidden">
              Vault Engine
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-md p-1.5 text-slate-400 hover:bg-[#121821] hover:text-slate-100 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav
          className="flex-1 space-y-1.5 px-2.5 py-4 lg:flex lg:flex-col lg:items-center lg:px-0"
          aria-label="Primary rail"
        >
          {NAV_ITEMS.slice(0, 6).map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                onClick={() => {
                  setSection(item.id);
                  setSidebarOpen(false);
                }}
                className={`group relative flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-xs font-medium transition-colors lg:h-10 lg:w-10 lg:justify-center lg:px-0 ${
                  active
                    ? 'bg-cyan-500/12 text-cyan-300'
                    : 'text-slate-400 hover:bg-[#11161f] hover:text-slate-100'
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                <span className="lg:hidden">{item.label}</span>
              </button>
            );
          })}

          <div className="my-3 w-full border-t border-[#1a202b] lg:w-7" />

          {NAV_ITEMS.slice(6).map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                onClick={() => {
                  setSection(item.id);
                  setSidebarOpen(false);
                }}
                className={`group relative flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-xs font-medium transition-colors lg:h-10 lg:w-10 lg:justify-center lg:px-0 ${
                  active
                    ? 'bg-cyan-500/12 text-cyan-300'
                    : 'text-slate-400 hover:bg-[#11161f] hover:text-slate-100'
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                <span className="lg:hidden">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#1a202b] px-4 py-3 text-[11px] text-slate-400 lg:flex lg:flex-col lg:items-center lg:px-0">
          <button
            type="button"
            title="Add Release"
            onClick={() => setAddModalOpen(true)}
            className="flex w-full items-center justify-center gap-2 rounded-md border border-[#1f2633] bg-[#0e131b] px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-cyan-500/50 hover:text-cyan-300 lg:h-9 lg:w-9 lg:p-0"
          >
            <Plus className="h-4 w-4" />
            <span className="lg:hidden">Add Release</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Horizontal Cyan-Underlined Navigation Bar matching screenshot */}
        <header className="sticky top-0 z-30 border-b border-[#1a202b] bg-[#07090d]/95 backdrop-blur-sm">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-5 lg:px-8">
            <div className="flex min-w-0 items-center gap-4">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="rounded-md p-1.5 text-slate-400 hover:bg-[#121821] hover:text-slate-100 lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="h-4 w-4" />
              </button>

              <span className="font-display text-sm font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
                Vault Engine
              </span>

              <nav
                className="hidden h-14 items-center gap-1 overflow-x-auto md:flex"
                aria-label="Sections"
              >
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSection(item.id)}
                      className={`relative flex h-14 items-center gap-2 px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'text-cyan-400'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{item.label}</span>
                      {active && (
                        <span className="absolute right-0 bottom-0 left-0 h-[2px] bg-cyan-400" />
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              <HudMicroCalendar
                items={topNavCalendarItems}
                todayDate={discoverTodayDate}
                selectedDay={selectedCalendarDay}
                onSelectDay={handleSelectTopNavCalendarDay}
                onResetDay={() => setSelectedCalendarDay('all')}
              />

              <button
                type="button"
                onClick={() =>
                  section === 'library' || section === 'home' || section === 'explore'
                    ? setAddLibraryOpen(true)
                    : setAddModalOpen(true)
                }
                className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/10 px-3.5 py-1.5 font-mono text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                {section === 'library' || section === 'home' || section === 'explore'
                  ? 'Follow Title'
                  : 'Add Release'}
              </button>
            </div>
          </div>
        </header>

        {/* Feedback Toast (fixed bottom-right so grab confirmations & errors are always visible) */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed right-5 bottom-5 z-50 flex max-w-md items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs shadow-2xl ${
              toast.kind === 'error'
                ? 'border-rose-500/50 bg-[#140c10] text-rose-300'
                : 'border-cyan-500/50 bg-[#0b121a] text-cyan-200'
            }`}
          >
            <span className="leading-relaxed">{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="shrink-0 text-slate-400 hover:text-slate-100"
              aria-label="Dismiss message"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Primary Viewport */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-5 py-6 lg:px-8">
          {section === 'home' && (
            <DiscoverHomeView
              feed={discoverFeed}
              queueItems={queueItems}
              libraryItems={libraryItems}
              loading={loadingDiscover}
              selectedDay={selectedCalendarDay}
              onSelectDay={setSelectedCalendarDay}
              scopeMode={calendarScopeMode}
              onScopeModeChange={setCalendarScopeMode}
              hideDaytimeNoise={hideDaytimeNoise}
              onToggleHideDaytimeNoise={() => setHideDaytimeNoise((prev) => !prev)}
              onRefresh={() => fetchDiscover(true)}
              onFollowItem={handleFollowDiscoverItem}
              onUnfollowItem={handleUnfollowLibraryItem}
              onInspectItem={(item) => setPeekTarget(discoverItemToPeekTarget(item))}
              onSearchIndexers={handleSearchIndexersForDiscoverItem}
              onOpenApis={() => setSection('apis')}
            />
          )}

          {section === 'explore' && (
            <ExploreCatalogView
              libraryItems={libraryItems}
              onFollowItem={(item) => handleFollowCatalogItem(item)}
              onUnfollowItem={handleUnfollowLibraryItem}
              onInspectItem={(item) => setPeekTarget(catalogItemToPeekTarget(item))}
              onOpenApis={() => setSection('apis')}
            />
          )}

          {section === 'library' && (
            <LibraryView
              items={filteredLibraryItems}
              overview={overview}
              loading={loadingLibrary}
              mediaFilter={libraryMediaFilter}
              monitoredFilter={libraryMonitoredFilter}
              searchQuery={librarySearch}
              onMediaFilterChange={setLibraryMediaFilter}
              onMonitoredFilterChange={setLibraryMonitoredFilter}
              onSearchQueryChange={setLibrarySearch}
              onOpenAddLibrary={() => setAddLibraryOpen(true)}
              onToggleMonitored={handleToggleMonitored}
              onUpdateProtocolPref={handleUpdateProtocolPref}
              onDelete={(id) => handleDeleteLibraryItem(id)}
              onSearchIndexersForItem={handleSearchIndexersForItem}
              onInspectItem={(item) => setPeekTarget(libraryItemToPeekTarget(item))}
            />
          )}

          {section === 'queue' && (
            <QueueView
              items={queueItems}
              overview={overview}
              loading={loadingQueue}
              protocolFilter={protocolFilter}
              statusFilter={statusFilter}
              searchQuery={searchQuery}
              onProtocolFilterChange={setProtocolFilter}
              onStatusFilterChange={setStatusFilter}
              onSearchQueryChange={setSearchQuery}
              onOpenAddModal={() => setAddModalOpen(true)}
              onRunTransfer={handleRunTransfer}
              onSeedTick={handleSeedTick}
              onRetry={handleRetry}
              onBlocklist={handleBlocklist}
              onDelete={handleDeleteQueueItem}
            />
          )}

          {section === 'search' && (
            <IndexerSearchView
              state={indexerSearch}
              onPatchState={patchIndexerSearch}
              onRunSearch={runIndexerSearch}
              onGrabRelease={handleGrabRelease}
            />
          )}

          {section === 'mover' && (
            <MoverSeedingView
              items={queueItems}
              overview={overview}
              onRunSweep={handleRunSweep}
              onSeedTick={handleSeedTick}
            />
          )}

          {section === 'blocklist' && (
            <BlocklistView items={blocklist} onRemove={handleRemoveBlocklist} />
          )}

          {section === 'apis' && (
            <ApisView
              config={config}
              onSaveConfig={handleSaveConfig}
              onTestApi={handleTestExternalApi}
            />
          )}

          {section === 'config' && (
            <ConfigView
              config={config}
              exampleConfig={exampleConfig}
              webhookEnvConfigured={webhookEnvConfigured}
              onSave={handleSaveConfig}
              onTestClient={handleTestClient}
              onTestWebhook={handleTestWebhook}
            />
          )}
        </main>
      </div>

      <AddReleaseModal
        open={addModalOpen}
        usenetEnabled={usenetEnabled}
        torrentEnabled={torrentEnabled}
        onClose={() => setAddModalOpen(false)}
        onSubmit={handleEnqueueManual}
      />

      <AddLibraryModal
        open={addLibraryOpen}
        libraryItems={libraryItems}
        onClose={() => setAddLibraryOpen(false)}
        onFollowCatalogItem={(item) => handleFollowCatalogItem(item)}
        onUnfollowLibraryItem={handleUnfollowLibraryItem}
        onInspectCatalogItem={(item) => setPeekTarget(catalogItemToPeekTarget(item))}
        onSubmit={handleAddLibraryItem}
      />

      <MediaDetailDrawer
        target={peekTarget}
        libraryItems={libraryItems}
        onClose={() => setPeekTarget(null)}
        onFollow={handleFollowCatalogItem}
        onUnfollow={handleUnfollowLibraryItem}
        onToggleMonitored={handleToggleMonitored}
        onWatchTrailer={(item) => setGlobalTrailerItem(item)}
        onSearchIndexers={handleSearchIndexersQuery}
      />

      <TrailerModal
        item={globalTrailerItem}
        onClose={() => setGlobalTrailerItem(null)}
        onFollow={handleFollowDiscoverItem}
        onSearchIndexers={handleSearchIndexersForDiscoverItem}
        onOpenApis={() => {
          setGlobalTrailerItem(null);
          setPeekTarget(null);
          setSection('apis');
        }}
      />
    </div>
  );
}
