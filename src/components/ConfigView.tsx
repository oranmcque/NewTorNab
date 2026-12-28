import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2, Wifi } from 'lucide-react';
import type { EngineConfig, IndexerConfig, IndexerProtocol } from '../types.ts';
import { ToggleSwitch } from './ToggleSwitch.tsx';

interface ConfigViewProps {
  config: EngineConfig | null;
  exampleConfig: EngineConfig | null;
  onSave: (next: EngineConfig) => Promise<void>;
  onTestClient: (
    target: 'nzbget' | 'qbittorrent' | 'indexer',
    indexerId?: string,
    draft?: unknown
  ) => Promise<{ ok: boolean; message: string }>;
}

export function ConfigView({ config, exampleConfig, onSave, onTestClient }: ConfigViewProps) {
  const [draft, setDraft] = useState<EngineConfig | null>(config);
  const [activeTab, setActiveTab] = useState<'form' | 'json'>('form');
  const [saving, setSaving] = useState(false);
  const [testMessages, setTestMessages] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  const [testingKey, setTestingKey] = useState<string | null>(null);

  useEffect(() => {
    if (config) {
      setDraft(config);
    }
  }, [config]);

  if (!draft) {
    return (
      <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6 text-xs text-slate-400">
        Loading ./data/config.json...
      </div>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  };

  const runTest = async (
    key: string,
    target: 'nzbget' | 'qbittorrent' | 'indexer',
    id?: string,
    draftPayload?: unknown
  ) => {
    setTestingKey(key);
    try {
      const result = await onTestClient(target, id, draftPayload);
      setTestMessages((prev) => ({ ...prev, [key]: result }));
    } finally {
      setTestingKey(null);
    }
  };

  const updateIndexer = (index: number, patch: Partial<IndexerConfig>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextIndexers = prev.indexers.map((idx, i) =>
        i === index ? { ...idx, ...patch } : idx
      );
      return { ...prev, indexers: nextIndexers };
    });
  };

  const removeIndexer = (index: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, indexers: prev.indexers.filter((_, i) => i !== index) };
    });
  };

  const addIndexer = (preset?: 'newznab' | 'torrentday' | 'iptorrents') => {
    const nextPriority = draft.indexers.reduce((max, i) => Math.max(max, i.priority), 0) + 1;

    const templates: Record<string, IndexerConfig> = {
      newznab: {
        id: `newznab-${Date.now()}`,
        name: 'Custom Newznab Indexer',
        url: 'https://api.nzbgeek.info/api',
        apiKey: '',
        protocol: 'newznab',
        enabled: true,
        priority: nextPriority,
      },
      torrentday: {
        id: `torrentday-${Date.now()}`,
        name: 'TorrentDay (Torznab)',
        url: 'http://127.0.0.1:9696/1/api',
        apiKey: '',
        protocol: 'torznab',
        enabled: false,
        priority: nextPriority,
        rssUrl: 'https://www.torrentday.com/t.rss?u=UID;tp=PASSKEY',
      },
      iptorrents: {
        id: `iptorrents-${Date.now()}`,
        name: 'IPTorrents (Direct RSS)',
        url: 'https://iptorrents.com/t.rss?u=UID;tp=PASSKEY;download',
        apiKey: '',
        protocol: 'torznab',
        enabled: false,
        priority: nextPriority,
        rssOnly: true,
      },
    };

    const nextItem = templates[preset ?? 'newznab'];
    setDraft((prev) => (prev ? { ...prev, indexers: [...prev.indexers, nextItem] } : prev));
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-md border border-[#1e2530] bg-[#0a0e14] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('form')}
            className={`rounded px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'form'
                ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                : 'border border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            Engine Settings
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('json')}
            className={`rounded px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'json'
                ? 'border border-cyan-500/70 bg-cyan-500/12 text-cyan-300'
                : 'border border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            config.json Preview
          </button>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/15 px-4 py-1.5 font-mono text-xs font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-cyan-500/25 disabled:opacity-50 whitespace-nowrap"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving...' : 'Save ./data/config.json'}
        </button>
      </div>

      {activeTab === 'json' ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
            <h3 className="text-sm font-semibold text-slate-100">Active ./data/config.json</h3>
            <p className="mt-1 text-xs text-slate-400">
              API keys and passwords are masked in the UI and preserved on disk when unchanged.
            </p>
            <pre className="mt-3 max-h-[520px] overflow-auto rounded border border-[#1e2530] bg-[#07090d] p-4 font-mono text-[11px] text-cyan-300">
              {JSON.stringify(draft, null, 2)}
            </pre>
          </div>

          <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
            <h3 className="text-sm font-semibold text-slate-100">config.example.json Reference</h3>
            <p className="mt-1 text-xs text-slate-400">
              Includes NZBGeek (Newznab) enabled by default plus disabled TorrentDay and IPTorrents
              Torznab/RSS templates.
            </p>
            <pre className="mt-3 max-h-[520px] overflow-auto rounded border border-[#1e2530] bg-[#07090d] p-4 font-mono text-[11px] text-slate-300">
              {JSON.stringify(exampleConfig ?? draft, null, 2)}
            </pre>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Independent Protocol Toggles & Clients — modeled on screenshot's split panels with cyan toggles */}
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Usenet + NZBGet */}
            <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
              <div className="flex items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Usenet Pipeline (Newznab + NZBGet)
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Independently toggle Usenet searching, NZBGet dispatch, and rclone move.
                  </p>
                </div>
                <ToggleSwitch
                  checked={draft.usenet.enabled}
                  ariaLabel="Toggle Usenet pipeline"
                  onChange={(checked) =>
                    setDraft({
                      ...draft,
                      usenet: { ...draft.usenet, enabled: checked },
                    })
                  }
                />
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    NZBGet RPC URL
                  </label>
                  <input
                    type="text"
                    value={draft.usenet.nzbget.url}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        usenet: {
                          ...draft.usenet,
                          nzbget: { ...draft.usenet.nzbget, url: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Username</label>
                  <input
                    type="text"
                    value={draft.usenet.nzbget.username}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        usenet: {
                          ...draft.usenet,
                          nzbget: { ...draft.usenet.nzbget, username: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
                  <input
                    type="password"
                    value={draft.usenet.nzbget.password}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        usenet: {
                          ...draft.usenet,
                          nzbget: { ...draft.usenet.nzbget, password: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Category</label>
                  <input
                    type="text"
                    value={draft.usenet.nzbget.category}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        usenet: {
                          ...draft.usenet,
                          nzbget: { ...draft.usenet.nzbget, category: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={testingKey === 'nzbget'}
                    onClick={() => runTest('nzbget', 'nzbget', undefined, draft.usenet.nzbget)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/60 hover:text-cyan-300 disabled:opacity-50"
                  >
                    <Wifi className="h-3.5 w-3.5" />
                    {testingKey === 'nzbget' ? 'Testing...' : 'Test NZBGet'}
                  </button>
                </div>
              </div>

              {testMessages.nzbget && (
                <p
                  className={`mt-3 text-xs ${
                    testMessages.nzbget.ok ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {testMessages.nzbget.message}
                </p>
              )}
            </section>

            {/* Torrent + qBittorrent */}
            <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
              <div className="flex items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Torrent Pipeline (Torznab + qBittorrent)
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Cookie-auth Web API v2 client with rclone copy and seeding ratio/time gate.
                  </p>
                </div>
                <ToggleSwitch
                  checked={draft.torrent.enabled}
                  ariaLabel="Toggle Torrent pipeline"
                  onChange={(checked) =>
                    setDraft({
                      ...draft,
                      torrent: {
                        ...draft.torrent,
                        enabled: checked,
                        qbittorrent: {
                          ...draft.torrent.qbittorrent,
                          enabled: checked ? draft.torrent.qbittorrent.enabled : false,
                        },
                      },
                    })
                  }
                />
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="flex items-end justify-between gap-3 sm:col-span-2">
                  <div className="flex-1">
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      qBittorrent Web API URL
                    </label>
                    <input
                      type="text"
                      value={draft.torrent.qbittorrent.url}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          torrent: {
                            ...draft.torrent,
                            qbittorrent: { ...draft.torrent.qbittorrent, url: e.target.value },
                          },
                        })
                      }
                      className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2 pb-1">
                    <span className="text-xs text-slate-400 whitespace-nowrap">Client</span>
                    <ToggleSwitch
                      checked={draft.torrent.qbittorrent.enabled}
                      ariaLabel="Toggle qBittorrent client"
                      onChange={(checked) =>
                        setDraft({
                          ...draft,
                          torrent: {
                            ...draft.torrent,
                            qbittorrent: { ...draft.torrent.qbittorrent, enabled: checked },
                          },
                        })
                      }
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Username</label>
                  <input
                    type="text"
                    value={draft.torrent.qbittorrent.username}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        torrent: {
                          ...draft.torrent,
                          qbittorrent: { ...draft.torrent.qbittorrent, username: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
                  <input
                    type="password"
                    value={draft.torrent.qbittorrent.password}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        torrent: {
                          ...draft.torrent,
                          qbittorrent: { ...draft.torrent.qbittorrent, password: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Category</label>
                  <input
                    type="text"
                    value={draft.torrent.qbittorrent.category}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        torrent: {
                          ...draft.torrent,
                          qbittorrent: { ...draft.torrent.qbittorrent, category: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      Min Ratio
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={draft.torrent.qbittorrent.minSeedRatio}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          torrent: {
                            ...draft.torrent,
                            qbittorrent: {
                              ...draft.torrent.qbittorrent,
                              minSeedRatio: Number(e.target.value),
                            },
                          },
                        })
                      }
                      className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      Min Hours
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={draft.torrent.qbittorrent.minSeedTimeHours}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          torrent: {
                            ...draft.torrent,
                            qbittorrent: {
                              ...draft.torrent.qbittorrent,
                              minSeedTimeHours: Number(e.target.value),
                            },
                          },
                        })
                      }
                      className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Cleanup Gate Mode
                  </label>
                  <select
                    value={draft.torrent.qbittorrent.seedGateMode ?? 'all'}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        torrent: {
                          ...draft.torrent,
                          qbittorrent: {
                            ...draft.torrent.qbittorrent,
                            seedGateMode: e.target.value === 'any' ? 'any' : 'all',
                          },
                        },
                      })
                    }
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="all">Require both ratio AND time</option>
                    <option value="any">Require either ratio OR time</option>
                  </select>
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={testingKey === 'qbittorrent'}
                    onClick={() =>
                      runTest('qbittorrent', 'qbittorrent', undefined, draft.torrent.qbittorrent)
                    }
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/60 hover:text-cyan-300 disabled:opacity-50"
                  >
                    <Wifi className="h-3.5 w-3.5" />
                    {testingKey === 'qbittorrent' ? 'Testing...' : 'Test qBittorrent'}
                  </button>
                </div>
              </div>

              {testMessages.qbittorrent && (
                <p
                  className={`mt-3 text-xs ${
                    testMessages.qbittorrent.ok ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {testMessages.qbittorrent.message}
                </p>
              )}
            </section>
          </div>

          {/* Multi-Protocol Indexer Array */}
          <section className="rounded-lg border border-[#1e2530] bg-[#0d1117]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1a202b] px-6 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Multi-Protocol Indexers (src/indexers.ts)
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Configure Newznab (Usenet) and Torznab / direct RSS (Torrent) sources ordered by
                  priority.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => addIndexer('newznab')}
                  className="inline-flex items-center gap-1 rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Newznab
                </button>
                <button
                  type="button"
                  onClick={() => addIndexer('torrentday')}
                  className="inline-flex items-center gap-1 rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  TorrentDay Template
                </button>
                <button
                  type="button"
                  onClick={() => addIndexer('iptorrents')}
                  className="inline-flex items-center gap-1 rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  IPTorrents RSS
                </button>
              </div>
            </div>

            <div className="divide-y divide-[#1a202b]">
              {draft.indexers.map((idx, i) => (
                <div key={idx.id} className="space-y-3 px-6 py-4">
                  <div className="grid gap-3 md:grid-cols-12">
                    <div className="md:col-span-3">
                      <label className="mb-1 block text-[11px] font-medium text-slate-400">
                        Indexer Name
                      </label>
                      <input
                        type="text"
                        value={idx.name}
                        onChange={(e) => updateIndexer(i, { name: e.target.value })}
                        className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-slate-400">
                        Protocol
                      </label>
                      <select
                        value={idx.protocol}
                        onChange={(e) =>
                          updateIndexer(i, { protocol: e.target.value as IndexerProtocol })
                        }
                        className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                      >
                        <option value="newznab">newznab</option>
                        <option value="torznab">torznab</option>
                      </select>
                    </div>

                    <div className="md:col-span-1">
                      <label className="mb-1 block text-[11px] font-medium text-slate-400">
                        Priority
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={idx.priority}
                        onChange={(e) =>
                          updateIndexer(i, { priority: Math.max(1, Number(e.target.value)) })
                        }
                        className="w-full rounded border border-[#222a36] bg-[#090c11] px-2 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                      />
                    </div>

                    <div className="md:col-span-4">
                      <label className="mb-1 block text-[11px] font-medium text-slate-400">
                        Endpoint / RSS URL
                      </label>
                      <input
                        type="text"
                        value={idx.url}
                        onChange={(e) => updateIndexer(i, { url: e.target.value })}
                        className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-slate-400">
                        API Key
                      </label>
                      <input
                        type="password"
                        value={idx.apiKey}
                        onChange={(e) => updateIndexer(i, { apiKey: e.target.value })}
                        placeholder="Optional for RSS"
                        className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-5">
                      <div className="flex items-center gap-2 text-xs text-slate-300">
                        <ToggleSwitch
                          checked={idx.enabled}
                          ariaLabel={`Enable ${idx.name}`}
                          onChange={(checked) => updateIndexer(i, { enabled: checked })}
                        />
                        <span>Enabled</span>
                      </div>

                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <ToggleSwitch
                          checked={Boolean(idx.rssOnly)}
                          ariaLabel={`Direct RSS mode for ${idx.name}`}
                          onChange={(checked) => updateIndexer(i, { rssOnly: checked })}
                        />
                        <span>Direct RSS Feed Mode</span>
                      </div>

                      {testMessages[idx.id] && (
                        <span
                          className={`text-xs ${
                            testMessages[idx.id].ok ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {testMessages[idx.id].message}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={testingKey === idx.id}
                        onClick={() => runTest(idx.id, 'indexer', idx.id, idx)}
                        className="rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
                      >
                        {testingKey === idx.id ? 'Testing...' : 'Test'}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeIndexer(i)}
                        className="rounded border border-[#222a36] bg-[#090c11] p-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-400"
                        aria-label={`Remove ${idx.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Rclone Vault Settings */}
          <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">rclone Vault Mover Settings</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Usenet jobs execute <code className="text-slate-200">rclone move</code>; Torrent
                  jobs always execute <code className="text-cyan-300">rclone copy</code> to
                  preserve SSD seeding copies.
                </p>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-300">
                <span className="font-mono text-[11px] text-slate-400">--dry-run</span>
                <ToggleSwitch
                  checked={draft.rclone.dryRun}
                  ariaLabel="Toggle rclone dry-run mode"
                  onChange={(checked) =>
                    setDraft({
                      ...draft,
                      rclone: { ...draft.rclone, dryRun: checked },
                    })
                  }
                />
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Remote Name</label>
                <input
                  type="text"
                  value={draft.rclone.remoteName}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      rclone: { ...draft.rclone, remoteName: e.target.value },
                    })
                  }
                  className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Remote Path</label>
                <input
                  type="text"
                  value={draft.rclone.remotePath}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      rclone: { ...draft.rclone, remotePath: e.target.value },
                    })
                  }
                  className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Local Staging Dir
                </label>
                <input
                  type="text"
                  value={draft.rclone.localStagingDir}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      rclone: { ...draft.rclone, localStagingDir: e.target.value },
                    })
                  }
                  className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Transfers</label>
                <input
                  type="number"
                  min="1"
                  max="32"
                  value={draft.rclone.transfers}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      rclone: { ...draft.rclone, transfers: Number(e.target.value) },
                    })
                  }
                  className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            </div>
          </section>
        </div>
      )}
    </form>
  );
}
