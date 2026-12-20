import { execFile } from 'node:child_process';
import http, { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import type { RemotePhoneClient } from './remoteClient';
import type { FileEntry } from './types';

const execFileAsync = promisify(execFile);

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export class WebDavBridge {
  private server: http.Server | null = null;
  private mountedDrive: string | null = null;

  constructor(
    private readonly port: number,
    private readonly remote: RemotePhoneClient
  ) {}

  async start(): Promise<number> {
    if (this.server) return this.port;
    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.port, '127.0.0.1', () => resolve());
    });
    return this.port;
  }

  async stop(): Promise<void> {
    if (this.mountedDrive) {
      await this.unmountDrive().catch(() => {});
    }
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
  }

  getStatus(): { running: boolean; url: string; mountedDrive: string | null } {
    return {
      running: Boolean(this.server),
      url: `http://127.0.0.1:${this.port}`,
      mountedDrive: this.mountedDrive
    };
  }

  async mountDrive(preferredLetter = '*'): Promise<{ ok: boolean; drive?: string; message: string }> {
    if (process.platform !== 'win32') {
      return { ok: false, message: 'Windows drive mount is only supported on Windows.' };
    }
    if (!this.remote.getEndpoint()) {
      return { ok: false, message: 'Connect your phone first before mounting into Windows File Explorer.' };
    }
    await this.start();
    const targetUrl = `http://127.0.0.1:${this.port}`;
    try {
      const { stdout } = await execFileAsync('net', ['use', preferredLetter, targetUrl], { timeout: 6000 });
      const match = /Drive ([A-Z]:) is now connected/i.exec(stdout || '');
      this.mountedDrive = match ? match[1] : preferredLetter === '*' ? 'Network Drive' : preferredLetter;
      return {
        ok: true,
        drive: this.mountedDrive,
        message: `Mounted phone in Windows File Explorer (${this.mountedDrive})`
      };
    } catch (err) {
      const msg = (err as Error & { stderr?: string }).stderr || (err as Error).message;
      return {
        ok: false,
        message: `Windows WebClient service may be stopped (${msg.trim()}). Local WebDAV is still live at ${targetUrl}.`
      };
    }
  }

  async unmountDrive(): Promise<{ ok: boolean; message: string }> {
    if (!this.mountedDrive || this.mountedDrive === 'Network Drive') {
      this.mountedDrive = null;
      return { ok: true, message: 'Cleared drive reference.' };
    }
    try {
      await execFileAsync('net', ['use', this.mountedDrive, '/delete', '/y'], { timeout: 4000 });
    } catch {
      // Ignore if already unmounted.
    }
    this.mountedDrive = null;
    return { ok: true, message: 'Unmounted Windows Explorer drive.' };
  }

  private toRemotePath(urlPath: string): string {
    const decoded = decodeURIComponent(urlPath.split('?')[0] || '/');
    const clean = decoded.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!clean) return '/';
    return `/${clean}`;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method || 'GET';
    if (method === 'OPTIONS') {
      res.writeHead(200, {
        Allow: 'OPTIONS, GET, HEAD, PROPFIND, MKCOL, DELETE, MOVE',
        DAV: '1, 2',
        'MS-Author-Via': 'DAV'
      });
      res.end();
      return;
    }

    if (!this.remote.getEndpoint()) {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('No phone connected');
      return;
    }

    try {
      const remotePath = this.toRemotePath(req.url || '/');

      if (method === 'PROPFIND') {
        const depth = req.headers.depth === '0' ? 0 : 1;
        let responses = '';
        if (remotePath === '/') {
          responses += this.propResponse('/', {
            name: 'Phone',
            path: '/',
            isDir: true,
            size: 0,
            mtimeMs: Date.now(),
            ext: '',
            mimeCategory: 'folder',
            hidden: false
          });
          if (depth === 1) {
            const roots = await this.remote.getRoots();
            for (const r of roots) {
              const href = `/${encodeURIComponent(r.label)}/`;
              responses += this.propResponse(href, {
                name: r.label,
                path: r.path,
                isDir: true,
                size: 0,
                mtimeMs: Date.now(),
                ext: '',
                mimeCategory: 'folder',
                hidden: false
              });
            }
          }
        } else {
          const resolved = await this.resolveVirtualPath(remotePath);
          const listing = await this.remote.listDirectory(resolved);
          responses += this.propResponse(`${req.url || '/'}`, {
            name: path.posix.basename(resolved) || 'Folder',
            path: resolved,
            isDir: true,
            size: 0,
            mtimeMs: Date.now(),
            ext: '',
            mimeCategory: 'folder',
            hidden: false
          });
          if (depth === 1) {
            for (const entry of listing.entries) {
              const baseHref = (req.url || '/').replace(/\/+$/, '');
              const itemHref = `${baseHref}/${encodeURIComponent(entry.name)}${entry.isDir ? '/' : ''}`;
              responses += this.propResponse(itemHref, entry);
            }
          }
        }

        const xml =
          `<?xml version="1.0" encoding="utf-8"?>` +
          `<D:multistatus xmlns:D="DAV:">${responses}</D:multistatus>`;
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
        res.end(xml);
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        const resolved = await this.resolveVirtualPath(remotePath);
        const previewUrl = this.remote.getPreviewUrl(resolved);
        const upstream = await fetch(previewUrl);
        if (!upstream.ok) {
          res.writeHead(upstream.status);
          res.end();
          return;
        }
        const headers: Record<string, string> = {
          'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream'
        };
        const len = upstream.headers.get('content-length');
        if (len) headers['Content-Length'] = len;
        res.writeHead(200, headers);
        if (method === 'HEAD') {
          res.end();
          return;
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        res.end(buf);
        return;
      }

      if (method === 'MKCOL') {
        const resolved = await this.resolveVirtualPath(remotePath);
        await this.remote.mkdir(resolved);
        res.writeHead(201);
        res.end();
        return;
      }

      if (method === 'DELETE') {
        const resolved = await this.resolveVirtualPath(remotePath);
        await this.remote.deletePaths([resolved]);
        res.writeHead(204);
        res.end();
        return;
      }

      res.writeHead(405);
      res.end();
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end((err as Error).message);
    }
  }

  private async resolveVirtualPath(virtualPath: string): Promise<string> {
    const parts = virtualPath.replace(/^\/+/, '').split('/').filter(Boolean);
    if (parts.length === 0) return '/';
    const roots = await this.remote.getRoots();
    const matched = roots.find((r) => r.label === parts[0]) || roots[0];
    if (!matched) throw new Error('No storage roots available on phone');
    const rest = parts.slice(1).join('/');
    return rest ? `${matched.path.replace(/\/+$/, '')}/${rest}` : matched.path;
  }

  private propResponse(href: string, entry: FileEntry): string {
    const lastMod = new Date(entry.mtimeMs || Date.now()).toUTCString();
    const resType = entry.isDir ? '<D:collection/>' : '';
    const sizeXml = entry.isDir ? '' : `<D:getcontentlength>${entry.size}</D:getcontentlength>`;
    return (
      `<D:response>` +
      `<D:href>${escapeXml(href)}</D:href>` +
      `<D:propstat><D:prop>` +
      `<D:displayname>${escapeXml(entry.name)}</D:displayname>` +
      `<D:getlastmodified>${escapeXml(lastMod)}</D:getlastmodified>` +
      `<D:resourcetype>${resType}</D:resourcetype>` +
      `${sizeXml}` +
      `</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>` +
      `</D:response>`
    );
  }
}
