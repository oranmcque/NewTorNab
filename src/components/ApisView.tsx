import React, { useEffect, useState } from 'react';
import { Clapperboard, Film, Globe, Save, Sparkles, Tv, Wifi } from 'lucide-react';
import type { EngineConfig, ExternalApisConfig } from '../types.ts';
import { ToggleSwitch } from './ToggleSwitch.tsx';

interface ApisViewProps {
  config: EngineConfig | null;
  onSaveConfig: (next: EngineConfig) => Promise<void>;
  onTestApi: (
    provider: keyof ExternalApisConfig,
    draft: unknown
  ) => Promise<{ ok: boolean; message: string }>;
}

export function ApisView({ config, onSaveConfig, onTestApi }: ApisViewProps) {
  const [apis, setApis] = useState<ExternalApisConfig | null>(config?.apis ?? null);
  const [saving, setSaving] = useState(false);
  const [testingKey, setTestingKey] = useState<keyof ExternalApisConfig | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<keyof ExternalApisConfig, { ok: boolean; message: string }>>
  >({});

  useEffect(() => {
    if (config?.apis) {
      setApis(config.apis);
    }
  }, [config]);

  if (!config || !apis) {
    return (
      <div className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6 text-xs text-slate-400">
        Loading API settings...
      </div>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveConfig({
        ...config,
        apis,
      });
    } finally {
      setSaving(false);
    }
  };

  const runTest = async (provider: keyof ExternalApisConfig, draft: unknown) => {
    setTestingKey(provider);
    try {
      const result = await onTestApi(provider, draft);
      setTestResults((prev) => ({ ...prev, [provider]: result }));
    } finally {
      setTestingKey(null);
    }
  };

  const activeCount = [
    apis.tvmaze.enabled,
    apis.tmdb.enabled && Boolean(apis.tmdb.apiKey),
    apis.watchmode.enabled && Boolean(apis.watchmode.apiKey),
    apis.trakt.enabled && Boolean(apis.trakt.clientId),
    apis.omdb.enabled && Boolean(apis.omdb.apiKey),
    apis.moviegasm.enabled && Boolean(apis.moviegasm.baseUrl),
  ].filter(Boolean).length;

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Header Panel */}
      <section className="rounded-lg border border-[#1e2530] bg-[#0d1117]">
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <h1 className="text-base font-semibold text-slate-100">
              Metadata, Calendar &amp; Trailer APIs
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Connect TVmaze, TMDB, Watchmode, Trakt, OMDb, or your Phoenikz / MovieGasm JSON feed.
              Keys are stored in <span className="font-mono text-slate-300">./data/config.json</span>{' '}
              and masked in the UI.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono text-[11px] tabular-nums text-cyan-400">
              ACTIVE: {activeCount} / 6
            </span>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/15 px-4 py-1.5 font-mono text-xs font-medium text-cyan-200 transition-colors hover:border-cyan-400 hover:bg-cyan-500/25 disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save API Settings'}
            </button>
          </div>
        </div>
      </section>

      {/* 2-Column API Cards Grid */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* 1. TVmaze */}
        <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
          <div className="flex items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
            <div className="flex items-start gap-2.5">
              <Tv className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-100">TVmaze Schedule API</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Powers Airing Today and the 7-day Upcoming Shows calendar. Works live with no API
                  key required.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={apis.tvmaze.enabled}
              ariaLabel="Toggle TVmaze API"
              onChange={(checked) =>
                setApis({ ...apis, tvmaze: { ...apis.tvmaze, enabled: checked } })
              }
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-300">Base URL</label>
              <input
                type="text"
                value={apis.tvmaze.baseUrl}
                onChange={(e) =>
                  setApis({ ...apis, tvmaze: { ...apis.tvmaze, baseUrl: e.target.value } })
                }
                placeholder="https://api.tvmaze.com"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Country Code (ISO)
              </label>
              <input
                type="text"
                maxLength={2}
                value={apis.tvmaze.country}
                onChange={(e) =>
                  setApis({
                    ...apis,
                    tvmaze: { ...apis.tvmaze, country: e.target.value.toUpperCase() },
                  })
                }
                placeholder="US"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs uppercase text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Premium Key (Optional)
              </label>
              <input
                type="password"
                value={apis.tvmaze.apiKey}
                onChange={(e) =>
                  setApis({ ...apis, tvmaze: { ...apis.tvmaze, apiKey: e.target.value } })
                }
                placeholder="Not required for schedules"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1a202b] pt-3.5">
            <span
              className={`text-xs ${
                testResults.tvmaze
                  ? testResults.tvmaze.ok
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                  : 'text-slate-500'
              }`}
            >
              {testResults.tvmaze?.message ?? 'Ready (public schedule endpoint)'}
            </span>
            <button
              type="button"
              disabled={testingKey === 'tvmaze'}
              onClick={() => runTest('tvmaze', apis.tvmaze)}
              className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1 font-mono text-xs text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
            >
              <Wifi className="h-3 w-3" />
              {testingKey === 'tvmaze' ? 'Testing...' : 'Test TVmaze'}
            </button>
          </div>
        </section>

        {/* 2. TMDB */}
        <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
          <div className="flex items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
            <div className="flex items-start gap-2.5">
              <Film className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-100">TMDB (Movies &amp; Trailers)</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Powers Coming Soon theatrical movies, On-The-Air TV, high-res posters, and
                  official YouTube trailers.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={apis.tmdb.enabled}
              ariaLabel="Toggle TMDB API"
              onChange={(checked) => setApis({ ...apis, tmdb: { ...apis.tmdb, enabled: checked } })}
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-300">
                TMDB API Key (v3) or Read Access Token (v4)
              </label>
              <input
                type="password"
                value={apis.tmdb.apiKey}
                onChange={(e) => setApis({ ...apis, tmdb: { ...apis.tmdb, apiKey: e.target.value } })}
                placeholder="Paste TMDB v3 key or v4 Bearer token"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Region</label>
              <input
                type="text"
                maxLength={2}
                value={apis.tmdb.region}
                onChange={(e) =>
                  setApis({ ...apis, tmdb: { ...apis.tmdb, region: e.target.value.toUpperCase() } })
                }
                placeholder="US"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs uppercase text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Language</label>
              <input
                type="text"
                value={apis.tmdb.language}
                onChange={(e) =>
                  setApis({ ...apis, tmdb: { ...apis.tmdb, language: e.target.value } })
                }
                placeholder="en-US"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1a202b] pt-3.5">
            <span
              className={`text-xs ${
                testResults.tmdb
                  ? testResults.tmdb.ok
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                  : 'text-slate-500'
              }`}
            >
              {testResults.tmdb?.message ?? 'Supports v3 api_key or v4 Bearer token'}
            </span>
            <button
              type="button"
              disabled={testingKey === 'tmdb'}
              onClick={() => runTest('tmdb', apis.tmdb)}
              className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1 font-mono text-xs text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
            >
              <Wifi className="h-3 w-3" />
              {testingKey === 'tmdb' ? 'Testing...' : 'Test TMDB'}
            </button>
          </div>
        </section>

        {/* 3. Watchmode */}
        <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
          <div className="flex items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
            <div className="flex items-start gap-2.5">
              <Globe className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Watchmode Streaming Releases</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Tracks upcoming streaming drops across Apple TV+, Netflix, Max, Disney+, Hulu, and
                  Prime Video.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={apis.watchmode.enabled}
              ariaLabel="Toggle Watchmode API"
              onChange={(checked) =>
                setApis({ ...apis, watchmode: { ...apis.watchmode, enabled: checked } })
              }
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Watchmode API Key
              </label>
              <input
                type="password"
                value={apis.watchmode.apiKey}
                onChange={(e) =>
                  setApis({ ...apis, watchmode: { ...apis.watchmode, apiKey: e.target.value } })
                }
                placeholder="Paste Watchmode API key"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Regions (comma-separated)
              </label>
              <input
                type="text"
                value={apis.watchmode.regions}
                onChange={(e) =>
                  setApis({
                    ...apis,
                    watchmode: { ...apis.watchmode, regions: e.target.value.toUpperCase() },
                  })
                }
                placeholder="US"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs uppercase text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1a202b] pt-3.5">
            <span
              className={`text-xs ${
                testResults.watchmode
                  ? testResults.watchmode.ok
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                  : 'text-slate-500'
              }`}
            >
              {testResults.watchmode?.message ?? 'Uses /v1/releases/ endpoint'}
            </span>
            <button
              type="button"
              disabled={testingKey === 'watchmode'}
              onClick={() => runTest('watchmode', apis.watchmode)}
              className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1 font-mono text-xs text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
            >
              <Wifi className="h-3 w-3" />
              {testingKey === 'watchmode' ? 'Testing...' : 'Test Watchmode'}
            </button>
          </div>
        </section>

        {/* 4. Trakt */}
        <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
          <div className="flex items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
            <div className="flex items-start gap-2.5">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Trakt Anticipated Feeds</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Pulls most-anticipated upcoming movies and TV series ranked by Trakt watchlists.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={apis.trakt.enabled}
              ariaLabel="Toggle Trakt API"
              onChange={(checked) =>
                setApis({ ...apis, trakt: { ...apis.trakt, enabled: checked } })
              }
            />
          </div>

          <div className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Trakt Client ID
              </label>
              <input
                type="password"
                value={apis.trakt.clientId}
                onChange={(e) =>
                  setApis({ ...apis, trakt: { ...apis.trakt, clientId: e.target.value } })
                }
                placeholder="Paste Trakt Application Client ID"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1a202b] pt-3.5">
            <span
              className={`text-xs ${
                testResults.trakt
                  ? testResults.trakt.ok
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                  : 'text-slate-500'
              }`}
            >
              {testResults.trakt?.message ?? 'Queries /movies/anticipated & /shows/anticipated'}
            </span>
            <button
              type="button"
              disabled={testingKey === 'trakt'}
              onClick={() => runTest('trakt', apis.trakt)}
              className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1 font-mono text-xs text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
            >
              <Wifi className="h-3 w-3" />
              {testingKey === 'trakt' ? 'Testing...' : 'Test Trakt'}
            </button>
          </div>
        </section>

        {/* 5. Custom Phoenikz / MovieGasm JSON Endpoint */}
        <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
          <div className="flex items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
            <div className="flex items-start gap-2.5">
              <Clapperboard className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Phoenikz / MovieGasm Custom Feed
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Connect directly to your Phoenikz Media Center or custom MovieGasm JSON endpoint
                  for hero feeds, coming-soon slates, and trailers.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={apis.moviegasm.enabled}
              ariaLabel="Toggle Phoenikz / MovieGasm feed"
              onChange={(checked) =>
                setApis({ ...apis, moviegasm: { ...apis.moviegasm, enabled: checked } })
              }
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Feed Label</label>
              <input
                type="text"
                value={apis.moviegasm.name}
                onChange={(e) =>
                  setApis({ ...apis, moviegasm: { ...apis.moviegasm, name: e.target.value } })
                }
                placeholder="Phoenikz / MovieGasm Feed"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                API Key / Bearer Token (Optional)
              </label>
              <input
                type="password"
                value={apis.moviegasm.apiKey}
                onChange={(e) =>
                  setApis({ ...apis, moviegasm: { ...apis.moviegasm, apiKey: e.target.value } })
                }
                placeholder="Optional auth token"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-300">
                JSON Endpoint URL
              </label>
              <input
                type="text"
                value={apis.moviegasm.baseUrl}
                onChange={(e) =>
                  setApis({ ...apis, moviegasm: { ...apis.moviegasm, baseUrl: e.target.value } })
                }
                placeholder="http://your-phoenikz-host:port/api/upcoming"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1a202b] pt-3.5">
            <span
              className={`text-xs ${
                testResults.moviegasm
                  ? testResults.moviegasm.ok
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                  : 'text-slate-500'
              }`}
            >
              {testResults.moviegasm?.message ?? 'Accepts JSON arrays or { movies, shows, trailers }'}
            </span>
            <button
              type="button"
              disabled={testingKey === 'moviegasm'}
              onClick={() => runTest('moviegasm', apis.moviegasm)}
              className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1 font-mono text-xs text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
            >
              <Wifi className="h-3 w-3" />
              {testingKey === 'moviegasm' ? 'Testing...' : 'Test Feed'}
            </button>
          </div>
        </section>

        {/* 6. OMDb */}
        <section className="rounded-lg border border-[#1e2530] bg-[#0d1117] p-6">
          <div className="flex items-start justify-between gap-4 border-b border-[#1a202b] pb-4">
            <div className="flex items-start gap-2.5">
              <Film className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-100">OMDb / IMDb Metadata</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Optional IMDb &amp; Rotten Tomatoes ratings enrichment for movies and series.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={apis.omdb.enabled}
              ariaLabel="Toggle OMDb API"
              onChange={(checked) => setApis({ ...apis, omdb: { ...apis.omdb, enabled: checked } })}
            />
          </div>

          <div className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">OMDb API Key</label>
              <input
                type="password"
                value={apis.omdb.apiKey}
                onChange={(e) => setApis({ ...apis, omdb: { ...apis.omdb, apiKey: e.target.value } })}
                placeholder="Paste OMDb API key"
                className="w-full rounded border border-[#222a36] bg-[#090c11] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1a202b] pt-3.5">
            <span
              className={`text-xs ${
                testResults.omdb
                  ? testResults.omdb.ok
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                  : 'text-slate-500'
              }`}
            >
              {testResults.omdb?.message ?? 'Verifies IMDb title lookups on test'}
            </span>
            <button
              type="button"
              disabled={testingKey === 'omdb'}
              onClick={() => runTest('omdb', apis.omdb)}
              className="inline-flex items-center gap-1.5 rounded border border-[#222a36] bg-[#090c11] px-3 py-1 font-mono text-xs text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
            >
              <Wifi className="h-3 w-3" />
              {testingKey === 'omdb' ? 'Testing...' : 'Test OMDb'}
            </button>
          </div>
        </section>
      </div>
    </form>
  );
}
