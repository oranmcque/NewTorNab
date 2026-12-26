import type { NZBGetConfig } from './types.ts';
import { validateEndpointUrl } from './urlGuard.ts';

interface JsonRpcResponse<T> {
  version: string;
  result?: T;
  error?: { name: string; code: number; message: string };
}

export interface NZBGetGroup {
  NZBID: number;
  NZBName: string;
  Category: string;
  Status: string;
  FileSizeMB: number;
  RemainingSizeMB: number;
  DestDir: string;
}

export class NZBGetClient {
  private readonly config: NZBGetConfig;

  constructor(config: NZBGetConfig) {
    this.config = config;
  }

  private getRpcUrl(): string {
    const parsed = validateEndpointUrl(this.config.url, { allowLocalNetwork: true });
    const base = parsed.toString().replace(/\/+$/, '');
    return base.endsWith('/jsonrpc') ? base : `${base}/jsonrpc`;
  }

  private getAuthHeader(): string {
    const token = Buffer.from(`${this.config.username}:${this.config.password}`).toString('base64');
    return `Basic ${token}`;
  }

  private async rpc<T>(method: string, params: unknown[] = []): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);

    try {
      const response = await fetch(this.getRpcUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: this.getAuthHeader(),
        },
        body: JSON.stringify({ method, params }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`NZBGet HTTP ${response.status} ${response.statusText}`);
      }

      const data = (await response.json()) as JsonRpcResponse<T>;
      if (data.error) {
        throw new Error(`NZBGet RPC error: ${data.error.message}`);
      }
      return data.result as T;
    } finally {
      clearTimeout(timeout);
    }
  }

  async testConnection(): Promise<{ ok: boolean; version?: string; message: string }> {
    try {
      const version = await this.rpc<string>('version');
      return { ok: true, version, message: `Connected to NZBGet v${version}` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to reach NZBGet',
      };
    }
  }

  async appendNzb(
    nzbName: string,
    nzbUrl: string,
    category?: string
  ): Promise<{ nzbId: number }> {
    const cat = category || this.config.category || 'vault';
    const nzbId = await this.rpc<number>('append', [
      nzbName,
      nzbUrl,
      cat,
      0, // priority
      false, // addToTop
      false, // addPaused
      '', // dupeKey
      0, // dupeScore
      'SCORE', // dupeMode
      [], // ppParameters
    ]);

    if (!nzbId || nzbId <= 0) {
      throw new Error('NZBGet rejected the NZB append request.');
    }

    return { nzbId };
  }

  async listGroups(): Promise<NZBGetGroup[]> {
    return this.rpc<NZBGetGroup[]>('listgroups', [0]);
  }

  async removeNzb(nzbId: number): Promise<boolean> {
    return this.rpc<boolean>('editqueue', ['GroupFinalDelete', '', [nzbId]]);
  }
}
