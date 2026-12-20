import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, Notification, screen, shell, Tray } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeDirectory } from './analyzer';
import {
  extractSendToPhoneArgs,
  installContextMenu,
  isContextMenuInstalled,
  uninstallContextMenu
} from './contextMenu';
import { DragStagingManager, type StageEntryInput } from './dragStaging';
import type { PhoneNotification } from './otp';
import {
  copyOrMoveEntries,
  deleteEntries,
  getStorageRoots,
  listDirectory,
  makeDirectory,
  renameEntry,
  searchDirectory,
  statEntry
} from './fsService';
import { RemotePhoneClient } from './remoteClient';
import { RelayHostBridge } from './relay';
import {
  captureAdbScreenshot,
  launchScrcpyIfAvailable,
  sendAdbKey,
  sendAdbSwipe,
  sendAdbTap,
  sendAdbText
} from './screenBridge';
import { ConfigStore } from './security';
import { LinkExplorerServer } from './server';
import { TransportManager } from './transports';
import type { AppSettings, DiscoveredDevice, SyncRule, TransportType } from './types';
import { checkGithubReleaseUpdate } from './updater';
import { RealtimeSyncWatcher } from './watcher';
import { WebDavBridge } from './webdav';

let mainWindow: BrowserWindow | null = null;
let quickDropWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

let store: ConfigStore;
let server: LinkExplorerServer;
let transports: TransportManager;
let remoteClient: RemotePhoneClient;
let webdav: WebDavBridge;
let syncWatcher: RealtimeSyncWatcher;
let relayHost: RelayHostBridge;
const dragStaging = new DragStagingManager();
let lastClipboardText = '';
let suppressNextClipboardPush = false;
let clipboardTimer: NodeJS.Timeout | null = null;
const recentNotifications: PhoneNotification[] = [];

const TRANSPORT_PRIORITY: Record<TransportType, number> = {
  usb: 1,
  proximity: 2,
  wifi_direct: 3,
  lan: 4,
  bt_classic: 5,
  remote: 6
};

function notifyRenderer(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}

async function getLocalThumbnailBuffer(filePath: string, size = 240): Promise<Buffer | null> {
  try {
    const thumb = await nativeImage.createThumbnailFromPath(filePath, { width: size, height: size });
    if (!thumb.isEmpty()) return thumb.toJPEG(80);
  } catch {
    // Fall back for image formats if Shell thumbnail isn't cached.
  }
  try {
    const img = nativeImage.createFromPath(filePath);
    if (!img.isEmpty()) {
      return img.resize({ width: size }).toJPEG(80);
    }
  } catch {
    // Ignore non-image/unreadable files.
  }
  return null;
}

function getAppIcon() {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(process.resourcesPath || '', 'build', 'icon.png')
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    }
  }
  const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWUlEQVR4nGNgGAWjgP6ASV8//z9pGgY2GgZSA4kGjBrABg0Dg4GBgaGBgYGBhRQXEQsYGhgYGIi1gKgA5gIGBgYGJgYGBhYGBgYGLAaQ7AJiQ48aQAQAAO5SDk2v5oUAAAAASUVORK5CYII=';
  return nativeImage.createFromDataURL(`data:image/png;base64,${pngBase64}`);
}

function createTrayIcon() {
  return getAppIcon().resize({ width: 16, height: 16 });
}

async function uploadPathRecursive(localPath: string, remoteDestDir: string): Promise<void> {
  const st = await fsp.stat(localPath);
  if (st.isDirectory()) {
    const folderName = path.basename(localPath);
    const sep = remoteDestDir.includes('\\') ? '\\' : '/';
    const base = remoteDestDir.endsWith(sep) ? remoteDestDir : `${remoteDestDir}${sep}`;
    const targetRemoteDir = `${base}${folderName}`;
    await remoteClient.mkdir(targetRemoteDir);
    const children = await fsp.readdir(localPath);
    for (const child of children) {
      await uploadPathRecursive(path.join(localPath, child), targetRemoteDir);
    }
  } else {
    await remoteClient.uploadFile(localPath, remoteDestDir);
  }
}

async function downloadEntryRecursive(
  entry: { path: string; name: string; isDir?: boolean; size: number },
  localDestDir: string
): Promise<void> {
  if (entry.isDir) {
    const targetLocalDir = path.join(localDestDir, path.basename(entry.name));
    await fsp.mkdir(targetLocalDir, { recursive: true });
    const listing = await remoteClient.listDirectory(entry.path);
    for (const child of listing.entries) {
      await downloadEntryRecursive(child, targetLocalDir);
    }
  } else {
    await remoteClient.downloadFile(entry.path, localDestDir, entry.name, entry.size);
  }
}

async function tryAutoConnect(): Promise<void> {
  const settings = store.getSettings();
  if (!settings.autoMode) return;

  const discovered = transports.getDiscoveredDevices();
  const candidates = discovered.filter((d) => {
    if (settings.manualTransport && d.transport !== settings.manualTransport) return false;
    return d.transport === 'usb' || d.paired;
  });
  if (candidates.length === 0) return;

  const best = candidates[0];
  const current = remoteClient.getEndpoint();
  if (current) {
    const isSameDevice = current.deviceId === best.deviceId;
    const isBetterTransport = TRANSPORT_PRIORITY[best.transport] < TRANSPORT_PRIORITY[current.transport];
    if (isSameDevice && !isBetterTransport) return;
    if (!isSameDevice && TRANSPORT_PRIORITY[best.transport] >= TRANSPORT_PRIORITY[current.transport]) return;
  }

  const baseUrl = `http://${best.host}:${best.port}`;
  const stored = store.findById(best.deviceId);

  try {
    const ping = await remoteClient.ping(baseUrl);
    const pairedDevice = store.findById(ping.deviceId) || stored;
    if (pairedDevice) {
      remoteClient.setEndpoint({
        deviceId: ping.deviceId,
        deviceName: ping.deviceName,
        baseUrl,
        token: pairedDevice.token,
        transport: best.transport
      });
      notifyRenderer('app:stateChanged');
    } else if (best.transport === 'usb') {
      try {
        const res = await remoteClient.pairUsbAuto(baseUrl, settings.deviceId, settings.deviceName);
        const usbPaired = store.upsertPairedDevice({
          deviceId: res.serverDeviceId || ping.deviceId,
          deviceName: res.serverDeviceName || ping.deviceName,
          platform: 'android',
          token: res.token,
          pairedAt: Date.now(),
          lastSeenAt: Date.now(),
          lastEndpoint: baseUrl,
          preferredTransport: 'usb',
          permissions: { ...settings.defaultPermissions }
        });
        remoteClient.setEndpoint({
          deviceId: usbPaired.deviceId,
          deviceName: usbPaired.deviceName,
          baseUrl,
          token: usbPaired.token,
          transport: 'usb'
        });
        notifyRenderer('app:stateChanged');
      } catch {
        // USB auto-trust disabled on phone; user can connect with PIN.
      }
    }
  } catch {
    // Device may still be starting its server.
  }
}

async function connectDevice(device: DiscoveredDevice, pin?: string): Promise<{ ok: boolean; error?: string; needsPin?: boolean }> {
  const baseUrl = `http://${device.host}:${device.port}`;
  const settings = store.getSettings();
  try {
    const ping = await remoteClient.ping(baseUrl);
    let paired = store.findById(ping.deviceId);

    if (!paired || pin) {
      if (!pin) {
        return { ok: false, needsPin: true, error: 'Enter the 6-digit PIN shown on your phone to pair.' };
      }
      const res = await remoteClient.pairWithPin(baseUrl, settings.deviceId, settings.deviceName, pin);
      paired = store.upsertPairedDevice({
        deviceId: res.serverDeviceId || ping.deviceId,
        deviceName: res.serverDeviceName || ping.deviceName,
        platform: 'android',
        token: res.token,
        pairedAt: Date.now(),
        lastSeenAt: Date.now(),
        lastEndpoint: baseUrl,
        preferredTransport: device.transport,
        permissions: { ...settings.defaultPermissions }
      });
    }

    remoteClient.setEndpoint({
      deviceId: paired.deviceId,
      deviceName: paired.deviceName,
      baseUrl,
      token: paired.token,
      transport: device.transport
    });
    notifyRenderer('app:stateChanged');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

async function runSyncRule(rule: SyncRule): Promise<{ ok: boolean; summary: string }> {
  const ep = remoteClient.getEndpoint();
  if (!ep) {
    return { ok: false, summary: 'No phone connected' };
  }

  try {
    if (rule.sourceSide === 'local') {
      const files: Array<{ full: string; rel: string; size: number }> = [];
      async function walk(dir: string) {
        const entries = await fsp.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            await walk(full);
          } else {
            const st = await fsp.stat(full);
            files.push({ full, rel: path.relative(rule.sourcePath, full).replace(/\\/g, '/'), size: st.size });
          }
        }
      }
      await walk(rule.sourcePath);
      let uploaded = 0;
      for (const f of files) {
        const subDir = path.posix.dirname(f.rel);
        const targetDir = subDir === '.' ? rule.destPath : `${rule.destPath.replace(/\/+$/, '')}/${subDir}`;
        await remoteClient.uploadFile(f.full, targetDir);
        uploaded++;
      }
      return { ok: true, summary: `Synced ${uploaded} files to phone (${new Date().toLocaleTimeString()})` };
    } else {
      const listing = await remoteClient.listDirectory(rule.sourcePath);
      let downloaded = 0;
      for (const entry of listing.entries) {
        if (!entry.isDir) {
          await remoteClient.downloadFile(entry.path, rule.destPath, entry.name, entry.size);
          downloaded++;
        }
      }
      return { ok: true, summary: `Synced ${downloaded} files from phone (${new Date().toLocaleTimeString()})` };
    }
  } catch (err) {
    return { ok: false, summary: (err as Error).message };
  }
}

function registerIpcHandlers(): void {
  const localPerms = () => store.getSettings().defaultPermissions;

  ipcMain.handle('app:getState', () => {
    const settings = store.getSettings();
    return {
      settings,
      localIp: transports.getLocalLanIp(),
      pairedDevices: store.getPairedDevices(),
      discoveredDevices: transports.getDiscoveredDevices(),
      capabilities: transports.getTransportCapabilities(),
      hardware: transports.getHardwareStatus(),
      connectedRemote: remoteClient.getEndpoint(),
      webdav: webdav.getStatus(),
      transfers: remoteClient.getTransfers(),
      activePairing: server.getActivePairingSession()
    };
  });

  ipcMain.handle('app:updateSettings', (_e, patch: Partial<AppSettings>) => {
    const updated = store.updateSettings(patch);
    syncWatcher?.syncRules(updated.syncRules);
    if (relayHost) {
      if (updated.remoteRelayEnabled && updated.remoteRelayUrl) {
        relayHost.start(updated.remoteRelayUrl);
      } else {
        relayHost.stop();
      }
    }
    notifyRenderer('app:stateChanged');
    return updated;
  });

  ipcMain.handle('pair:createSession', async () => {
    const session = await server.createPairingSession();
    notifyRenderer('app:stateChanged');
    return session;
  });

  ipcMain.handle('pair:removeDevice', (_e, deviceId: string) => {
    store.removePairedDevice(deviceId);
    if (remoteClient.getEndpoint()?.deviceId === deviceId) {
      remoteClient.setEndpoint(null);
    }
    notifyRenderer('app:stateChanged');
  });

  ipcMain.handle('pair:updatePermissions', (_e, deviceId: string, patch: Record<string, unknown>) => {
    const updated = store.updateDevicePermissions(deviceId, patch);
    notifyRenderer('app:stateChanged');
    return updated;
  });

  ipcMain.handle('transport:rescan', async () => {
    await transports.probeHardware();
    await transports.scanUsbDevices();
    await tryAutoConnect();
    notifyRenderer('app:stateChanged');
    return {
      discovered: transports.getDiscoveredDevices(),
      capabilities: transports.getTransportCapabilities()
    };
  });

  ipcMain.handle('transport:connectDiscovered', async (_e, device: DiscoveredDevice, pin?: string) => {
    return connectDevice(device, pin);
  });

  ipcMain.handle(
    'transport:connectManual',
    async (_e, input: { host: string; port: number; pin?: string; transport?: TransportType }) => {
      const dummy: DiscoveredDevice = {
        deviceId: `manual-${input.host}:${input.port}`,
        deviceName: input.host,
        platform: 'android',
        host: input.host.trim(),
        port: Number(input.port) || 47471,
        transport: input.transport || 'lan',
        capabilities: ['manual'],
        paired: false,
        lastSeenAt: Date.now()
      };
      return connectDevice(dummy, input.pin);
    }
  );

  ipcMain.handle('transport:disconnect', () => {
    remoteClient.setEndpoint(null);
    notifyRenderer('app:stateChanged');
  });

  // Local FS
  ipcMain.handle('local:roots', () => getStorageRoots({ ...localPerms(), allowFullDrives: true }));
  ipcMain.handle('local:list', (_e, dirPath: string, opts?: Record<string, unknown>) =>
    listDirectory(dirPath || os.homedir(), { ...localPerms(), allowFullDrives: true }, opts)
  );
  ipcMain.handle('local:search', (_e, root: string, query: string) =>
    searchDirectory(root, query, { ...localPerms(), allowFullDrives: true })
  );
  ipcMain.handle('local:stat', (_e, targetPath: string, includeHash?: boolean) =>
    statEntry(targetPath, { ...localPerms(), allowFullDrives: true }, includeHash)
  );
  ipcMain.handle('local:mkdir', (_e, dirPath: string) =>
    makeDirectory(dirPath, { ...localPerms(), allowFullDrives: true, readOnly: false })
  );
  ipcMain.handle('local:rename', (_e, fromPath: string, toPath: string) =>
    renameEntry(fromPath, toPath, { ...localPerms(), allowFullDrives: true, readOnly: false })
  );
  ipcMain.handle('local:copy', (_e, sources: string[], destDir: string, move?: boolean) =>
    copyOrMoveEntries(sources, destDir, Boolean(move), { ...localPerms(), allowFullDrives: true, readOnly: false })
  );
  ipcMain.handle('local:delete', (_e, paths: string[]) =>
    deleteEntries(paths, { ...localPerms(), allowFullDrives: true, readOnly: false }, (p) => shell.trashItem(p))
  );
  ipcMain.handle('local:openOs', (_e, targetPath: string) => shell.openPath(targetPath));
  ipcMain.handle('local:thumbnail', async (_e, targetPath: string, size = 240) => {
    const buf = await getLocalThumbnailBuffer(targetPath, size);
    return buf ? `data:image/jpeg;base64,${buf.toString('base64')}` : null;
  });

  // Remote Phone FS
  ipcMain.handle('remote:roots', () => remoteClient.getRoots());
  ipcMain.handle('remote:list', (_e, dirPath: string, opts?: Record<string, unknown>) =>
    remoteClient.listDirectory(dirPath, opts)
  );
  ipcMain.handle('remote:search', (_e, root: string, query: string) => remoteClient.searchDirectory(root, query));
  ipcMain.handle('remote:mkdir', (_e, dirPath: string) => remoteClient.mkdir(dirPath));
  ipcMain.handle('remote:rename', (_e, fromPath: string, toPath: string) => remoteClient.rename(fromPath, toPath));
  ipcMain.handle('remote:copy', (_e, sources: string[], destDir: string, move?: boolean) =>
    remoteClient.copyOrMove(sources, destDir, move)
  );
  ipcMain.handle('remote:delete', (_e, paths: string[]) => remoteClient.deletePaths(paths));
  ipcMain.handle('remote:previewUrl', (_e, remotePath: string) => remoteClient.getPreviewUrl(remotePath));
  ipcMain.handle('remote:thumbnailUrl', (_e, remotePath: string, size = 240) =>
    remoteClient.getThumbnailUrl(remotePath, size)
  );
  ipcMain.handle('remote:stats', () => remoteClient.getStats());

  // Cross-device transfers (supports both files and folders recursively)
  ipcMain.handle('transfer:sendToPhone', async (_e, localPaths: string[], remoteDestDir: string) => {
    for (const p of localPaths) {
      await uploadPathRecursive(p, remoteDestDir);
    }
    return remoteClient.getTransfers();
  });
  ipcMain.handle(
    'transfer:downloadFromPhone',
    async (
      _e,
      remoteItems: Array<{ path: string; name: string; isDir?: boolean; size: number }>,
      localDestDir: string
    ) => {
      for (const r of remoteItems) {
        await downloadEntryRecursive(r, localDestDir);
      }
      return remoteClient.getTransfers();
    }
  );
  ipcMain.handle('drag:prestagePhone', async (_e, entries: StageEntryInput[]) => {
    if (!remoteClient.getEndpoint()) return { ready: false, localPaths: [] };
    return dragStaging.stageEntries(entries, remoteClient);
  });

  ipcMain.on('drag:getStagedSync', (event, entries: StageEntryInput[]) => {
    event.returnValue = dragStaging.getAlreadyStagedPaths(entries || []);
  });

  ipcMain.on('drag:startOs', (event, rawPaths: string[]) => {
    if (!Array.isArray(rawPaths) || rawPaths.length === 0) return;
    const validPaths = rawPaths.filter((p) => typeof p === 'string' && p.trim().length > 0 && fs.existsSync(p));
    if (validPaths.length === 0) return;
    try {
      event.sender.startDrag({
        file: validPaths[0],
        files: validPaths,
        icon: createTrayIcon()
      });
    } catch {
      // Ignore invalid drag payload errors.
    } finally {
      if (!event.sender.isDestroyed()) {
        event.sender.send('drag:osEnded');
      }
    }
  });
  ipcMain.handle('transfer:pause', (_e, id: string) => remoteClient.pauseTransfer(id));
  ipcMain.handle('transfer:cancel', (_e, id: string) => remoteClient.cancelTransfer(id));
  ipcMain.handle('transfer:list', () => remoteClient.getTransfers());

  // Continuity & WebDAV
  ipcMain.handle('continuity:getLocalClipboard', () => clipboard.readText());
  ipcMain.handle('continuity:getNotifications', () => recentNotifications);
  ipcMain.handle('continuity:clearNotifications', () => {
    recentNotifications.length = 0;
    notifyRenderer('continuity:notificationsUpdated', recentNotifications);
  });
  ipcMain.handle('continuity:pushClipboard', async (_e, text?: string) => {
    const value = typeof text === 'string' ? text : clipboard.readText();
    server.broadcast('clipboard:update', { text: value });
    if (remoteClient.getEndpoint()) {
      await remoteClient.pushClipboard(value).catch(() => {});
    }
    return value;
  });
  ipcMain.handle('sync:runRule', (_e, rule: SyncRule) => runSyncRule(rule));
  ipcMain.handle('webdav:mount', () => webdav.mountDrive());
  ipcMain.handle('webdav:unmount', () => webdav.unmountDrive());

  // Screen Mirror & Camera Webcam Bridge
  ipcMain.handle('mirror:adbScreenshot', async () => {
    const adb = transports.findAdbPath();
    if (!adb) return null;
    return captureAdbScreenshot(adb);
  });
  ipcMain.handle('mirror:adbTap', async (_e, x: number, y: number) => {
    const adb = transports.findAdbPath();
    if (adb) await sendAdbTap(adb, x, y);
  });
  ipcMain.handle('mirror:adbSwipe', async (_e, x1: number, y1: number, x2: number, y2: number) => {
    const adb = transports.findAdbPath();
    if (adb) await sendAdbSwipe(adb, x1, y1, x2, y2);
  });
  ipcMain.handle('mirror:adbKey', async (_e, keycode: number) => {
    const adb = transports.findAdbPath();
    if (adb) await sendAdbKey(adb, keycode);
  });
  ipcMain.handle('mirror:adbText', async (_e, text: string) => {
    const adb = transports.findAdbPath();
    if (adb) await sendAdbText(adb, text);
  });
  ipcMain.handle('mirror:launchScrcpy', () => launchScrcpyIfAvailable());
  ipcMain.handle('mirror:screenStreamUrl', () => remoteClient.getScreenStreamUrl());
  ipcMain.handle('mirror:cameraStreamUrl', () => remoteClient.getCameraStreamUrl());
  ipcMain.handle('mirror:startCamera', (_e, front: boolean) => remoteClient.startCamera(front));
  ipcMain.handle('mirror:stopCamera', () => remoteClient.stopCamera());
  ipcMain.handle('mirror:snapCamera', async () => {
    const frameUrl = remoteClient.getCameraFrameUrl();
    const res = await fetch(frameUrl);
    if (!res.ok) throw new Error(`Camera snapshot failed (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    const dlDir = path.join(os.homedir(), 'Downloads');
    await fsp.mkdir(dlDir, { recursive: true });
    const outFile = path.join(dlDir, `LinkExplorer-Cam-${Date.now()}.jpg`);
    await fsp.writeFile(outFile, buf);
    return outFile;
  });

  // Windows Context Menu & Floating Quick-Drop Pill
  ipcMain.handle('os:contextMenuStatus', () => isContextMenuInstalled());
  ipcMain.handle('os:installContextMenu', () =>
    installContextMenu(process.execPath, app.isPackaged ? null : app.getAppPath())
  );
  ipcMain.handle('os:uninstallContextMenu', () => uninstallContextMenu());
  ipcMain.handle('os:toggleQuickDrop', (_e, show?: boolean) => toggleQuickDropWindow(show));
  ipcMain.handle('os:isQuickDropOpen', () => Boolean(quickDropWindow && !quickDropWindow.isDestroyed() && quickDropWindow.isVisible()));
  ipcMain.handle('local:analyze', (_e, rootPath: string) =>
    analyzeDirectory(rootPath || os.homedir(), { ...localPerms(), allowFullDrives: true })
  );
  ipcMain.handle('remote:analyze', (_e, rootPath: string) => remoteClient.analyzeStorage(rootPath));
  ipcMain.handle('app:checkUpdate', () => checkGithubReleaseUpdate(app.getVersion()));
  ipcMain.handle('app:openExternal', (_e, targetUrl: string) => shell.openExternal(targetUrl));
}

async function handleSendToPhoneQueue(pathsToSend: string[]): Promise<void> {
  if (pathsToSend.length === 0) return;
  for (let i = 0; i < 16; i++) {
    if (remoteClient?.getEndpoint()) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const ep = remoteClient?.getEndpoint();
  if (!ep) {
    if (Notification.isSupported()) {
      new Notification({
        title: 'LinkExplorer — Phone Not Connected',
        body: 'Connect your phone via USB or Wi-Fi to send right-clicked files.'
      }).show();
    }
    return;
  }
  try {
    const roots = await remoteClient.getRoots();
    const dest = roots.find((r) => r.label === 'Downloads')?.path || roots[0]?.path || '/storage/emulated/0/Download';
    for (const p of pathsToSend) {
      await uploadPathRecursive(p, dest);
    }
    if (Notification.isSupported()) {
      new Notification({
        title: `Sent to ${ep.deviceName}`,
        body: `${pathsToSend.length} item(s) uploaded to ${dest}`
      }).show();
    }
  } catch (err) {
    if (Notification.isSupported()) {
      new Notification({
        title: 'LinkExplorer Send Failed',
        body: (err as Error).message
      }).show();
    }
  }
}

function toggleQuickDropWindow(forceShow?: boolean): boolean {
  if (quickDropWindow && !quickDropWindow.isDestroyed()) {
    const shouldShow = forceShow ?? !quickDropWindow.isVisible();
    if (shouldShow) quickDropWindow.show();
    else quickDropWindow.hide();
    return shouldShow;
  }
  if (forceShow === false) return false;

  const { workArea } = screen.getPrimaryDisplay();
  quickDropWindow = new BrowserWindow({
    width: 246,
    height: 76,
    x: workArea.x + workArea.width - 266,
    y: workArea.y + workArea.height - 96,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    transparent: false,
    backgroundColor: '#161D26',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const devUrl = process.env.LINKEXPLORER_DEV_URL;
  if (devUrl) {
    void quickDropWindow.loadURL(`${devUrl}#/quickdrop`);
  } else {
    void quickDropWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { hash: 'quickdrop' });
  }
  return true;
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'LinkExplorer — PC & Phone Unified File Explorer',
    icon: getAppIcon(),
    backgroundColor: '#0F1419',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const devUrl = process.env.LINKEXPLORER_DEV_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

function createTray(): void {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('LinkExplorer — PC ↔ Phone Bridge');
  const rebuildMenu = () => {
    const auto = store.getSettings().autoMode;
    const menu = Menu.buildFromTemplate([
      { label: 'Open LinkExplorer', click: () => mainWindow?.show() },
      { label: 'Toggle Floating Quick-Drop Pill', click: () => toggleQuickDropWindow() },
      {
        label: auto ? 'Pause Auto-Connect' : 'Resume Auto-Connect',
        click: () => {
          store.updateSettings({ autoMode: !auto });
          notifyRenderer('app:stateChanged');
          rebuildMenu();
        }
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ]);
    tray?.setContextMenu(menu);
  };
  rebuildMenu();
  tray.on('double-click', () => mainWindow?.show());
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const sendPaths = extractSendToPhoneArgs(argv);
    if (sendPaths.length > 0) {
      void handleSendToPhoneQueue(sendPaths);
    } else if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(async () => {
  store = new ConfigStore(path.join(app.getPath('userData'), 'LinkExplorer'));
  remoteClient = new RemotePhoneClient((items) => notifyRenderer('transfer:updated', items));
  transports = new TransportManager(store, () => {
    notifyRenderer('app:stateChanged');
    void tryAutoConnect();
  });

  server = new LinkExplorerServer(store, {
    getClipboardText: async () => clipboard.readText(),
    setClipboardText: async (text: string) => {
      suppressNextClipboardPush = true;
      lastClipboardText = text;
      clipboard.writeText(text);
    },
    getActiveTransports: () => {
      const ep = remoteClient.getEndpoint();
      return ep ? [ep.transport, 'lan'] : ['lan'];
    },
    getLocalLanIp: () => transports.getLocalLanIp(),
    getThumbnailBuffer: (filePath, size) => getLocalThumbnailBuffer(filePath, size),
    trashItem: (p) => shell.trashItem(p),
    onRemoteClipboard: (text, dev) => notifyRenderer('continuity:clipboardReceived', text, dev),
    onNotificationReceived: (notif) => {
      recentNotifications.unshift(notif);
      if (recentNotifications.length > 50) recentNotifications.length = 50;
      notifyRenderer('continuity:notificationsUpdated', [...recentNotifications]);

      const settings = store.getSettings();
      if (settings.autoOtpCopy && notif.otpCode) {
        suppressNextClipboardPush = true;
        lastClipboardText = notif.otpCode;
        clipboard.writeText(notif.otpCode);
        notifyRenderer('continuity:otpCopied', notif.otpCode, notif.appName);
      }
      if (settings.mirrorNotifications && Notification.isSupported()) {
        new Notification({
          title: `${notif.appName}: ${notif.title || 'Notification'}`,
          body: notif.otpCode ? `${notif.text} (OTP ${notif.otpCode} copied!)` : notif.text
        }).show();
      }
    },
    onDevicePaired: () => notifyRenderer('app:stateChanged')
  });

  webdav = new WebDavBridge(store.getSettings().webdavPort, remoteClient);
  syncWatcher = new RealtimeSyncWatcher(remoteClient, (rule, filePath) => {
    notifyRenderer('app:stateChanged');
    notifyRenderer('sync:instantUploaded', rule.name, path.basename(filePath));
  });
  syncWatcher.syncRules(store.getSettings().syncRules);

  const initSettings = store.getSettings();
  relayHost = new RelayHostBridge(initSettings.deviceId, initSettings.port);
  if (initSettings.remoteRelayEnabled && initSettings.remoteRelayUrl) {
    relayHost.start(initSettings.remoteRelayUrl);
  }

  await server.start();
  await transports.start();
  await webdav.start().catch(() => {});

  registerIpcHandlers();
  createTray();
  createWindow();

  const initialSendPaths = extractSendToPhoneArgs(process.argv);
  if (initialSendPaths.length > 0) {
    void handleSendToPhoneQueue(initialSendPaths);
  }

  lastClipboardText = clipboard.readText();
  clipboardTimer = setInterval(() => {
    if (!store.getSettings().autoClipboardSync) return;
    const current = clipboard.readText();
    if (current && current !== lastClipboardText) {
      lastClipboardText = current;
      if (suppressNextClipboardPush) {
        suppressNextClipboardPush = false;
        return;
      }
      server.broadcast('clipboard:update', { text: current });
      if (remoteClient.getEndpoint()) {
        void remoteClient.pushClipboard(current).catch(() => {});
      }
    }
  }, 1000);
});

app.on('before-quit', async () => {
  isQuitting = true;
  if (clipboardTimer) clearInterval(clipboardTimer);
  syncWatcher?.stopAll();
  relayHost?.stop();
  await dragStaging.cleanup().catch(() => {});
  await transports?.stop().catch(() => {});
  await webdav?.stop().catch(() => {});
  await server?.stop().catch(() => {});
});
