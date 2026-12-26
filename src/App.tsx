import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Ban,
  Film,
  HardDrive,
  Layers,
  Menu,
  Plus,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { AddLibraryModal } from './components/AddLibraryModal.tsx';
import { AddReleaseModal } from './components/AddReleaseModal.tsx';
import { BlocklistView } from './components/BlocklistView.tsx';
import { ConfigView } from './components/ConfigView.tsx';
import {
  IndexerSearchView,
  type InitialIndexerSearch,
} from './components/IndexerSearchView.tsx';
import { LibraryView } from './components/LibraryView.tsx';
import { MoverSeedingView } from './components/MoverSeedingView.tsx';
import { QueueView } from './components/QueueView.tsx';
import type {
  BlocklistItem,
  DownloadProtocol,
  EngineConfig,
  IndexerRelease,
  LibraryItem,
  LibraryMediaType,
  MediaType,
  OverviewResponse,
  ProtocolPreference,
  QueueItem,
  QueueStatus,
} from './types.ts';

type NavSection = 'library' | 'queue' | 'search' | 'mover' | 'blocklist' | 'config';

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'library', label: 'Library', icon: Film },
  { id: 'queue', label: 'Unified Queue', icon: Layers },
  { id: 'search', label: 'Indexer Search', icon: Search },
  { id: 'mover', label: 'Mover & Seeding', icon: ArrowRightLeft },
  { id: 'blocklist', label: 'Blocklist', icon: Ban },
  { id: 'config', label: 'Configuration', icon: Settings },
];

export default function App() {
  const [section, setSection] = useState<NavSection>('library');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addLibraryOpen, setAddLibraryOpen] = useState(false);
  const [searchPreset, setSearchPreset] = useState<InitialIndexerSearch | null>(null);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [blocklist, setBlocklist] = useState<BlocklistItem[]>([]);
  const [config, setConfig] = useState<EngineConfig | null>(null);
  const [exampleConfig, setExampleConfig] = useState<EngineConfig | null>(null);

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
    setToast({ text, kind });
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
      };
      setConfig(data.config);
      setExampleConfig(data.exampleConfig);
    }
  }, []);

  const fetchLibrary = useCallback(async () => {
    setLoadingLibrary(true);
    try {
      const params = new URLSearchParams();
      if (libraryMediaFilter !== 'all') params.set('media_type', libraryMediaFilter);
      if (libraryMonitoredFilter !== 'all') params.set('monitored', libraryMonitoredFilter);
      if (librarySearch.trim()) params.set('search', librarySearch.trim());
      const res = await fetch(`/api/library?${params.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { items: LibraryItem[] };
        setLibraryItems(data.items);
      }
    } finally {
      setLoadingLibrary(false);
    }
  }, [libraryMediaFilter, libraryMonitoredFilter, librarySearch]);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      fetchOverview(),
      fetchLibrary(),
      fetchQueue(),
      fetchBlocklist(),
      fetchConfig(),
    ]);
  }, [fetchOverview, fetchLibrary, fetchQueue, fetchBlocklist, fetchConfig]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    void fetchQueue();
  }, [fetchQueue]);

  useEffect(() => {
    void fetchLibrary();
  }, [fetchLibrary]);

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

  const handleGrabRelease = async (release: IndexerRelease) => {
    const res = await fetch('/api/queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: release.title,
        downloadUrl: release.downloadUrl,
        protocol: release.protocol,
        mediaType: release.mediaType,
        indexerName: release.indexerName,
        releaseGuid: release.guid,
        infoHash: release.infoHash,
        sizeBytes: release.sizeBytes,
      }),
    });
    const data = (await res.json()) as { message?: string; error?: string };
    if (!res.ok) {
      showToast(data.error || 'Unable to grab release.', 'error');
      return;
    }
    showToast(data.message || `Queued "${release.title}".`);
    await Promise.all([fetchOverview(), fetchQueue()]);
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
    await Promise.all([fetchOverview(), fetchQueue()]);
  };

  const handleTestClient = async (
    target: 'nzbget' | 'qbittorrent' | 'indexer',
    indexerId?: string
  ) => {
    const res = await fetch('/api/clients/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target, indexerId }),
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

  const handleDeleteLibraryItem = async (id: number) => {
    const res = await fetch(`/api/library/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      showToast('Unable to unfollow title.', 'error');
      return;
    }
    showToast('Removed title from followed library.');
    await Promise.all([fetchOverview(), fetchLibrary()]);
  };

  const handleSearchIndexersForItem = (item: LibraryItem) => {
    setSearchPreset({
      query: item.title,
      type: item.media_type === 'tv' ? 'tvsearch' : 'movie',
      protocol: item.protocol_preference === 'any' ? 'all' : item.protocol_preference,
      nonce: Date.now(),
    });
    setSection('search');
  };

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
            onClick={() => setSection('library')}
            title="Vault Engine"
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
          {NAV_ITEMS.slice(0, 4).map((item) => {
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

          {NAV_ITEMS.slice(4).map((item) => {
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
        <header className="sticky top-0 z-20 border-b border-[#1a202b] bg-[#07090d]/95 backdrop-blur-sm">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-6 px-5 lg:px-8">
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

            <button
              type="button"
              onClick={() =>
                section === 'library' ? setAddLibraryOpen(true) : setAddModalOpen(true)
              }
              className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/10 px-3.5 py-1.5 font-mono text-xs font-medium text-cyan-300 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              {section === 'library' ? 'Follow Title' : 'Add Release'}
            </button>
          </div>
        </header>

        {/* Feedback Banner */}
        {toast && (
          <div className="border-b border-[#1a202b] bg-[#0c1118] px-5 py-2.5 lg:px-8">
            <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 text-xs">
              <span className={toast.kind === 'error' ? 'font-medium text-rose-400' : 'text-cyan-300'}>
                {toast.text}
              </span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-slate-500 hover:text-slate-200"
                aria-label="Dismiss message"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Primary Viewport */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-5 py-6 lg:px-8">
          {section === 'library' && (
            <LibraryView
              items={libraryItems}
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
              onDelete={handleDeleteLibraryItem}
              onSearchIndexersForItem={handleSearchIndexersForItem}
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
            <IndexerSearchView initialSearch={searchPreset} onGrabRelease={handleGrabRelease} />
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

          {section === 'config' && (
            <ConfigView
              config={config}
              exampleConfig={exampleConfig}
              onSave={handleSaveConfig}
              onTestClient={handleTestClient}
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
        onClose={() => setAddLibraryOpen(false)}
        onSubmit={handleAddLibraryItem}
      />
    </div>
  );
}
