import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DragStagingManager } from '../electron/dragStaging';
import { RemotePhoneClient } from '../electron/remoteClient';
import { ConfigStore } from '../electron/security';
import { LinkExplorerServer } from '../electron/server';

describe('DragStagingManager (Phone -> Windows OS Drag-Out)', () => {
  let tmpRoot: string;
  let phoneDir: string;
  let stageDir: string;
  let server: LinkExplorerServer | null = null;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'linkexplorer-stage-test-'));
    phoneDir = path.join(tmpRoot, 'phone');
    stageDir = path.join(tmpRoot, 'staging');
    await fsp.mkdir(path.join(phoneDir, 'Album'), { recursive: true });
    await fsp.writeFile(path.join(phoneDir, 'photo.jpg'), 'JPGDATA-123');
    await fsp.writeFile(path.join(phoneDir, 'Album', 'note.txt'), 'Album-Note');
  });

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('stages Phone files and folders silently, serves synchronous cache hits, and enforces size cap', async () => {
    const store = new ConfigStore(path.join(tmpRoot, 'cfg'));
    const port = 50000 + Math.floor(Math.random() * 8000);
    store.updateSettings({
      port,
      defaultPermissions: {
        readOnly: false,
        allowFullDrives: false,
        allowedRoots: [phoneDir],
        allowClipboard: true,
        allowRemotePower: false
      }
    });

    server = new LinkExplorerServer(store, {
      getClipboardText: async () => '',
      setClipboardText: async () => {},
      getActiveTransports: () => ['lan'],
      getLocalLanIp: () => '127.0.0.1'
    });
    await server.start();

    const baseUrl = `http://127.0.0.1:${port}`;
    const session = await server.createPairingSession();
    const pairRes = await fetch(`${baseUrl}/api/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'pc-1', deviceName: 'PC', pin: session.pin })
    });
    const { token } = (await pairRes.json()) as { token: string };

    const client = new RemotePhoneClient();
    client.setEndpoint({
      deviceId: 'phone-1',
      deviceName: 'Phone',
      baseUrl,
      token,
      transport: 'usb'
    });

    const staging = new DragStagingManager(stageDir);

    // Reject oversized selection > 100MB immediately
    const bigRes = await staging.stageEntries(
      [{ path: 'huge.mkv', name: 'huge.mkv', isDir: false, size: 150 * 1024 * 1024 }],
      client
    );
    expect(bigRes.ready).toBe(false);
    expect(bigRes.skippedReason).toMatch(/100 MB/i);

    // Stage single file + folder silently (must NOT pollute Transfer Queue)
    const items = [
      { path: path.join(phoneDir, 'photo.jpg'), name: 'photo.jpg', isDir: false, size: 11, mtimeMs: 1000 },
      { path: path.join(phoneDir, 'Album'), name: 'Album', isDir: true, size: 0, mtimeMs: 2000 }
    ];
    expect(staging.getAlreadyStagedPaths(items)).toBeNull();

    const res = await staging.stageEntries(items, client);
    expect(res.ready).toBe(true);
    expect(res.localPaths).toHaveLength(2);
    expect(await fsp.readFile(res.localPaths[0], 'utf8')).toBe('JPGDATA-123');
    expect(await fsp.readFile(path.join(res.localPaths[1], 'note.txt'), 'utf8')).toBe('Album-Note');
    expect(client.getTransfers()).toHaveLength(0);

    // Synchronous cache hit check
    const syncPaths = staging.getAlreadyStagedPaths(items);
    expect(syncPaths).toEqual(res.localPaths);

    await staging.cleanup();
    expect(fs.existsSync(stageDir)).toBe(false);
  });
});
