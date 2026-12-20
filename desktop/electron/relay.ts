import http from 'node:http';
import { WebSocket } from 'ws';

interface RelayHttpRequestFrame {
  type: 'http-req';
  reqId: string;
  targetDeviceId?: string;
  fromSocketId?: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  bodyBase64?: string;
}

interface RelayHttpResponseFrame {
  type: 'http-res';
  reqId: string;
  toSocketId?: string;
  status: number;
  headers: Record<string, string>;
  bodyBase64: string;
}

/**
 * Connects this PC's local LinkExplorerServer to a remote WebSocket Relay
 * so paired devices on 4G/5G can securely tunnel authenticated /api/* calls.
 */
export class RelayHostBridge {
  private ws: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly deviceId: string,
    private readonly localPort: number
  ) {}

  start(relayUrl: string): void {
    this.stop();
    if (!relayUrl.trim()) return;
    this.stopped = false;
    this.connect(relayUrl.trim());
  }

  private connect(relayUrl: string): void {
    if (this.stopped) return;
    try {
      const ws = new WebSocket(relayUrl);
      this.ws = ws;
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'register', deviceId: this.deviceId }));
      });
      ws.on('message', (raw) => {
        void this.handleMessage(ws, String(raw));
      });
      ws.on('close', () => {
        if (!this.stopped) {
          this.reconnectTimer = setTimeout(() => this.connect(relayUrl), 5000);
        }
      });
      ws.on('error', () => {
        ws.close();
      });
    } catch {
      if (!this.stopped) {
        this.reconnectTimer = setTimeout(() => this.connect(relayUrl), 5000);
      }
    }
  }

  private async handleMessage(ws: WebSocket, raw: string): Promise<void> {
    let frame: RelayHttpRequestFrame;
    try {
      frame = JSON.parse(raw) as RelayHttpRequestFrame;
    } catch {
      return;
    }
    if (frame.type !== 'http-req') return;

    try {
      const targetUrl = `http://127.0.0.1:${this.localPort}${frame.path}`;
      const body = frame.bodyBase64 ? Buffer.from(frame.bodyBase64, 'base64') : undefined;
      const upstream = await fetch(targetUrl, {
        method: frame.method || 'GET',
        headers: frame.headers || {},
        body: frame.method === 'GET' || frame.method === 'HEAD' ? undefined : body
      });
      const buf = Buffer.from(await upstream.arrayBuffer());
      const headers: Record<string, string> = {};
      upstream.headers.forEach((v, k) => {
        if (k.toLowerCase() !== 'transfer-encoding') headers[k] = v;
      });
      const resp: RelayHttpResponseFrame = {
        type: 'http-res',
        reqId: frame.reqId,
        toSocketId: frame.fromSocketId,
        status: upstream.status,
        headers,
        bodyBase64: buf.toString('base64')
      };
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(resp));
      }
    } catch (err) {
      const resp: RelayHttpResponseFrame = {
        type: 'http-res',
        reqId: frame.reqId,
        toSocketId: frame.fromSocketId,
        status: 502,
        headers: { 'content-type': 'application/json' },
        bodyBase64: Buffer.from(JSON.stringify({ error: (err as Error).message })).toString('base64')
      };
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(resp));
      }
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

/**
 * Local loopback HTTP proxy that tunnels requests over a Relay WebSocket to a remote deviceId.
 */
export class RelayClientProxy {
  private server: http.Server | null = null;
  private ws: WebSocket | null = null;
  private readonly pending = new Map<string, (res: RelayHttpResponseFrame) => void>();
  private port = 0;

  async connect(relayUrl: string, targetDeviceId: string): Promise<number> {
    await this.close();

    this.ws = new WebSocket(relayUrl);
    await new Promise<void>((resolve, reject) => {
      this.ws!.once('open', () => resolve());
      this.ws!.once('error', reject);
    });

    this.ws.on('message', (raw) => {
      try {
        const frame = JSON.parse(String(raw)) as RelayHttpResponseFrame;
        if (frame.type === 'http-res') {
          const cb = this.pending.get(frame.reqId);
          if (cb) {
            this.pending.delete(frame.reqId);
            cb(frame);
          }
        }
      } catch {
        // Ignore malformed frames.
      }
    });

    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          res.writeHead(502);
          res.end('Relay disconnected');
          return;
        }
        const reqId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === 'string' && k.toLowerCase() !== 'host') headers[k] = v;
        }
        const timer = setTimeout(() => {
          this.pending.delete(reqId);
          res.writeHead(504);
          res.end('Relay timeout');
        }, 25000);

        this.pending.set(reqId, (respFrame) => {
          clearTimeout(timer);
          res.writeHead(respFrame.status, respFrame.headers);
          res.end(Buffer.from(respFrame.bodyBase64 || '', 'base64'));
        });

        const payload: RelayHttpRequestFrame = {
          type: 'http-req',
          reqId,
          targetDeviceId,
          method: req.method || 'GET',
          path: req.url || '/',
          headers,
          bodyBase64: chunks.length > 0 ? Buffer.concat(chunks).toString('base64') : undefined
        };
        this.ws.send(JSON.stringify(payload));
      });
    });

    await new Promise<void>((resolve) => {
      this.server!.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = this.server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : 0;
    return this.port;
  }

  async close(): Promise<void> {
    this.pending.clear();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
    this.port = 0;
  }
}
