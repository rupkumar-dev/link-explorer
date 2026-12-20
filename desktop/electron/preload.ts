import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AppSettings,
  DiscoveredDevice,
  PairedDevice,
  PairingSession,
  SyncRule,
  TransferItem,
  TransportCapability,
  TransportType
} from './types';

export interface ConnectManualInput {
  host: string;
  port: number;
  pin?: string;
  transport?: TransportType;
}

const api = {
  // App & Settings
  getState: () => ipcRenderer.invoke('app:getState'),
  updateSettings: (patch: Partial<AppSettings>) => ipcRenderer.invoke('app:updateSettings', patch),
  createPairingSession: (): Promise<PairingSession> => ipcRenderer.invoke('pair:createSession'),
  removePairedDevice: (deviceId: string) => ipcRenderer.invoke('pair:removeDevice', deviceId),
  updateDevicePermissions: (deviceId: string, patch: Record<string, unknown>) =>
    ipcRenderer.invoke('pair:updatePermissions', deviceId, patch),

  // Discovery & Connections
  rescanTransports: (): Promise<{
    discovered: DiscoveredDevice[];
    capabilities: TransportCapability[];
  }> => ipcRenderer.invoke('transport:rescan'),
  connectDiscovered: (device: DiscoveredDevice, pin?: string) =>
    ipcRenderer.invoke('transport:connectDiscovered', device, pin),
  connectManual: (input: ConnectManualInput) => ipcRenderer.invoke('transport:connectManual', input),
  disconnectRemote: () => ipcRenderer.invoke('transport:disconnect'),

  // Local PC File System
  localRoots: () => ipcRenderer.invoke('local:roots'),
  localList: (dirPath: string, opts?: Record<string, unknown>) =>
    ipcRenderer.invoke('local:list', dirPath, opts),
  localSearch: (root: string, query: string) => ipcRenderer.invoke('local:search', root, query),
  localStat: (targetPath: string, includeHash?: boolean) =>
    ipcRenderer.invoke('local:stat', targetPath, includeHash),
  localMkdir: (dirPath: string) => ipcRenderer.invoke('local:mkdir', dirPath),
  localRename: (fromPath: string, toPath: string) => ipcRenderer.invoke('local:rename', fromPath, toPath),
  localCopy: (sources: string[], destDir: string, move?: boolean) =>
    ipcRenderer.invoke('local:copy', sources, destDir, move),
  localDelete: (paths: string[]) => ipcRenderer.invoke('local:delete', paths),
  localOpenInOs: (targetPath: string) => ipcRenderer.invoke('local:openOs', targetPath),

  // Remote Phone File System
  remoteRoots: () => ipcRenderer.invoke('remote:roots'),
  remoteList: (dirPath: string, opts?: Record<string, unknown>) =>
    ipcRenderer.invoke('remote:list', dirPath, opts),
  remoteSearch: (root: string, query: string) => ipcRenderer.invoke('remote:search', root, query),
  remoteMkdir: (dirPath: string) => ipcRenderer.invoke('remote:mkdir', dirPath),
  remoteRename: (fromPath: string, toPath: string) => ipcRenderer.invoke('remote:rename', fromPath, toPath),
  remoteCopy: (sources: string[], destDir: string, move?: boolean) =>
    ipcRenderer.invoke('remote:copy', sources, destDir, move),
  remoteDelete: (paths: string[]) => ipcRenderer.invoke('remote:delete', paths),
  remotePreviewUrl: (remotePath: string): Promise<string> => ipcRenderer.invoke('remote:previewUrl', remotePath),
  remoteStats: () => ipcRenderer.invoke('remote:stats'),

  // Cross-Device Transfers & Queue
  sendToPhone: (localPaths: string[], remoteDestDir: string) =>
    ipcRenderer.invoke('transfer:sendToPhone', localPaths, remoteDestDir),
  downloadFromPhone: (
    remoteItems: Array<{ path: string; name: string; isDir?: boolean; size: number }>,
    localDestDir: string
  ) => ipcRenderer.invoke('transfer:downloadFromPhone', remoteItems, localDestDir),
  startOsDrag: (filePaths: string[]) => ipcRenderer.send('drag:startOs', filePaths),
  prestagePhone: (
    entries: Array<{ path: string; name: string; isDir: boolean; size: number; mtimeMs?: number }>
  ): Promise<{ ready: boolean; localPaths: string[]; skippedReason?: string }> =>
    ipcRenderer.invoke('drag:prestagePhone', entries),
  getStagedSync: (
    entries: Array<{ path: string; name: string; isDir: boolean; size: number; mtimeMs?: number }>
  ): string[] | null => ipcRenderer.sendSync('drag:getStagedSync', entries),
  getPathsForFiles: (files: File[]): string[] =>
    files.map((f) => {
      try {
        return webUtils.getPathForFile(f);
      } catch {
        return '';
      }
    }).filter(Boolean),
  pauseTransfer: (id: string) => ipcRenderer.invoke('transfer:pause', id),
  cancelTransfer: (id: string) => ipcRenderer.invoke('transfer:cancel', id),
  getTransfers: (): Promise<TransferItem[]> => ipcRenderer.invoke('transfer:list'),

  // Continuity, Sync & WebDAV Mount
  pushClipboard: (text?: string) => ipcRenderer.invoke('continuity:pushClipboard', text),
  getLocalClipboard: (): Promise<string> => ipcRenderer.invoke('continuity:getLocalClipboard'),
  runSyncRule: (rule: SyncRule) => ipcRenderer.invoke('sync:runRule', rule),
  mountWindowsDrive: () => ipcRenderer.invoke('webdav:mount'),
  unmountWindowsDrive: () => ipcRenderer.invoke('webdav:unmount'),

  // Event Subscriptions
  onStateChanged: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('app:stateChanged', listener);
    return () => ipcRenderer.removeListener('app:stateChanged', listener);
  },
  onTransfersUpdated: (cb: (items: TransferItem[]) => void) => {
    const listener = (_e: unknown, items: TransferItem[]) => cb(items);
    ipcRenderer.on('transfer:updated', listener);
    return () => ipcRenderer.removeListener('transfer:updated', listener);
  },
  onClipboardReceived: (cb: (text: string, fromDevice: PairedDevice) => void) => {
    const listener = (_e: unknown, text: string, dev: PairedDevice) => cb(text, dev);
    ipcRenderer.on('continuity:clipboardReceived', listener);
    return () => ipcRenderer.removeListener('continuity:clipboardReceived', listener);
  },
  onOsDragEnded: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('drag:osEnded', listener);
    return () => ipcRenderer.removeListener('drag:osEnded', listener);
  }
};

contextBridge.exposeInMainWorld('linkExplorer', api);
export type LinkExplorerApi = typeof api;
