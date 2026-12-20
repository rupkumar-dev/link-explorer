import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppSettings, DevicePermissions, PairedDevice } from './types';

export interface PersistedState {
  settings: AppSettings;
  pairedDevices: PairedDevice[];
}

export function defaultSettings(): AppSettings {
  const home = os.homedir();
  return {
    deviceId: crypto.randomUUID(),
    deviceName: os.hostname() || 'Windows-PC',
    port: 47471,
    discoveryPort: 47470,
    webdavPort: 47475,
    autoMode: true,
    manualTransport: null,
    autoClipboardSync: true,
    autoOtpCopy: true,
    mirrorNotifications: true,
    autoUsbConnect: true,
    autoLanDiscovery: true,
    bleProximityRange: 'desk',
    remoteRelayUrl: '',
    remoteRelayEnabled: false,
    adbCustomPath: '',
    theme: 'dark',
    defaultPermissions: {
      readOnly: false,
      allowFullDrives: true,
      allowedRoots: [home],
      allowClipboard: true,
      allowRemotePower: false
    },
    syncRules: []
  };
}

export class ConfigStore {
  private readonly filePath: string;
  private state: PersistedState;

  constructor(storageDir: string) {
    fs.mkdirSync(storageDir, { recursive: true });
    this.filePath = path.join(storageDir, 'linkexplorer-config.json');
    this.state = this.load();
  }

  private load(): PersistedState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedState>;
        const defaults = defaultSettings();
        return {
          settings: {
            ...defaults,
            ...(raw.settings || {}),
            defaultPermissions: {
              ...defaults.defaultPermissions,
              ...(raw.settings?.defaultPermissions || {})
            },
            syncRules: Array.isArray(raw.settings?.syncRules) ? raw.settings.syncRules : []
          },
          pairedDevices: Array.isArray(raw.pairedDevices) ? raw.pairedDevices : []
        };
      }
    } catch {
      // Fall back to fresh defaults if config file is corrupted.
    }
    const fresh: PersistedState = { settings: defaultSettings(), pairedDevices: [] };
    this.saveState(fresh);
    return fresh;
  }

  private saveState(next: PersistedState): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  getSettings(): AppSettings {
    return this.state.settings;
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.state.settings = {
      ...this.state.settings,
      ...patch,
      defaultPermissions: {
        ...this.state.settings.defaultPermissions,
        ...(patch.defaultPermissions || {})
      }
    };
    this.saveState(this.state);
    return this.state.settings;
  }

  getPairedDevices(): PairedDevice[] {
    return this.state.pairedDevices;
  }

  findByToken(token: string): PairedDevice | undefined {
    if (!token) return undefined;
    return this.state.pairedDevices.find((d) => {
      const a = Buffer.from(d.token);
      const b = Buffer.from(token);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    });
  }

  findById(deviceId: string): PairedDevice | undefined {
    return this.state.pairedDevices.find((d) => d.deviceId === deviceId);
  }

  upsertPairedDevice(device: PairedDevice): PairedDevice {
    const idx = this.state.pairedDevices.findIndex((d) => d.deviceId === device.deviceId);
    if (idx >= 0) {
      this.state.pairedDevices[idx] = device;
    } else {
      this.state.pairedDevices.push(device);
    }
    this.saveState(this.state);
    return device;
  }

  removePairedDevice(deviceId: string): void {
    this.state.pairedDevices = this.state.pairedDevices.filter((d) => d.deviceId !== deviceId);
    this.saveState(this.state);
  }

  updateDevicePermissions(deviceId: string, patch: Partial<DevicePermissions>): PairedDevice | undefined {
    const existing = this.findById(deviceId);
    if (!existing) return undefined;
    const updated: PairedDevice = {
      ...existing,
      permissions: { ...existing.permissions, ...patch }
    };
    return this.upsertPairedDevice(updated);
  }
}

export function generatePin(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Resolves and validates a requested path against device permissions.
 * Throws an error with an HTTP status code if access is denied or invalid.
 */
export function resolveSafePath(requestedPath: string, permissions: DevicePermissions): string {
  if (!requestedPath || requestedPath.includes('\0')) {
    throw Object.assign(new Error('Invalid path'), { statusCode: 400 });
  }

  const trimmed = requestedPath.trim();
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    throw Object.assign(new Error('UNC network paths are blocked'), { statusCode: 403 });
  }

  const normalized = path.resolve(trimmed);

  if (permissions.allowFullDrives) {
    return normalized;
  }

  const isWin = process.platform === 'win32';
  const normCmp = isWin ? normalized.toLowerCase() : normalized;
  const allowed = permissions.allowedRoots.map((r) => {
    const resolved = path.resolve(r);
    return isWin ? resolved.toLowerCase() : resolved;
  });
  const isInsideAllowed = allowed.some((root) => {
    const rel = path.relative(root, normCmp);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });

  if (!isInsideAllowed) {
    throw Object.assign(new Error('Path is outside allowed roots'), { statusCode: 403 });
  }

  return normalized;
}
