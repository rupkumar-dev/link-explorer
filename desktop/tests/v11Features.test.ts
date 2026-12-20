import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeDirectory } from '../electron/analyzer';
import { buildContextMenuCommand, extractSendToPhoneArgs } from '../electron/contextMenu';
import { extractOtpCode } from '../electron/otp';
import { RelayClientProxy, RelayHostBridge } from '../electron/relay';
import { ConfigStore } from '../electron/security';
import { LinkExplorerServer } from '../electron/server';
import { compareSemver } from '../electron/updater';
import { buildMagicPacket } from '../electron/wol';

describe('LinkExplorer v1.1 Features', () => {
  let tmpRoot: string;
  let sandboxDir: string;
  let server: LinkExplorerServer | null = null;
  let relayClose: (() => Promise<void>) | null = null;
  let relayHost: RelayHostBridge | null = null;
  let relayProxy: RelayClientProxy | null = null;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'linkexplorer-v11-'));
    sandboxDir = path.join(tmpRoot, 'files');
    await fsp.mkdir(sandboxDir, { recursive: true });
  });

  afterEach(async () => {
    await relayProxy?.close().catch(() => {});
    relayHost?.stop();
    await relayClose?.().catch(() => {});
    if (server) await server.stop().catch(() => {});
    relayProxy = null;
    relayHost = null;
    relayClose = null;
    server = null;
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('extracts OTP codes accurately and ignores non-OTP numbers & currency amounts', () => {
    expect(extractOtpCode('HDFC Bank', 'Your OTP for login is 482910. Valid for 5 mins.')).toBe('482910');
    expect(extractOtpCode('Auth', 'Use verification code: 7391 to confirm Rs. 1500 payment')).toBe('7391');
    expect(extractOtpCode('Bank Alert', 'Rs. 2500 debited for order')).toBeNull();
    expect(extractOtpCode('WhatsApp', 'Meet me at 2026 tomorrow at 5pm')).toBeNull();
  });

  it('analyzes storage categories, largest files, and exact SHA-256 duplicates', async () => {
    const sub = path.join(sandboxDir, 'Media');
    await fsp.mkdir(sub, { recursive: true });
    await fsp.writeFile(path.join(sandboxDir, 'photo1.jpg'), 'IDENTICAL-CONTENT-123');
    await fsp.writeFile(path.join(sub, 'photo1_copy.jpg'), 'IDENTICAL-CONTENT-123');
    await fsp.writeFile(path.join(sub, 'different_same_len.jpg'), 'DIFFERENT-CONTENT-999');
    await fsp.writeFile(path.join(sandboxDir, 'big.mp4'), 'A'.repeat(2048));

    const report = await analyzeDirectory(sandboxDir, {
      readOnly: false,
      allowFullDrives: false,
      allowedRoots: [sandboxDir],
      allowClipboard: true,
      allowRemotePower: false
    });

    expect(report.totalFiles).toBe(4);
    expect(report.largestFiles[0].name).toBe('big.mp4');
    expect(report.duplicateGroups).toHaveLength(1);
    expect(report.duplicateGroups[0].paths).toHaveLength(2);
    expect(report.categories.some((c) => c.category === 'image' && c.count === 3)).toBe(true);
    expect(report.categories.some((c) => c.category === 'video' && c.count === 1)).toBe(true);
  });

  it('builds valid 102-byte Wake-on-LAN magic packets, context menu commands, and compares semver', async () => {
    const packet = buildMagicPacket('AA:BB:CC:DD:EE:FF');
    expect(packet.length).toBe(102);
    expect(packet.subarray(0, 6).every((b) => b === 0xff)).toBe(true);
    expect(packet.subarray(6, 12).toString('hex')).toBe('aabbccddeeff');
    expect(() => buildMagicPacket('invalid')).toThrow(/Invalid MAC/i);

    expect(buildContextMenuCommand('C:\\App\\LinkExplorer.exe', null)).toBe(
      '"C:\\App\\LinkExplorer.exe" --send-to-phone "%1"'
    );
    const existingFile = path.join(sandboxDir, 'send.txt');
    await fsp.writeFile(existingFile, 'hi');
    expect(extractSendToPhoneArgs(['exe', '--send-to-phone', existingFile, '--send-to-phone', 'Z:\\no-such-file'])).toEqual([
      existingFile
    ]);

    expect(compareSemver('1.1.0', '1.0.0')).toBeGreaterThan(0);
    expect(compareSemver('v1.1.0', '1.1.0')).toBe(0);
  });

  it('forwards /api/fs/list, /api/fs/thumbnail, and /api/system/notification end-to-end through the WebSocket Relay', async () => {
    // Load relay-server module dynamically
    const { startRelayServer } = (await import('../../relay-server/index.mjs')) as {
      startRelayServer: (port: number) => Promise<{ port: number; close: () => Promise<void> }>;
    };
    const relay = await startRelayServer(0);
    relayClose = relay.close;

    const store = new ConfigStore(path.join(tmpRoot, 'cfg'));
    const port = 51000 + Math.floor(Math.random() * 5000);
    store.updateSettings({
      port,
      defaultPermissions: {
        readOnly: false,
        allowFullDrives: false,
        allowedRoots: [sandboxDir],
        allowClipboard: true,
        allowRemotePower: false
      }
    });
    const hostDeviceId = store.getSettings().deviceId;
    await fsp.writeFile(path.join(sandboxDir, 'sample.jpg'), 'FAKE-JPG');

    let receivedOtp: string | null = null;
    server = new LinkExplorerServer(store, {
      getClipboardText: async () => '',
      setClipboardText: async () => {},
      getActiveTransports: () => ['lan'],
      getLocalLanIp: () => '127.0.0.1',
      getThumbnailBuffer: async (p) => (p.endsWith('.jpg') ? Buffer.from('THUMB-JPEG') : null),
      onNotificationReceived: (n) => {
        receivedOtp = n.otpCode;
      }
    });
    await server.start();

    const session = await server.createPairingSession();
    const pairRes = await fetch(`http://127.0.0.1:${port}/api/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'phone-1', deviceName: 'Pixel', pin: session.pin })
    });
    const { token } = (await pairRes.json()) as { token: string };

    // Start Host Bridge & Client Proxy through Relay
    relayHost = new RelayHostBridge(hostDeviceId, port);
    relayHost.start(`ws://127.0.0.1:${relay.port}`);
    await new Promise((r) => setTimeout(r, 150));

    relayProxy = new RelayClientProxy();
    const proxyPort = await relayProxy.connect(`ws://127.0.0.1:${relay.port}`, hostDeviceId);
    const proxyBase = `http://127.0.0.1:${proxyPort}`;

    // Directory listing through Relay
    const listRes = await fetch(`${proxyBase}/api/fs/list?path=${encodeURIComponent(sandboxDir)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { entries: Array<{ name: string }> };
    expect(listJson.entries.map((e) => e.name)).toContain('sample.jpg');

    // Thumbnail endpoint through Relay
    const thumbRes = await fetch(`${proxyBase}/api/fs/thumbnail?path=${encodeURIComponent(path.join(sandboxDir, 'sample.jpg'))}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(thumbRes.status).toBe(200);
    expect(await thumbRes.text()).toBe('THUMB-JPEG');

    // Notification + OTP extraction through Relay
    const notifRes = await fetch(`${proxyBase}/api/system/notification`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ appName: 'Messages', title: 'Login OTP', text: 'Your code is 654321' })
    });
    expect(notifRes.status).toBe(200);
    expect(receivedOtp).toBe('654321');
  });
});
