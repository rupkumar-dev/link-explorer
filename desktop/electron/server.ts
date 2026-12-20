import { exec } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http, { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { URL } from 'node:url';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import { analyzeDirectory } from './analyzer';
import {
  computeSyncDiff,
  copyOrMoveEntries,
  deleteEntries,
  getMimeType,
  getStorageRoots,
  listDirectory,
  makeDirectory,
  renameEntry,
  searchDirectory,
  statEntry
} from './fsService';
import { extractOtpCode, type PhoneNotification } from './otp';
import { ConfigStore, generatePin, generateToken, resolveSafePath } from './security';
import type { PairedDevice, PairingSession, SystemStats, TransportType } from './types';
import { getPrimaryMacAddress } from './wol';

export interface ServerHooks {
  getClipboardText: () => Promise<string>;
  setClipboardText: (text: string) => Promise<void>;
  getActiveTransports: () => TransportType[];
  getLocalLanIp: () => string;
  getThumbnailBuffer?: (filePath: string, size: number) => Promise<Buffer | null>;
  trashItem?: (filePath: string) => Promise<void>;
  onRemoteClipboard?: (text: string, fromDevice: PairedDevice) => void;
  onNotificationReceived?: (notif: PhoneNotification, fromDevice: PairedDevice) => void;
  onDevicePaired?: (device: PairedDevice) => void;
}

export class LinkExplorerServer {
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private activeSession: PairingSession | null = null;
  private readonly wsClients = new Set<{ ws: WebSocket; device: PairedDevice }>();

  constructor(
    private readonly store: ConfigStore,
    private readonly hooks: ServerHooks
  ) {}

  async createPairingSession(): Promise<PairingSession> {
    const settings = this.store.getSettings();
    const pin = generatePin();
    const host = this.hooks.getLocalLanIp();
    const payloadObj = {
      protocol: 'linkexplorer-v1',
      deviceId: settings.deviceId,
      deviceName: settings.deviceName,
      host,
      port: settings.port,
      pin
    };
    const qrPayload = JSON.stringify(payloadObj);
    const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 240, margin: 1 });
    this.activeSession = {
      pin,
      deviceId: settings.deviceId,
      deviceName: settings.deviceName,
      port: settings.port,
      expiresAt: Date.now() + 5 * 60 * 1000,
      qrPayload,
      qrDataUrl
    };
    return this.activeSession;
  }

  getActivePairingSession(): PairingSession | null {
    if (this.activeSession && Date.now() > this.activeSession.expiresAt) {
      this.activeSession = null;
    }
    return this.activeSession;
  }

  async start(): Promise<number> {
    const settings = this.store.getSettings();
    if (this.server) return settings.port;

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    this.wss = new WebSocketServer({ noServer: true });
    this.server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url || '/', `http://127.0.0.1:${settings.port}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      const token = this.extractToken(req, url);
      const device = token ? this.store.findByToken(token) : undefined;
      if (!device) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss!.handleUpgrade(req, socket, head, (ws) => {
        const entry = { ws, device };
        this.wsClients.add(entry);
        ws.on('close', () => this.wsClients.delete(entry));
        ws.on('message', (raw) => {
          void this.handleWsMessage(entry, String(raw));
        });
        ws.send(JSON.stringify({ event: 'connected', payload: { deviceId: settings.deviceId } }));
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(settings.port, '0.0.0.0', () => resolve());
    });

    return settings.port;
  }

  async stop(): Promise<void> {
    for (const c of this.wsClients) {
      c.ws.close();
    }
    this.wsClients.clear();
    if (this.wss) {
      await new Promise<void>((resolve) => this.wss!.close(() => resolve()));
      this.wss = null;
    }
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
  }

  broadcast(event: string, payload: unknown): void {
    const msg = JSON.stringify({ event, payload, ts: Date.now() });
    for (const client of this.wsClients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(msg);
      }
    }
  }

  private async handleWsMessage(entry: { ws: WebSocket; device: PairedDevice }, raw: string): Promise<void> {
    try {
      const msg = JSON.parse(raw) as { event?: string; payload?: { text?: string } };
      if (msg.event === 'clipboard:update' && typeof msg.payload?.text === 'string' && entry.device.permissions.allowClipboard) {
        await this.hooks.setClipboardText(msg.payload.text);
        this.hooks.onRemoteClipboard?.(msg.payload.text, entry.device);
      }
    } catch {
      // Ignore malformed WS payloads.
    }
  }

  private extractToken(req: IncomingMessage, url: URL): string {
    const auth = req.headers.authorization;
    if (auth && auth.startsWith('Bearer ')) {
      return auth.slice(7).trim();
    }
    return url.searchParams.get('token') || '';
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const settings = this.store.getSettings();
    const url = new URL(req.url || '/', `http://127.0.0.1:${settings.port}`);

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (req.method === 'GET' && url.pathname === '/api/ping') {
        this.sendJson(res, 200, {
          protocol: 'linkexplorer-v1',
          deviceId: settings.deviceId,
          deviceName: settings.deviceName,
          platform: 'windows',
          port: settings.port,
          macAddress: getPrimaryMacAddress(),
          activeTransports: this.hooks.getActiveTransports()
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/pair/request') {
        const body = await this.readJsonBody<{
          deviceId: string;
          deviceName: string;
          platform?: 'android' | 'windows' | 'other';
          pin?: string;
        }>(req);

        const session = this.getActivePairingSession();
        if (!session) {
          this.sendJson(res, 403, { error: 'No active pairing session on PC. Generate a PIN/QR on PC first.' });
          return;
        }
        if (!body.pin || body.pin.trim() !== session.pin) {
          this.sendJson(res, 403, { error: 'Invalid pairing PIN' });
          return;
        }
        if (!body.deviceId || !body.deviceName) {
          this.sendJson(res, 400, { error: 'deviceId and deviceName are required' });
          return;
        }

        const token = generateToken();
        const paired: PairedDevice = {
          deviceId: body.deviceId,
          deviceName: body.deviceName,
          platform: body.platform || 'android',
          token,
          pairedAt: Date.now(),
          lastSeenAt: Date.now(),
          permissions: { ...settings.defaultPermissions }
        };
        this.store.upsertPairedDevice(paired);
        this.activeSession = null;
        this.hooks.onDevicePaired?.(paired);

        this.sendJson(res, 200, {
          token,
          serverDeviceId: settings.deviceId,
          serverDeviceName: settings.deviceName,
          permissions: paired.permissions
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/pair/usb-auto') {
        const remoteAddr = req.socket.remoteAddress || '';
        const isLoopback = remoteAddr === '127.0.0.1' || remoteAddr === '::1' || remoteAddr === '::ffff:127.0.0.1';
        if (!isLoopback) {
          this.sendJson(res, 403, { error: 'USB auto-pair requires local USB loopback tunnel' });
          return;
        }
        const body = await this.readJsonBody<{ deviceId?: string; deviceName?: string }>(req);
        const devId = body.deviceId?.trim() || 'usb-android';
        const existing = this.store.findById(devId);
        const token = existing?.token || generateToken();
        const paired: PairedDevice = {
          deviceId: devId,
          deviceName: body.deviceName?.trim() || 'Android Phone (USB)',
          platform: 'android',
          token,
          pairedAt: existing?.pairedAt || Date.now(),
          lastSeenAt: Date.now(),
          preferredTransport: 'usb',
          permissions: existing?.permissions || { ...settings.defaultPermissions }
        };
        this.store.upsertPairedDevice(paired);
        this.hooks.onDevicePaired?.(paired);
        this.sendJson(res, 200, {
          token,
          serverDeviceId: settings.deviceId,
          serverDeviceName: settings.deviceName,
          permissions: paired.permissions
        });
        return;
      }

      // Authenticated endpoints below
      const token = this.extractToken(req, url);
      const device = this.store.findByToken(token);
      if (!device) {
        this.sendJson(res, 401, { error: 'Unauthorized: invalid or missing pairing token' });
        return;
      }

      device.lastSeenAt = Date.now();
      const perms = device.permissions;

      if (req.method === 'GET' && url.pathname === '/api/roots') {
        this.sendJson(res, 200, { roots: getStorageRoots(perms) });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/fs/list') {
        const target = url.searchParams.get('path') || os.homedir();
        const sort = (url.searchParams.get('sort') as 'name' | 'size' | 'mtime' | 'type') || 'name';
        const order = (url.searchParams.get('order') as 'asc' | 'desc') || 'asc';
        const showHidden = url.searchParams.get('showHidden') === 'true';
        const result = await listDirectory(target, perms, { sort, order, showHidden });
        this.sendJson(res, 200, result);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/fs/search') {
        const root = url.searchParams.get('root') || os.homedir();
        const query = url.searchParams.get('query') || '';
        const limit = Math.min(Number(url.searchParams.get('limit') || 100), 300);
        const entries = await searchDirectory(root, query, perms, limit);
        this.sendJson(res, 200, { entries });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/fs/analyze') {
        const root = url.searchParams.get('root') || os.homedir();
        const report = await analyzeDirectory(root, perms);
        this.sendJson(res, 200, report);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/fs/stat') {
        const target = url.searchParams.get('path') || '';
        const includeHash = url.searchParams.get('hash') === 'true';
        const entry = await statEntry(target, perms, includeHash);
        this.sendJson(res, 200, entry);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/fs/thumbnail') {
        const target = resolveSafePath(url.searchParams.get('path') || '', perms);
        const size = Math.min(480, Math.max(64, Number(url.searchParams.get('size') || 240)));
        const thumb = await this.hooks.getThumbnailBuffer?.(target, size);
        if (!thumb) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': thumb.length,
          'Cache-Control': 'private, max-age=3600'
        });
        res.end(thumb);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/fs/download') {
        await this.handleDownload(req, res, url, perms);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/fs/upload') {
        await this.handleUpload(req, res, url, perms);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/fs/mkdir') {
        const body = await this.readJsonBody<{ path: string }>(req);
        const created = await makeDirectory(body.path, perms);
        this.broadcast('fs:changed', { path: path.dirname(created) });
        this.sendJson(res, 200, { path: created });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/fs/rename') {
        const body = await this.readJsonBody<{ fromPath: string; toPath: string }>(req);
        const renamed = await renameEntry(body.fromPath, body.toPath, perms);
        this.broadcast('fs:changed', { path: path.dirname(renamed) });
        this.sendJson(res, 200, { path: renamed });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/fs/copy') {
        const body = await this.readJsonBody<{ sources: string[]; destDir: string; move?: boolean }>(req);
        const created = await copyOrMoveEntries(body.sources || [], body.destDir, Boolean(body.move), perms);
        this.broadcast('fs:changed', { path: body.destDir });
        this.sendJson(res, 200, { created });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/fs/delete') {
        const body = await this.readJsonBody<{ paths: string[] }>(req);
        await deleteEntries(body.paths || [], perms, this.hooks.trashItem);
        this.broadcast('fs:changed', { paths: body.paths });
        this.sendJson(res, 200, { deleted: body.paths?.length || 0 });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/sync/diff') {
        const body = await this.readJsonBody<{
          rootPath: string;
          entries: Array<{ relPath: string; size: number; mtimeMs: number }>;
        }>(req);
        const diff = await computeSyncDiff(body.rootPath, body.entries || [], perms);
        this.sendJson(res, 200, diff);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/system/stats') {
        this.sendJson(res, 200, this.collectSystemStats());
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/system/clipboard') {
        if (!perms.allowClipboard) {
          this.sendJson(res, 403, { error: 'Clipboard access disabled for this device' });
          return;
        }
        const text = await this.hooks.getClipboardText();
        this.sendJson(res, 200, { text });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/system/clipboard') {
        if (!perms.allowClipboard) {
          this.sendJson(res, 403, { error: 'Clipboard access disabled for this device' });
          return;
        }
        const body = await this.readJsonBody<{ text: string }>(req);
        await this.hooks.setClipboardText(body.text || '');
        this.hooks.onRemoteClipboard?.(body.text || '', device);
        this.sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/system/power') {
        if (!perms.allowRemotePower) {
          this.sendJson(res, 403, { error: 'Remote power controls are disabled on this PC' });
          return;
        }
        const body = await this.readJsonBody<{ action: 'lock' | 'sleep' }>(req);
        await this.executePowerAction(body.action);
        this.sendJson(res, 200, { ok: true, action: body.action });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/system/notification') {
        const body = await this.readJsonBody<{
          appName?: string;
          title?: string;
          text?: string;
          otpCode?: string | null;
          timestamp?: number;
        }>(req);
        const title = String(body.title || '');
        const text = String(body.text || '');
        const otpCode = body.otpCode || extractOtpCode(title, text);
        const notif: PhoneNotification = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          appName: String(body.appName || device.deviceName || 'Phone'),
          title,
          text,
          otpCode,
          timestamp: body.timestamp || Date.now()
        };
        this.hooks.onNotificationReceived?.(notif, device);
        this.sendJson(res, 200, { ok: true, otpCode });
        return;
      }

      this.sendJson(res, 404, { error: 'Endpoint not found' });
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      this.sendJson(res, e.statusCode || 500, { error: e.message || 'Internal server error' });
    }
  }

  private async handleDownload(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    perms: PairedDevice['permissions']
  ): Promise<void> {
    const filePath = resolveSafePath(url.searchParams.get('path') || '', perms);
    const stat = await fsp.stat(filePath);
    if (stat.isDirectory()) {
      this.sendJson(res, 400, { error: 'Cannot download a directory directly' });
      return;
    }

    const total = stat.size;
    const mime = getMimeType(filePath);
    const range = req.headers.range;
    const fileName = encodeURIComponent(path.basename(filePath));

    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (!match) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      if (start >= total || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': mime,
        'Content-Disposition': `inline; filename*=UTF-8''${fileName}`
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': total,
      'Content-Type': mime,
      'Content-Disposition': `inline; filename*=UTF-8''${fileName}`
    });
    fs.createReadStream(filePath).pipe(res);
  }

  private async handleUpload(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    perms: PairedDevice['permissions']
  ): Promise<void> {
    if (perms.readOnly) {
      this.sendJson(res, 403, { error: 'Device permissions are read-only' });
      return;
    }

    const destDir = resolveSafePath(url.searchParams.get('destDir') || '', perms);
    const rawName = url.searchParams.get('name') || 'upload.bin';
    const safeName = path.basename(rawName).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
    if (!safeName) {
      this.sendJson(res, 400, { error: 'Invalid upload file name' });
      return;
    }

    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    await fsp.mkdir(destDir, { recursive: true });
    const targetPath = resolveSafePath(path.join(destDir, safeName), perms);

    if (offset === 0) {
      await fsp.writeFile(targetPath, Buffer.alloc(0));
    } else if (!fs.existsSync(targetPath)) {
      this.sendJson(res, 409, { error: 'Cannot resume upload: partial file not found', currentSize: 0 });
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const ws = fs.createWriteStream(targetPath, {
        flags: offset > 0 ? 'r+' : 'w',
        start: offset
      });
      req.pipe(ws);
      ws.on('finish', resolve);
      ws.on('error', reject);
      req.on('error', reject);
    });

    const stat = await fsp.stat(targetPath);
    this.broadcast('fs:changed', { path: destDir });
    this.sendJson(res, 200, { path: targetPath, size: stat.size });
  }

  private collectSystemStats(): SystemStats {
    const settings = this.store.getSettings();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      idle += cpu.times.idle;
      total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
    }
    const cpuPercent = total > 0 ? Math.round(((total - idle) / total) * 100) : 0;

    return {
      deviceName: settings.deviceName,
      platform: 'windows',
      cpuPercent,
      memoryUsedBytes: totalMem - freeMem,
      memoryTotalBytes: totalMem,
      uptimeSeconds: Math.round(os.uptime()),
      activeTransports: this.hooks.getActiveTransports()
    };
  }

  private executePowerAction(action: 'lock' | 'sleep'): Promise<void> {
    if (process.platform !== 'win32') {
      return Promise.resolve();
    }
    const cmd =
      action === 'lock'
        ? 'rundll32.exe user32.dll,LockWorkStation'
        : 'rundll32.exe powrprof.dll,SetSuspendState 0,1,0';
    return new Promise((resolve, reject) => {
      exec(cmd, (err) => (err ? reject(err) : resolve()));
    });
  }

  private readJsonBody<T>(req: IncomingMessage): Promise<T> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > 4 * 1024 * 1024) {
          reject(Object.assign(new Error('JSON payload too large'), { statusCode: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8') || '{}';
          resolve(JSON.parse(text) as T);
        } catch {
          reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
        }
      });
      req.on('error', reject);
    });
  }

  private sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  }
}
