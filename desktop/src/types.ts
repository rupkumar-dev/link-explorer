export type TransportType =
  | 'usb'
  | 'proximity'
  | 'wifi_direct'
  | 'lan'
  | 'bt_classic'
  | 'remote';

export type HardwareState = 'available' | 'disabled' | 'no_hardware' | 'unknown';

export interface TransportCapability {
  type: TransportType;
  label: string;
  hardware: HardwareState;
  active: boolean;
  detail: string;
}

export interface StorageRoot {
  id: string;
  label: string;
  path: string;
  kind: 'drive' | 'quick' | 'sdcard' | 'internal';
  totalBytes?: number;
  freeBytes?: number;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
  ext: string;
  mimeCategory: 'folder' | 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'archive' | 'other';
  hidden: boolean;
}

export interface DevicePermissions {
  readOnly: boolean;
  allowFullDrives: boolean;
  allowedRoots: string[];
  allowClipboard: boolean;
  allowRemotePower: boolean;
}

export interface PairedDevice {
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'windows' | 'other';
  token: string;
  pairedAt: number;
  lastSeenAt: number;
  lastEndpoint?: string;
  preferredTransport?: TransportType;
  permissions: DevicePermissions;
}

export interface DiscoveredDevice {
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'windows' | 'other';
  host: string;
  port: number;
  transport: TransportType;
  capabilities: string[];
  paired: boolean;
  lastSeenAt: number;
  rssi?: number;
}

export interface PairingSession {
  pin: string;
  deviceId: string;
  deviceName: string;
  port: number;
  expiresAt: number;
  qrPayload: string;
  qrDataUrl?: string;
}

export interface TransferItem {
  id: string;
  direction: 'upload' | 'download';
  fileName: string;
  sourcePath: string;
  destPath: string;
  totalBytes: number;
  transferredBytes: number;
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  error?: string;
  transport: TransportType;
  speedBps: number;
}

export interface SyncRule {
  id: string;
  name: string;
  sourceSide: 'local' | 'remote';
  sourcePath: string;
  destPath: string;
  enabled: boolean;
  autoOnConnect: boolean;
  realTimeWatch?: boolean;
  allowedTransports: TransportType[];
  lastRunAt?: number;
  lastSummary?: string;
}

export interface AppSettings {
  deviceId: string;
  deviceName: string;
  port: number;
  discoveryPort: number;
  webdavPort: number;
  autoMode: boolean;
  manualTransport: TransportType | null;
  autoClipboardSync: boolean;
  autoOtpCopy: boolean;
  mirrorNotifications: boolean;
  autoUsbConnect: boolean;
  autoLanDiscovery: boolean;
  bleProximityRange: 'near' | 'desk' | 'room';
  remoteRelayUrl: string;
  remoteRelayEnabled: boolean;
  adbCustomPath: string;
  theme: 'dark' | 'light';
  defaultPermissions: DevicePermissions;
  syncRules: SyncRule[];
}

export interface RemoteEndpoint {
  deviceId: string;
  deviceName: string;
  baseUrl: string;
  token: string;
  transport: TransportType;
}

export interface PhoneNotification {
  id: string;
  appName: string;
  title: string;
  text: string;
  otpCode: string | null;
  timestamp: number;
}

export interface StorageAnalysisResult {
  rootPath: string;
  totalFiles: number;
  totalBytes: number;
  truncated: boolean;
  categories: Array<{ category: string; count: number; bytes: number }>;
  largestFiles: Array<{ name: string; path: string; size: number; category: string }>;
  duplicateGroups: Array<{ hash: string; size: number; paths: string[] }>;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  notes: string;
}

export interface AppStateSnapshot {
  settings: AppSettings;
  localIp: string;
  pairedDevices: PairedDevice[];
  discoveredDevices: DiscoveredDevice[];
  capabilities: TransportCapability[];
  connectedRemote: RemoteEndpoint | null;
  webdav: { running: boolean; url: string; mountedDrive: string | null };
  transfers: TransferItem[];
  activePairing: PairingSession | null;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / 1024 ** i;
  return `${val >= 100 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}

declare global {
  interface Window {
    linkExplorer: {
      getState: () => Promise<AppStateSnapshot>;
      updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
      createPairingSession: () => Promise<PairingSession>;
      removePairedDevice: (deviceId: string) => Promise<void>;
      updateDevicePermissions: (deviceId: string, patch: Partial<DevicePermissions>) => Promise<PairedDevice | undefined>;
      rescanTransports: () => Promise<{ discovered: DiscoveredDevice[]; capabilities: TransportCapability[] }>;
      connectDiscovered: (device: DiscoveredDevice, pin?: string) => Promise<{ ok: boolean; error?: string; needsPin?: boolean }>;
      connectManual: (input: {
        host: string;
        port: number;
        pin?: string;
        transport?: TransportType;
      }) => Promise<{ ok: boolean; error?: string; needsPin?: boolean }>;
      disconnectRemote: () => Promise<void>;
      localRoots: () => Promise<StorageRoot[]>;
      localList: (dirPath: string, opts?: Record<string, unknown>) => Promise<{ path: string; parentPath: string | null; entries: FileEntry[] }>;
      localSearch: (root: string, query: string) => Promise<FileEntry[]>;
      localMkdir: (dirPath: string) => Promise<string>;
      localRename: (fromPath: string, toPath: string) => Promise<string>;
      localCopy: (sources: string[], destDir: string, move?: boolean) => Promise<string[]>;
      localDelete: (paths: string[]) => Promise<void>;
      localOpenInOs: (targetPath: string) => Promise<string>;
      localThumbnail: (targetPath: string, size?: number) => Promise<string | null>;
      remoteRoots: () => Promise<StorageRoot[]>;
      remoteList: (dirPath: string, opts?: Record<string, unknown>) => Promise<{ path: string; parentPath: string | null; entries: FileEntry[] }>;
      remoteSearch: (root: string, query: string) => Promise<FileEntry[]>;
      remoteMkdir: (dirPath: string) => Promise<void>;
      remoteRename: (fromPath: string, toPath: string) => Promise<void>;
      remoteCopy: (sources: string[], destDir: string, move?: boolean) => Promise<void>;
      remoteDelete: (paths: string[]) => Promise<void>;
      remotePreviewUrl: (remotePath: string) => Promise<string>;
      remoteThumbnailUrl: (remotePath: string, size?: number) => Promise<string>;
      remoteStats: () => Promise<{
        deviceName: string;
        platform: string;
        cpuPercent: number;
        memoryUsedBytes: number;
        memoryTotalBytes: number;
        uptimeSeconds: number;
        batteryPercent?: number;
        isCharging?: boolean;
      }>;
      sendToPhone: (localPaths: string[], remoteDestDir: string) => Promise<TransferItem[]>;
      downloadFromPhone: (
        remoteItems: Array<{ path: string; name: string; isDir?: boolean; size: number }>,
        localDestDir: string
      ) => Promise<TransferItem[]>;
      startOsDrag: (filePaths: string[]) => void;
      prestagePhone: (
        entries: Array<{ path: string; name: string; isDir: boolean; size: number; mtimeMs?: number }>
      ) => Promise<{ ready: boolean; localPaths: string[]; skippedReason?: string }>;
      getStagedSync: (
        entries: Array<{ path: string; name: string; isDir: boolean; size: number; mtimeMs?: number }>
      ) => string[] | null;
      getPathsForFiles: (files: File[]) => string[];
      pauseTransfer: (id: string) => Promise<void>;
      cancelTransfer: (id: string) => Promise<void>;
      getTransfers: () => Promise<TransferItem[]>;
      pushClipboard: (text?: string) => Promise<string>;
      getLocalClipboard: () => Promise<string>;
      getNotifications: () => Promise<PhoneNotification[]>;
      clearNotifications: () => Promise<void>;
      runSyncRule: (rule: SyncRule) => Promise<{ ok: boolean; summary: string }>;
      mountWindowsDrive: () => Promise<{ ok: boolean; drive?: string; message: string }>;
      unmountWindowsDrive: () => Promise<{ ok: boolean; message: string }>;
      adbScreenshot: () => Promise<{ dataUrl: string; width: number; height: number } | null>;
      adbTap: (x: number, y: number) => Promise<void>;
      adbSwipe: (x1: number, y1: number, x2: number, y2: number) => Promise<void>;
      adbKey: (keycode: number) => Promise<void>;
      adbText: (text: string) => Promise<void>;
      launchScrcpy: () => Promise<{ ok: boolean; message: string }>;
      remoteScreenStreamUrl: () => Promise<string>;
      remoteCameraStreamUrl: () => Promise<string>;
      remoteStartCamera: (front: boolean) => Promise<void>;
      remoteStopCamera: () => Promise<void>;
      remoteSnapCamera: () => Promise<string>;
      getContextMenuStatus: () => Promise<boolean>;
      installContextMenu: () => Promise<{ ok: boolean; message: string }>;
      uninstallContextMenu: () => Promise<{ ok: boolean; message: string }>;
      toggleQuickDrop: (show?: boolean) => Promise<boolean>;
      isQuickDropOpen: () => Promise<boolean>;
      localAnalyze: (rootPath: string) => Promise<StorageAnalysisResult>;
      remoteAnalyze: (rootPath: string) => Promise<StorageAnalysisResult>;
      checkUpdate: () => Promise<UpdateCheckResult>;
      openExternal: (url: string) => Promise<void>;
      onStateChanged: (cb: () => void) => () => void;
      onTransfersUpdated: (cb: (items: TransferItem[]) => void) => () => void;
      onClipboardReceived: (cb: (text: string, fromDevice: PairedDevice) => void) => () => void;
      onOsDragEnded: (cb: () => void) => () => void;
      onNotificationsUpdated: (cb: (items: PhoneNotification[]) => void) => () => void;
      onOtpCopied: (cb: (otp: string, appName: string) => void) => () => void;
    };
  }
}
