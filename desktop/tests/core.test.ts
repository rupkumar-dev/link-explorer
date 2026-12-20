import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  computeSyncDiff,
  copyOrMoveEntries,
  deleteEntries,
  listDirectory,
  makeDirectory,
  renameEntry,
  searchDirectory
} from '../electron/fsService';
import { ConfigStore, resolveSafePath } from '../electron/security';
import { LinkExplorerServer } from '../electron/server';

describe('LinkExplorer Desktop Core', () => {
  let tmpRoot: string;
  let configDir: string;
  let sandboxDir: string;
  let server: LinkExplorerServer | null = null;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'linkexplorer-test-'));
    configDir = path.join(tmpRoot, 'config');
    sandboxDir = path.join(tmpRoot, 'files');
    await fsp.mkdir(sandboxDir, { recursive: true });
  });

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('enforces allowed roots and rejects path traversal & UNC paths', () => {
    const perms = {
      readOnly: false,
      allowFullDrives: false,
      allowedRoots: [sandboxDir],
      allowClipboard: true,
      allowRemotePower: false
    };

    const okPath = resolveSafePath(path.join(sandboxDir, 'sub', 'a.txt'), perms);
    expect(okPath.toLowerCase()).toContain(sandboxDir.toLowerCase());

    expect(() => resolveSafePath(path.join(sandboxDir, '..', 'outside.txt'), perms)).toThrow(/outside allowed roots/i);
    expect(() => resolveSafePath('\\\\evil-server\\share\\file.txt', perms)).toThrow(/UNC/i);
    expect(() => resolveSafePath('bad\0path', perms)).toThrow(/Invalid path/i);
  });

  it('performs file listing, search, copy, rename, delete, and sync diff', async () => {
    const perms = {
      readOnly: false,
      allowFullDrives: false,
      allowedRoots: [sandboxDir],
      allowClipboard: true,
      allowRemotePower: false
    };

    const sub = await makeDirectory(path.join(sandboxDir, 'Docs'), perms);
    const fileA = path.join(sub, 'hello.txt');
    await fsp.writeFile(fileA, 'Hello LinkExplorer!');

    const list = await listDirectory(sandboxDir, perms);
    expect(list.entries.map((e) => e.name)).toContain('Docs');

    const searchRes = await searchDirectory(sandboxDir, 'hello', perms);
    expect(searchRes).toHaveLength(1);
    expect(searchRes[0].name).toBe('hello.txt');

    const copyDir = await makeDirectory(path.join(sandboxDir, 'Backup'), perms);
    await copyOrMoveEntries([fileA], copyDir, false, perms);
    const copied = path.join(copyDir, 'hello.txt');
    expect(await fsp.readFile(copied, 'utf8')).toBe('Hello LinkExplorer!');

    const renamed = await renameEntry(copied, path.join(copyDir, 'renamed.txt'), perms);
    expect(path.basename(renamed)).toBe('renamed.txt');

    const diff = await computeSyncDiff(
      copyDir,
      [{ relPath: 'remote-only.txt', size: 12, mtimeMs: Date.now() }],
      perms
    );
    expect(diff.missingLocally).toEqual(['remote-only.txt']);
    expect(diff.newerLocally.map((x) => x.relPath)).toEqual(['renamed.txt']);

    await deleteEntries([renamed], perms);
    const afterDel = await listDirectory(copyDir, perms);
    expect(afterDel.entries).toHaveLength(0);
  });

  it('pairs via PIN, enforces auth, streams Range downloads, uploads files, and emits WS events', async () => {
    const store = new ConfigStore(configDir);
    const port = 49152 + Math.floor(Math.random() * 10000);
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

    let clipValue = 'initial';
    server = new LinkExplorerServer(store, {
      getClipboardText: async () => clipValue,
      setClipboardText: async (text) => {
        clipValue = text;
      },
      getActiveTransports: () => ['lan'],
      getLocalLanIp: () => '127.0.0.1'
    });
    await server.start();

    const baseUrl = `http://127.0.0.1:${port}`;
    const pingRes = await fetch(`${baseUrl}/api/ping`);
    expect(pingRes.status).toBe(200);

    // Unauthenticated listing must fail with 401
    const unauth = await fetch(`${baseUrl}/api/fs/list?path=${encodeURIComponent(sandboxDir)}`);
    expect(unauth.status).toBe(401);

    // Generate pairing session and verify bad PIN rejection
    const session = await server.createPairingSession();
    const badPair = await fetch(`${baseUrl}/api/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'phone-1', deviceName: 'Pixel', pin: '000000' })
    });
    expect(badPair.status).toBe(403);

    // Valid pairing
    const goodPair = await fetch(`${baseUrl}/api/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'phone-1', deviceName: 'Pixel', pin: session.pin })
    });
    expect(goodPair.status).toBe(200);
    const { token } = (await goodPair.json()) as { token: string };
    expect(token.length).toBeGreaterThan(20);

    // Upload file via stream
    const uploadRes = await fetch(
      `${baseUrl}/api/fs/upload?destDir=${encodeURIComponent(sandboxDir)}&name=sample.txt&offset=0`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: '0123456789ABCDEF'
      }
    );
    expect(uploadRes.status).toBe(200);

    // Range download check
    const uploadedPath = path.join(sandboxDir, 'sample.txt');
    const rangeRes = await fetch(`${baseUrl}/api/fs/download?path=${encodeURIComponent(uploadedPath)}`, {
      headers: { Authorization: `Bearer ${token}`, Range: 'bytes=4-9' }
    });
    expect(rangeRes.status).toBe(206);
    expect(await rangeRes.text()).toBe('456789');

    // Clipboard & Power permission guard
    const powerDenied = await fetch(`${baseUrl}/api/system/power`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'lock' })
    });
    expect(powerDenied.status).toBe(403);

    // WebSocket clipboard update
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => {
        ws.send(JSON.stringify({ event: 'clipboard:update', payload: { text: 'from-phone' } }));
        setTimeout(resolve, 120);
      });
      ws.on('error', reject);
    });
    ws.close();
    expect(clipValue).toBe('from-phone');
  });
});
