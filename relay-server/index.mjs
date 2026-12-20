import crypto from 'node:crypto';
import http from 'node:http';
import { WebSocketServer } from 'ws';

/**
 * Lightweight self-hostable WebSocket relay for LinkExplorer.
 * All /api/* bearer token authentication and path permissions remain enforced end-to-end by the host PC/Phone.
 */
export function startRelayServer(port = Number(process.env.PORT || 47480)) {
  const hosts = new Map(); // deviceId -> ws
  const clients = new Map(); // socketId -> ws

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'linkexplorer-relay', connectedHosts: hosts.size }));
  });

  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    const socketId = crypto.randomUUID();
    clients.set(socketId, ws);
    let registeredDeviceId = null;

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      if (msg.type === 'register' && msg.deviceId) {
        registeredDeviceId = msg.deviceId;
        hosts.set(registeredDeviceId, ws);
        return;
      }

      if (msg.type === 'http-req' && msg.targetDeviceId) {
        const hostWs = hosts.get(msg.targetDeviceId);
        if (!hostWs || hostWs.readyState !== 1) {
          ws.send(
            JSON.stringify({
              type: 'http-res',
              reqId: msg.reqId,
              status: 503,
              headers: { 'content-type': 'application/json' },
              bodyBase64: Buffer.from(JSON.stringify({ error: 'Target device offline on relay' })).toString('base64')
            })
          );
          return;
        }
        hostWs.send(JSON.stringify({ ...msg, fromSocketId: socketId }));
        return;
      }

      if (msg.type === 'http-res' && msg.toSocketId) {
        const clientWs = clients.get(msg.toSocketId);
        if (clientWs && clientWs.readyState === 1) {
          clientWs.send(JSON.stringify(msg));
        }
      }
    });

    ws.on('close', () => {
      clients.delete(socketId);
      if (registeredDeviceId && hosts.get(registeredDeviceId) === ws) {
        hosts.delete(registeredDeviceId);
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(port, '0.0.0.0', () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        port: actualPort,
        close: () =>
          new Promise((resClose) => {
            wss.close(() => server.close(() => resClose()));
          })
      });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('index.mjs')) {
  const running = await startRelayServer();
  console.log(`LinkExplorer Relay listening on port ${running.port}`);
}
