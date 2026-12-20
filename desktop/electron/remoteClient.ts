import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { URL } from 'node:url';
import type { FileEntry, StorageRoot, SystemStats, TransferItem, TransportType } from './types';

export interface RemoteEndpoint {
  deviceId: string;
  deviceName: string;
  baseUrl: string;
  token: string;
  transport: TransportType;
}

export class RemotePhoneClient {
  private endpoint: RemoteEndpoint | null = null;
  private readonly transfers = new Map<string, TransferItem>();
  private readonly pausedOrCancelled = new Set<string>();
  private onTransferUpdate?: (items: TransferItem[]) => void;

  constructor(onTransferUpdate?: (items: TransferItem[]) => void) {
    this.onTransferUpdate = onTransferUpdate;
  }

  setEndpoint(endpoint: RemoteEndpoint | null): void {
    this.endpoint = endpoint;
  }

  getEndpoint(): RemoteEndpoint | null {
    return this.endpoint;
  }

  getTransfers(): TransferItem[] {
    return [...this.transfers.values()].reverse();
  }

  pauseTransfer(id: string): void {
    this.pausedOrCancelled.add(id);
    const t = this.transfers.get(id);
    if (t && t.status === 'running') {
      t.status = 'paused';
      this.emitTransfers();
    }
  }

  cancelTransfer(id: string): void {
    this.pausedOrCancelled.add(id);
    const t = this.transfers.get(id);
    if (t) {
      t.status = 'cancelled';
      this.emitTransfers();
    }
  }

  private emitTransfers(): void {
    this.onTransferUpdate?.(this.getTransfers());
  }

  private requireEndpoint(): RemoteEndpoint {
    if (!this.endpoint) {
      throw new Error('No phone connected. Connect via USB, LAN, or Manual IP first.');
    }
    return this.endpoint;
  }

  async ping(baseUrl: string): Promise<{
    deviceId: string;
    deviceName: string;
    platform: string;
    port: number;
  }> {
    const res = await fetch(`${baseUrl}/api/ping`);
    if (!res.ok) throw new Error(`Ping failed (${res.status})`);
    return (await res.json()) as { deviceId: string; deviceName: string; platform: string; port: number };
  }

  async pairUsbAuto(baseUrl: string, myDeviceId: string, myDeviceName: string): Promise<{
    token: string;
    serverDeviceId: string;
    serverDeviceName: string;
  }> {
    const res = await fetch(`${baseUrl}/api/pair/usb-auto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: myDeviceId,
        deviceName: myDeviceName,
        platform: 'windows'
      })
    });
    const data = (await res.json()) as { error?: string; token?: string; serverDeviceId?: string; serverDeviceName?: string };
    if (!res.ok || !data.token) {
      throw new Error(data.error || `USB auto-pair failed (${res.status})`);
    }
    return {
      token: data.token,
      serverDeviceId: data.serverDeviceId || '',
      serverDeviceName: data.serverDeviceName || 'Android Phone (USB)'
    };
  }

  async pairWithPin(baseUrl: string, myDeviceId: string, myDeviceName: string, pin: string): Promise<{
    token: string;
    serverDeviceId: string;
    serverDeviceName: string;
  }> {
    const res = await fetch(`${baseUrl}/api/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: myDeviceId,
        deviceName: myDeviceName,
        platform: 'windows',
        pin
      })
    });
    const data = (await res.json()) as { error?: string; token?: string; serverDeviceId?: string; serverDeviceName?: string };
    if (!res.ok || !data.token) {
      throw new Error(data.error || `Pairing failed (${res.status})`);
    }
    return {
      token: data.token,
      serverDeviceId: data.serverDeviceId || '',
      serverDeviceName: data.serverDeviceName || 'Android Phone'
    };
  }

  private async apiFetch<T>(apiPath: string, init: RequestInit = {}): Promise<T> {
    const ep = this.requireEndpoint();
    const res = await fetch(`${ep.baseUrl}${apiPath}`, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${ep.token}`
      }
    });
    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Remote error (${res.status})`);
    }
    return data;
  }

  async getRoots(): Promise<StorageRoot[]> {
    const data = await this.apiFetch<{ roots: StorageRoot[] }>('/api/roots');
    return data.roots;
  }

  async listDirectory(
    dirPath: string,
    options: { sort?: string; order?: string; showHidden?: boolean } = {}
  ): Promise<{ path: string; parentPath: string | null; entries: FileEntry[] }> {
    const qs = new URLSearchParams({
      path: dirPath,
      sort: options.sort || 'name',
      order: options.order || 'asc',
      showHidden: String(Boolean(options.showHidden))
    });
    return this.apiFetch(`/api/fs/list?${qs.toString()}`);
  }

  async searchDirectory(root: string, query: string): Promise<FileEntry[]> {
    const qs = new URLSearchParams({ root, query, limit: '120' });
    const res = await this.apiFetch<{ entries: FileEntry[] }>(`/api/fs/search?${qs.toString()}`);
    return res.entries;
  }

  async analyzeStorage(root: string): Promise<unknown> {
    const qs = new URLSearchParams({ root });
    return this.apiFetch(`/api/fs/analyze?${qs.toString()}`);
  }

  async mkdir(dirPath: string): Promise<void> {
    await this.apiFetch('/api/fs/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: dirPath })
    });
  }

  async rename(fromPath: string, toPath: string): Promise<void> {
    await this.apiFetch('/api/fs/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromPath, toPath })
    });
  }

  async copyOrMove(sources: string[], destDir: string, move = false): Promise<void> {
    await this.apiFetch('/api/fs/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources, destDir, move })
    });
  }

  async deletePaths(paths: string[]): Promise<void> {
    await this.apiFetch('/api/fs/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths })
    });
  }

  async getStats(): Promise<SystemStats> {
    return this.apiFetch('/api/system/stats');
  }

  async pushClipboard(text: string): Promise<void> {
    await this.apiFetch('/api/system/clipboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
  }

  getPreviewUrl(remotePath: string): string {
    const ep = this.requireEndpoint();
    const qs = new URLSearchParams({ path: remotePath, token: ep.token });
    return `${ep.baseUrl}/api/fs/download?${qs.toString()}`;
  }

  getThumbnailUrl(remotePath: string, size = 240): string {
    const ep = this.requireEndpoint();
    const qs = new URLSearchParams({ path: remotePath, size: String(size), token: ep.token });
    return `${ep.baseUrl}/api/fs/thumbnail?${qs.toString()}`;
  }

  getScreenStreamUrl(): string {
    const ep = this.requireEndpoint();
    return `${ep.baseUrl}/api/screen/stream?token=${encodeURIComponent(ep.token)}`;
  }

  getScreenFrameUrl(): string {
    const ep = this.requireEndpoint();
    return `${ep.baseUrl}/api/screen/frame?token=${encodeURIComponent(ep.token)}&t=${Date.now()}`;
  }

  getCameraStreamUrl(): string {
    const ep = this.requireEndpoint();
    return `${ep.baseUrl}/api/camera/stream?token=${encodeURIComponent(ep.token)}`;
  }

  getCameraFrameUrl(): string {
    const ep = this.requireEndpoint();
    return `${ep.baseUrl}/api/camera/frame?token=${encodeURIComponent(ep.token)}&t=${Date.now()}`;
  }

  async startCamera(front = false): Promise<void> {
    await this.apiFetch('/api/camera/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ front })
    });
  }

  async stopCamera(): Promise<void> {
    await this.apiFetch('/api/camera/stop', { method: 'POST' });
  }

  async downloadFile(
    remotePath: string,
    localDestDir: string,
    fileName: string,
    totalBytes: number,
    trackInQueue = true
  ): Promise<TransferItem> {
    const ep = this.requireEndpoint();
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await fsp.mkdir(localDestDir, { recursive: true });
    const destPath = path.join(localDestDir, path.basename(fileName));

    let offset = 0;
    if (fs.existsSync(destPath)) {
      const existing = await fsp.stat(destPath);
      if (existing.size > 0 && existing.size < totalBytes) {
        offset = existing.size;
      }
    }

    const item: TransferItem = {
      id,
      direction: 'download',
      fileName,
      sourcePath: remotePath,
      destPath,
      totalBytes,
      transferredBytes: offset,
      status: 'running',
      transport: ep.transport,
      speedBps: 0
    };
    if (trackInQueue) {
      this.transfers.set(id, item);
      this.emitTransfers();
    }

    try {
      const url = new URL(`${ep.baseUrl}/api/fs/download`);
      url.searchParams.set('path', remotePath);
      const client = url.protocol === 'https:' ? https : http;

      await new Promise<void>((resolve, reject) => {
        const req = client.request(
          url,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${ep.token}`,
              ...(offset > 0 ? { Range: `bytes=${offset}-` } : {})
            }
          },
          (res) => {
            if (res.statusCode !== 200 && res.statusCode !== 206) {
              reject(new Error(`Download failed (${res.statusCode})`));
              return;
            }
            const writeStream = fs.createWriteStream(destPath, {
              flags: offset > 0 && res.statusCode === 206 ? 'a' : 'w'
            });
            let lastTime = Date.now();
            let lastBytes = item.transferredBytes;

            res.on('data', (chunk: Buffer) => {
              if (this.pausedOrCancelled.has(id)) {
                req.destroy();
                writeStream.close();
                return;
              }
              item.transferredBytes += chunk.length;
              const now = Date.now();
              if (now - lastTime >= 350) {
                item.speedBps = Math.round(((item.transferredBytes - lastBytes) * 1000) / (now - lastTime));
                lastTime = now;
                lastBytes = item.transferredBytes;
                if (trackInQueue) this.emitTransfers();
              }
            });
            res.pipe(writeStream);
            writeStream.on('finish', resolve);
            writeStream.on('error', reject);
            res.on('error', reject);
          }
        );
        req.on('error', reject);
        req.end();
      });

      if (!this.pausedOrCancelled.has(id)) {
        item.status = 'completed';
        item.transferredBytes = Math.max(item.transferredBytes, totalBytes);
      }
    } catch (err) {
      if (!this.pausedOrCancelled.has(id)) {
        item.status = 'failed';
        item.error = (err as Error).message;
      }
    } finally {
      this.pausedOrCancelled.delete(id);
      if (trackInQueue) this.emitTransfers();
    }
    return item;
  }

  async uploadFile(localPath: string, remoteDestDir: string): Promise<TransferItem> {
    const ep = this.requireEndpoint();
    const stat = await fsp.stat(localPath);
    const fileName = path.basename(localPath);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const item: TransferItem = {
      id,
      direction: 'upload',
      fileName,
      sourcePath: localPath,
      destPath: `${remoteDestDir}/${fileName}`,
      totalBytes: stat.size,
      transferredBytes: 0,
      status: 'running',
      transport: ep.transport,
      speedBps: 0
    };
    this.transfers.set(id, item);
    this.emitTransfers();

    try {
      const url = new URL(`${ep.baseUrl}/api/fs/upload`);
      url.searchParams.set('destDir', remoteDestDir);
      url.searchParams.set('name', fileName);
      url.searchParams.set('offset', '0');

      const client = url.protocol === 'https:' ? https : http;
      await new Promise<void>((resolve, reject) => {
        const req = client.request(
          url,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${ep.token}`,
              'Content-Type': 'application/octet-stream',
              'Content-Length': stat.size
            }
          },
          (res) => {
            if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
              res.resume();
              res.on('end', resolve);
            } else {
              reject(new Error(`Upload failed (${res.statusCode})`));
            }
          }
        );

        const rs = fs.createReadStream(localPath);
        let lastTime = Date.now();
        let lastBytes = 0;

        rs.on('data', (chunk: string | Buffer) => {
          const byteLen = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
          if (this.pausedOrCancelled.has(id)) {
            rs.destroy();
            req.destroy();
            return;
          }
          item.transferredBytes += byteLen;
          const now = Date.now();
          if (now - lastTime >= 350) {
            item.speedBps = Math.round(((item.transferredBytes - lastBytes) * 1000) / (now - lastTime));
            lastTime = now;
            lastBytes = item.transferredBytes;
            this.emitTransfers();
          }
        });
        rs.on('error', reject);
        req.on('error', reject);
        rs.pipe(req);
      });

      if (!this.pausedOrCancelled.has(id)) {
        item.status = 'completed';
        item.transferredBytes = stat.size;
      }
    } catch (err) {
      if (!this.pausedOrCancelled.has(id)) {
        item.status = 'failed';
        item.error = (err as Error).message;
      }
    } finally {
      this.pausedOrCancelled.delete(id);
      this.emitTransfers();
    }
    return item;
  }
}
