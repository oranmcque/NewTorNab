import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Play,
  Plus,
  Save,
  Trash2,
  Webhook,
  Wifi,
} from 'lucide-react';
import type { EngineConfig, IndexerConfig, IndexerProtocol } from '../types.ts';
import { ToggleSwitch } from './ToggleSwitch.tsx';

interface WebhookTestResponse {
  ok: boolean;
  message: string;
  rclonePreview?: string;
}

interface ConfigViewProps {
  config: EngineConfig | null;
  exampleConfig: EngineConfig | null;
  webhookEnvConfigured?: boolean;
  onSave: (next: EngineConfig) => Promise<void>;
  onTestClient: (
    target: 'nzbget' | 'qbittorrent' | 'indexer',
    indexerId?: string,
    draft?: unknown
  ) => Promise<{ ok: boolean; message: string }>;
  onTestWebhook: (client: 'nzbget' | 'qbittorrent') => Promise<WebhookTestResponse>;
}

function generateWebhookSecretHex(): string {
  const bytes = new Uint8Array(24);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function ConfigView({
  config,
  exampleConfig,
  webhookEnvConfigured = false,
  onSave,
  onTestClient,
  onTestWebhook,
}: ConfigViewProps) {
  const [draft, setDraft] = useState<EngineConfig | null>(config);
  const [activeTab, setActiveTab] = useState<'form' | 'json'>('form');
  const [saving, setSaving] = useState(false);
  const [testMessages, setTestMessages] = useState<
    Record<string, { ok: boolean; message: string; rclonePreview?: string }>
  >({});
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  const runWebhookTest = async (client: 'nzbget' | 'qbittorrent') => {
    const key = `webhook-${client}`;
    setTestingKey(key);
    try {
      const result = await onTestWebhook(client);
      setTestMessages((prev) => ({ ...prev, [key]: result }));
    } finally {
      setTestingKey(null);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const baseUrlClean = (draft.webhooks?.publicBaseUrl || 'http://127.0.0.1:5000')
    .trim()
    .replace(/\/+$/, '');
  const nzbgetWebhookUrl = `${baseUrlClean}/api/webhooks/nzbget`;
  const qbitWebhookUrl = `${baseUrlClean}/api/webhooks/qbittorrent`;
  const videoSortScriptName = draft.usenet.nzbget.videoSortScript?.trim() || 'VideoSort';
  const qbitOnFinishedCmd = `curl -fsS -X POST "${qbitWebhookUrl}" -H "X-Webhook-Secret: YOUR_WEBHOOK_SECRET" --data-urlencode "hash=%I" --data-urlencode "name=%N" --data-urlencode "category=%L" --data-urlencode "contentPath=%F" --data-urlencode "rootPath=%R" --data-urlencode "savePath=%D" --data-urlencode "sizeBytes=%Z"`;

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

                {/* VideoSort Post-Processing */}
                <div className="mt-1 space-y-3 border-t border-[#1a202b] pt-3 sm:col-span-2">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-slate-200">
                        VideoSort Post-Processing
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Enables VideoSort via NZBGet PPParameters on every grabbed NZB and accepts{' '}
                        <code className="text-cyan-300">NZBPP_FINALDIR</code> on completion.
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={draft.usenet.nzbget.videoSortEnabled !== false}
                      ariaLabel="Toggle NZBGet VideoSort"
                      onChange={(checked) =>
                        setDraft({
                          ...draft,
                          usenet: {
                            ...draft.usenet,
                            nzbget: { ...draft.usenet.nzbget, videoSortEnabled: checked },
                          },
                        })
                      }
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-400">
                        VideoSort Script Name
                      </label>
                      <input
                        type="text"
                        value={draft.usenet.nzbget.videoSortScript ?? 'VideoSort'}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            usenet: {
                              ...draft.usenet,
                              nzbget: { ...draft.usenet.nzbget, videoSortScript: e.target.value },
                            },
                          })
                        }
                        placeholder="VideoSort"
                        className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-400">
                        VideoSort Sorted Output Dir (Optional)
                      </label>
                      <input
                        type="text"
                        value={draft.usenet.nzbget.videoSortDir ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            usenet: {
                              ...draft.usenet,
                              nzbget: { ...draft.usenet.nzbget, videoSortDir: e.target.value },
                            },
                          })
                        }
                        placeholder="./data/staging/sorted or /mnt/ssd/sorted"
                        className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
                      />
                    </div>
                  </div>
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

                <div className="border-t border-[#1a202b] pt-3 sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-medium text-slate-400">
                    qBittorrent Download Dir (Optional — Approved Webhook Path Root)
                  </label>
                  <input
                    type="text"
                    value={draft.torrent.qbittorrent.downloadDir ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        torrent: {
                          ...draft.torrent,
                          qbittorrent: {
                            ...draft.torrent.qbittorrent,
                            downloadDir: e.target.value,
                          },
                        },
                      })
                    }
                    placeholder="./data/staging/torrents or /mnt/ssd/torrents"
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
                  />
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

          {/* Inbound Webhooks (NZBGet + VideoSort & qBittorrent) */}
          <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-300">
                  <Webhook className="h-3.5 w-3.5" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Inbound Completion Webhooks (NZBGet + VideoSort &amp; qBittorrent)
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Receive push callbacks when downloads finish so Vault Engine automatically runs{' '}
                    <code className="text-slate-200">rclone move</code> for VideoSort Usenet jobs
                    and <code className="text-cyan-300">rclone copy</code> for seeding torrents.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <ToggleSwitch
                    checked={draft.webhooks?.enabled !== false}
                    ariaLabel="Toggle inbound webhooks"
                    onChange={(checked) =>
                      setDraft({
                        ...draft,
                        webhooks: { ...draft.webhooks, enabled: checked },
                      })
                    }
                  />
                  <span>Enabled</span>
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <ToggleSwitch
                    checked={draft.webhooks?.autoTransferOnComplete !== false}
                    ariaLabel="Toggle automatic rclone transfer on webhook completion"
                    onChange={(checked) =>
                      setDraft({
                        ...draft,
                        webhooks: { ...draft.webhooks, autoTransferOnComplete: checked },
                      })
                    }
                  />
                  <span>Auto-run rclone on Complete</span>
                </div>
              </div>
            </div>

            {/* Base URL & Shared Secret */}
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Vault Engine Base URL (Used in Generated Scripts)
                </label>
                <input
                  type="text"
                  value={draft.webhooks?.publicBaseUrl ?? 'http://127.0.0.1:5000'}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      webhooks: { ...draft.webhooks, publicBaseUrl: e.target.value },
                    })
                  }
                  placeholder="http://127.0.0.1:5000"
                  className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-300">
                    Shared Webhook Secret (<code className="text-[11px] text-slate-400">X-Webhook-Secret</code>)
                  </label>
                  {webhookEnvConfigured && (
                    <span className="font-mono text-[11px] text-emerald-400">
                      VAULT_WEBHOOK_SECRET env active
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={draft.webhooks?.secret ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        webhooks: { ...draft.webhooks, secret: e.target.value },
                      })
                    }
                    placeholder="Set or generate a secret, then Save config.json"
                    className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        webhooks: {
                          ...draft.webhooks,
                          secret: generateWebhookSecretHex(),
                        },
                      })
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/60 hover:text-cyan-300 whitespace-nowrap"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Generate
                  </button>
                </div>
              </div>
            </div>

            {/* Client Setup Cards */}
            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              {/* NZBGet + VideoSort Setup */}
              <div className="flex flex-col justify-between rounded-md border border-[#1a202b] bg-[#090c11] p-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-100">
                      NZBGet Post-Processing (After VideoSort)
                    </h3>
                    <span className="font-mono text-[11px] text-emerald-400">rclone move</span>
                  </div>

                  <div>
                    <p className="mb-1 text-[11px] text-slate-400">Webhook Endpoint</p>
                    <div className="flex items-center gap-1.5 rounded border border-[#1e2530] bg-[#07090d] px-2.5 py-1.5">
                      <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-cyan-300">
                        POST {nzbgetWebhookUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyText('nzbget-url', nzbgetWebhookUrl)}
                        className="shrink-0 rounded p-1 text-slate-400 hover:bg-[#141a24] hover:text-slate-100"
                        title="Copy NZBGet webhook URL"
                      >
                        {copiedKey === 'nzbget-url' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="rounded border border-[#1a202b] bg-[#0c1017] p-3 text-[11px] leading-relaxed text-slate-300">
                    <p className="font-medium text-slate-200">NZBGet Extension Order</p>
                    <p className="mt-1 text-slate-400">
                      Drop <code className="text-slate-200">VaultEngineWebhook.py</code> into
                      NZBGet&apos;s <code className="text-slate-200">ScriptDir</code>, enter your
                      secret in its NZBGet options, and set <code className="text-slate-200">Extensions</code>{' '}
                      so VideoSort runs first:
                    </p>
                    <pre className="mt-2 overflow-x-auto rounded border border-[#1e2530] bg-[#07090d] px-2.5 py-1.5 font-mono text-[11px] text-cyan-300">
                      {`${videoSortScriptName}, VaultEngineWebhook.py`}
                    </pre>
                  </div>
                </div>

                <div className="mt-4 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href="/api/webhooks/scripts/nzbget"
                      download="VaultEngineWebhook.py"
                      className="inline-flex items-center gap-1.5 rounded border border-cyan-500/50 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download VaultEngineWebhook.py
                    </a>
                    <button
                      type="button"
                      disabled={testingKey === 'webhook-nzbget'}
                      onClick={() => runWebhookTest('nzbget')}
                      className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#0d1117] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/60 hover:text-cyan-300 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      {testingKey === 'webhook-nzbget' ? 'Testing...' : 'Test NZBGet + VideoSort'}
                    </button>
                  </div>

                  {testMessages['webhook-nzbget'] && (
                    <div
                      className={`rounded border px-2.5 py-2 text-[11px] ${
                        testMessages['webhook-nzbget'].ok
                          ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300'
                          : 'border-amber-500/30 bg-amber-500/5 text-amber-300'
                      }`}
                    >
                      <p>{testMessages['webhook-nzbget'].message}</p>
                      {testMessages['webhook-nzbget'].rclonePreview && (
                        <code className="mt-1 block truncate font-mono text-[10px] text-slate-300">
                          {testMessages['webhook-nzbget'].rclonePreview}
                        </code>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* qBittorrent Setup */}
              <div className="flex flex-col justify-between rounded-md border border-[#1a202b] bg-[#090c11] p-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-100">
                      qBittorrent (On Torrent Finished)
                    </h3>
                    <span className="font-mono text-[11px] text-cyan-300">
                      rclone copy (seed safe)
                    </span>
                  </div>

                  <div>
                    <p className="mb-1 text-[11px] text-slate-400">Webhook Endpoint</p>
                    <div className="flex items-center gap-1.5 rounded border border-[#1e2530] bg-[#07090d] px-2.5 py-1.5">
                      <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-cyan-300">
                        POST {qbitWebhookUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyText('qbit-url', qbitWebhookUrl)}
                        className="shrink-0 rounded p-1 text-slate-400 hover:bg-[#141a24] hover:text-slate-100"
                        title="Copy qBittorrent webhook URL"
                      >
                        {copiedKey === 'qbit-url' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="rounded border border-[#1a202b] bg-[#0c1017] p-3 text-[11px] leading-relaxed text-slate-300">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium text-slate-200">
                        Run External Program Command
                      </p>
                      <button
                        type="button"
                        onClick={() => copyText('qbit-cmd', qbitOnFinishedCmd)}
                        className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:text-cyan-200"
                      >
                        {copiedKey === 'qbit-cmd' ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy command
                          </>
                        )}
                      </button>
                    </div>
                    <p className="mt-1 text-slate-400">
                      Paste in qBittorrent → Settings → Downloads →{' '}
                      <span className="text-slate-200">Run on torrent finished</span> (replace{' '}
                      <code className="text-slate-200">YOUR_WEBHOOK_SECRET</code>):
                    </p>
                    <pre className="mt-2 max-h-20 overflow-x-auto rounded border border-[#1e2530] bg-[#07090d] px-2.5 py-1.5 font-mono text-[10px] text-slate-300">
                      {qbitOnFinishedCmd}
                    </pre>
                  </div>
                </div>

                <div className="mt-4 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href="/api/webhooks/scripts/qbittorrent"
                      download="vault-qbit-complete.sh"
                      className="inline-flex items-center gap-1.5 rounded border border-cyan-500/50 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-cyan-500/20"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download vault-qbit-complete.sh
                    </a>
                    <button
                      type="button"
                      disabled={testingKey === 'webhook-qbittorrent'}
                      onClick={() => runWebhookTest('qbittorrent')}
                      className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#0d1117] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/60 hover:text-cyan-300 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      {testingKey === 'webhook-qbittorrent' ? 'Testing...' : 'Test qBittorrent'}
                    </button>
                  </div>

                  {testMessages['webhook-qbittorrent'] && (
                    <div
                      className={`rounded border px-2.5 py-2 text-[11px] ${
                        testMessages['webhook-qbittorrent'].ok
                          ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300'
                          : 'border-amber-500/30 bg-amber-500/5 text-amber-300'
                      }`}
                    >
                      <p>{testMessages['webhook-qbittorrent'].message}</p>
                      {testMessages['webhook-qbittorrent'].rclonePreview && (
                        <code className="mt-1 block truncate font-mono text-[10px] text-slate-300">
                          {testMessages['webhook-qbittorrent'].rclonePreview}
                        </code>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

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
