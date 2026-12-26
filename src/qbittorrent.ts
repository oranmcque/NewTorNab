import type { QBittorrentConfig } from './types.ts';
import { validateEndpointUrl } from './urlGuard.ts';

export interface QBittorrentInfo {
  hash: string;
  name: string;
  category: string;
  state: string;
  progress: number;
  ratio: number;
  seeding_time: number;
  size: number;
  save_path: string;
  content_path: string;
  dlspeed: number;
  upspeed: number;
  added_on: number;
}

export class QBittorrentClient {
  private readonly config: QBittorrentConfig;
  private sidCookie: string | null = null;

  constructor(config: QBittorrentConfig) {
    this.config = config;
  }

  private getBaseUrl(): string {
    const parsed = validateEndpointUrl(this.config.url, { allowLocalNetwork: true });
    return parsed.toString().replace(/\/+$/, '');
  }

  private extractSidCookie(headers: Headers): string | null {
    const setCookieHeader = headers.get('set-cookie');
    if (!setCookieHeader) return null;
    const match = /SID=([^;\s]+)/i.exec(setCookieHeader);
    return match ? `SID=${match[1]}` : null;
  }

  async login(): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);

    try {
      const form = new URLSearchParams();
      form.set('username', this.config.username);
      form.set('password', this.config.password);

      const res = await fetch(`${this.getBaseUrl()}/api/v2/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: controller.signal,
      });

      const body = (await res.text()).trim();
      if (!res.ok || body !== 'Ok.') {
        throw new Error(`qBittorrent authentication failed (${res.status}: ${body || 'Fails.'})`);
      }

      const cookie = this.extractSidCookie(res.headers);
      if (cookie) {
        this.sidCookie = cookie;
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  private async request(
    apiPath: string,
    init: RequestInit = {},
    allowRetryAuth = true
  ): Promise<Response> {
    if (!this.sidCookie) {
      await this.login();
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    try {
      const headers = new Headers(init.headers);
      if (this.sidCookie) {
        headers.set('Cookie', this.sidCookie);
      }

      const res = await fetch(`${this.getBaseUrl()}${apiPath}`, {
        ...init,
        headers,
        signal: controller.signal,
      });

      if (res.status === 403 && allowRetryAuth) {
        this.sidCookie = null;
        await this.login();
        return this.request(apiPath, init, false);
      }

      return res;
    } finally {
      clearTimeout(timeout);
    }
  }

  async testConnection(): Promise<{ ok: boolean; version?: string; message: string }> {
    try {
      const res = await this.request('/api/v2/app/version', { method: 'GET' });
      if (!res.ok) {
        return { ok: false, message: `HTTP ${res.status} ${res.statusText}` };
      }
      const version = (await res.text()).trim();
      return { ok: true, version, message: `Connected to qBittorrent ${version}` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to reach qBittorrent Web API',
      };
    }
  }

  async addTorrent(
    urlOrMagnet: string,
    savePath?: string,
    category?: string
  ): Promise<{ ok: boolean; infoHash?: string }> {
    const form = new URLSearchParams();
    form.set('urls', urlOrMagnet);
    if (savePath && savePath.trim().length > 0) {
      form.set('savepath', savePath.trim());
    }
    const targetCategory = category || this.config.category;
    if (targetCategory) {
      form.set('category', targetCategory);
    }

    const res = await this.request('/api/v2/torrents/add', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });

    const text = (await res.text()).trim();
    if (!res.ok || text === 'Fails.') {
      throw new Error(`qBittorrent addTorrent failed (${res.status}: ${text})`);
    }

    const hashMatch = /btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i.exec(urlOrMagnet);
    return {
      ok: true,
      infoHash: hashMatch ? hashMatch[1].toLowerCase() : undefined,
    };
  }

  async listTorrents(category?: string): Promise<QBittorrentInfo[]> {
    const params = new URLSearchParams();
    const targetCategory = category ?? this.config.category;
    if (targetCategory) {
      params.set('category', targetCategory);
    }

    const qs = params.toString();
    const res = await this.request(`/api/v2/torrents/info${qs ? `?${qs}` : ''}`, {
      method: 'GET',
    });

    if (!res.ok) {
      throw new Error(`qBittorrent listTorrents failed: HTTP ${res.status}`);
    }

    return (await res.json()) as QBittorrentInfo[];
  }

  async removeTorrent(hash: string, deleteFiles: boolean): Promise<void> {
    const cleanHash = hash.trim();
    if (!/^[a-fA-F0-9]{40}$/.test(cleanHash) && !/^[a-zA-Z0-9_-]{8,64}$/.test(cleanHash)) {
      throw new Error('Invalid torrent hash format.');
    }

    const form = new URLSearchParams();
    form.set('hashes', cleanHash);
    form.set('deleteFiles', deleteFiles ? 'true' : 'false');

    const res = await this.request('/api/v2/torrents/delete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });

    if (!res.ok) {
      throw new Error(`qBittorrent removeTorrent failed: HTTP ${res.status}`);
    }
  }
}
