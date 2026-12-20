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

export interface SystemStats {
  deviceName: string;
  platform: string;
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  uptimeSeconds: number;
  batteryPercent?: number;
  isCharging?: boolean;
  activeTransports: TransportType[];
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
