import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ConfigStore } from './security';
import type { DiscoveredDevice, HardwareState, TransportCapability, TransportType } from './types';

const execFileAsync = promisify(execFile);

export interface UsbDeviceInfo {
  serial: string;
  state: string;
  model: string;
  forwardedLocalPort: number;
}

export interface HardwareProbeResult {
  bluetooth: HardwareState;
  bluetoothName?: string;
  wifi: HardwareState;
  wifiName?: string;
  ethernet: HardwareState;
  adbAvailable: boolean;
  adbPath: string | null;
}

export class TransportManager {
  private udpSocket: dgram.Socket | null = null;
  private beaconTimer: NodeJS.Timeout | null = null;
  private usbTimer: NodeJS.Timeout | null = null;
  private usbScanInFlight = false;
  private readonly discovered = new Map<string, DiscoveredDevice>();
  private readonly usbDevices = new Map<string, UsbDeviceInfo>();
  private hardware: HardwareProbeResult = {
    bluetooth: 'unknown',
    wifi: 'unknown',
    ethernet: 'unknown',
    adbAvailable: false,
    adbPath: null
  };
  private onUpdate?: () => void;

  constructor(
    private readonly store: ConfigStore,
    onUpdate?: () => void
  ) {
    this.onUpdate = onUpdate;
  }

  async start(): Promise<void> {
    await this.probeHardware();
    await this.startLanDiscovery();
    this.startUsbMonitor();
  }

  async stop(): Promise<void> {
    if (this.beaconTimer) clearInterval(this.beaconTimer);
    if (this.usbTimer) clearInterval(this.usbTimer);
    this.beaconTimer = null;
    this.usbTimer = null;
    if (this.udpSocket) {
      await new Promise<void>((resolve) => this.udpSocket!.close(() => resolve()));
      this.udpSocket = null;
    }
  }

  getLocalLanIp(): string {
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
      if (!entries) continue;
      for (const iface of entries) {
        if (iface.family === 'IPv4' && !iface.internal && !iface.address.startsWith('169.254.')) {
          return iface.address;
        }
      }
    }
    return '127.0.0.1';
  }

  getBroadcastAddresses(): string[] {
    const out = new Set<string>(['255.255.255.255']);
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
      if (!entries) continue;
      for (const iface of entries) {
        if (iface.family === 'IPv4' && !iface.internal && iface.netmask) {
          const ipParts = iface.address.split('.').map(Number);
          const maskParts = iface.netmask.split('.').map(Number);
          if (ipParts.length === 4 && maskParts.length === 4) {
            const bcast = ipParts.map((p, i) => (p | (~maskParts[i] & 255))).join('.');
            out.add(bcast);
          }
        }
      }
    }
    return [...out];
  }

  findAdbPath(): string | null {
    const custom = this.store.getSettings().adbCustomPath?.trim();
    const candidates = [
      custom || '',
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe') : '',
      'C:\\Android\\platform-tools\\adb.exe',
      'adb'
    ].filter(Boolean);

    for (const candidate of candidates) {
      if (candidate === 'adb') {
        const pathEntries = (process.env.PATH || '').split(path.delimiter);
        for (const dir of pathEntries) {
          const full = path.join(dir, process.platform === 'win32' ? 'adb.exe' : 'adb');
          if (fs.existsSync(full)) return full;
        }
      } else if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  async probeHardware(): Promise<HardwareProbeResult> {
    const adbPath = this.findAdbPath();
    if (process.platform !== 'win32') {
      this.hardware = {
        bluetooth: 'unknown',
        wifi: 'unknown',
        ethernet: 'available',
        adbAvailable: Boolean(adbPath),
        adbPath
      };
      return this.hardware;
    }

    try {
      const psScript = `
        $bt = Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | Select-Object -First 3 FriendlyName, Status
        $net = Get-NetAdapter -ErrorAction SilentlyContinue | Select-Object Name, InterfaceDescription, Status, MediaType
        @{ bt = @($bt); net = @($net) } | ConvertTo-Json -Depth 3 -Compress
      `;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
        timeout: 4500
      });
      const parsed = JSON.parse(stdout || '{}') as {
        bt?: Array<{ FriendlyName?: string; Status?: string }>;
        net?: Array<{ Name?: string; InterfaceDescription?: string; Status?: string }>;
      };

      const btList = Array.isArray(parsed.bt) ? parsed.bt : parsed.bt ? [parsed.bt] : [];
      const netList = Array.isArray(parsed.net) ? parsed.net : parsed.net ? [parsed.net] : [];

      const btActive = btList.find((d) => d.Status === 'OK');
      const btAny = btList[0];

      const wifiAdapter = netList.find((n) =>
        /wi-?fi|wireless|802\.11|wlan/i.test(`${n.Name || ''} ${n.InterfaceDescription || ''}`)
      );
      const ethAdapter = netList.find((n) =>
        /ethernet|lan|realtek|intel.*connection/i.test(`${n.Name || ''} ${n.InterfaceDescription || ''}`) &&
        !/wi-?fi|wireless/i.test(`${n.Name || ''} ${n.InterfaceDescription || ''}`)
      );

      this.hardware = {
        bluetooth: btActive ? 'available' : btAny ? 'disabled' : 'no_hardware',
        bluetoothName: btAny?.FriendlyName,
        wifi: wifiAdapter ? (wifiAdapter.Status === 'Up' ? 'available' : 'disabled') : 'no_hardware',
        wifiName: wifiAdapter?.InterfaceDescription || wifiAdapter?.Name,
        ethernet: ethAdapter ? (ethAdapter.Status === 'Up' ? 'available' : 'disabled') : 'no_hardware',
        adbAvailable: Boolean(adbPath),
        adbPath
      };
    } catch {
      this.hardware = {
        bluetooth: 'unknown',
        wifi: 'unknown',
        ethernet: 'available',
        adbAvailable: Boolean(adbPath),
        adbPath
      };
    }
    this.onUpdate?.();
    return this.hardware;
  }

  private async startLanDiscovery(): Promise<void> {
    const settings = this.store.getSettings();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.udpSocket = sock;

    sock.on('message', (msg, rinfo) => {
      try {
        const data = JSON.parse(msg.toString('utf8')) as {
          protocol?: string;
          deviceId?: string;
          deviceName?: string;
          platform?: 'android' | 'windows' | 'other';
          port?: number;
          capabilities?: string[];
        };
        if (data.protocol !== 'linkexplorer-v1' || !data.deviceId || data.deviceId === settings.deviceId) {
          return;
        }
        const paired = Boolean(this.store.findById(data.deviceId));
        this.discovered.set(`lan:${data.deviceId}`, {
          deviceId: data.deviceId,
          deviceName: data.deviceName || rinfo.address,
          platform: data.platform || 'android',
          host: rinfo.address,
          port: data.port || 47471,
          transport: 'lan',
          capabilities: Array.isArray(data.capabilities) ? data.capabilities : ['lan'],
          paired,
          lastSeenAt: Date.now()
        });
        this.onUpdate?.();
      } catch {
        // Ignore non-LinkExplorer UDP packets.
      }
    });

    await new Promise<void>((resolve) => {
      sock.bind(settings.discoveryPort, () => {
        try {
          sock.setBroadcast(true);
        } catch {
          // Broadcast might fail on restricted interfaces.
        }
        resolve();
      });
    });

    const sendBeacon = () => {
      const current = this.store.getSettings();
      if (!current.autoLanDiscovery) return;
      const packet = Buffer.from(
        JSON.stringify({
          protocol: 'linkexplorer-v1',
          deviceId: current.deviceId,
          deviceName: current.deviceName,
          platform: 'windows',
          port: current.port,
          wsPort: current.port,
          capabilities: ['lan', 'usb', 'webdav', 'clipboard', 'sync'],
          timestamp: Date.now()
        })
      );
      for (const addr of this.getBroadcastAddresses()) {
        sock.send(packet, current.discoveryPort, addr, () => {});
      }

      // Prune stale LAN discoveries older than 20s
      const cutoff = Date.now() - 20000;
      for (const [key, item] of this.discovered.entries()) {
        if (item.transport === 'lan' && item.lastSeenAt < cutoff) {
          this.discovered.delete(key);
        }
      }
    };

    sendBeacon();
    this.beaconTimer = setInterval(sendBeacon, 3500);
  }

  private startUsbMonitor(): void {
    void this.scanUsbDevices();
    this.usbTimer = setInterval(() => {
      void this.scanUsbDevices();
    }, 3500);
  }

  async scanUsbDevices(): Promise<UsbDeviceInfo[]> {
    if (this.usbScanInFlight) {
      return [...this.usbDevices.values()];
    }
    const settings = this.store.getSettings();
    const adbPath = this.findAdbPath();
    this.hardware.adbAvailable = Boolean(adbPath);
    this.hardware.adbPath = adbPath;

    if (!adbPath || !settings.autoUsbConnect) {
      return [...this.usbDevices.values()];
    }

    this.usbScanInFlight = true;
    try {
      const { stdout } = await execFileAsync(adbPath, ['devices', '-l'], { timeout: 10000 });
      const lines = stdout.split(/\r?\n/).slice(1);
      const activeSerials = new Set<string>();
      let portOffset = 0;

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parts = trimmed.split(/\s+/);
        const serial = parts[0];
        const state = parts[1];
        if (!serial || state !== 'device') continue;

        activeSerials.add(serial);
        const modelMatch = /model:([^\s]+)/.exec(trimmed);
        const model = modelMatch ? modelMatch[1].replace(/_/g, ' ') : `Android USB (${serial})`;
        const localForwardPort = 47472 + portOffset++;

        try {
          await execFileAsync(adbPath, ['-s', serial, 'reverse', 'tcp:47473', `tcp:${settings.port}`], {
            timeout: 2500
          });
          await execFileAsync(adbPath, ['-s', serial, 'forward', `tcp:${localForwardPort}`, `tcp:${settings.port}`], {
            timeout: 2500
          });
        } catch {
          // Tunnel errors shouldn't break listing.
        }

        const usbEntry: UsbDeviceInfo = { serial, state, model, forwardedLocalPort: localForwardPort };
        this.usbDevices.set(serial, usbEntry);
        this.discovered.set(`usb:${serial}`, {
          deviceId: `usb-${serial}`,
          deviceName: `${model} (USB)`,
          platform: 'android',
          host: '127.0.0.1',
          port: localForwardPort,
          transport: 'usb',
          capabilities: ['usb', 'fast'],
          paired: true,
          lastSeenAt: Date.now()
        });
      }

      for (const serial of [...this.usbDevices.keys()]) {
        if (!activeSerials.has(serial)) {
          this.usbDevices.delete(serial);
          this.discovered.delete(`usb:${serial}`);
        }
      }
      this.onUpdate?.();
    } catch {
      // ADB server might be starting or unavailable.
    } finally {
      this.usbScanInFlight = false;
    }

    return [...this.usbDevices.values()];
  }

  getDiscoveredDevices(): DiscoveredDevice[] {
    const priority: Record<TransportType, number> = {
      usb: 1,
      proximity: 2,
      wifi_direct: 3,
      lan: 4,
      bt_classic: 5,
      remote: 6
    };
    return [...this.discovered.values()].sort(
      (a, b) => priority[a.transport] - priority[b.transport] || b.lastSeenAt - a.lastSeenAt
    );
  }

  getHardwareStatus(): HardwareProbeResult {
    return this.hardware;
  }

  getTransportCapabilities(): TransportCapability[] {
    const settings = this.store.getSettings();
    const hasUsb = this.usbDevices.size > 0;
    const hasLan = [...this.discovered.values()].some((d) => d.transport === 'lan');

    return [
      {
        type: 'usb',
        label: 'USB Cable (ADB Tunnel)',
        hardware: this.hardware.adbAvailable ? 'available' : 'no_hardware',
        active: hasUsb,
        detail: hasUsb
          ? `${this.usbDevices.size} phone connected via USB`
          : this.hardware.adbAvailable
            ? 'Ready — plug in Android phone (USB Debugging ON) for instant auto-connect'
            : 'ADB not found — set adb.exe path in Settings'
      },
      {
        type: 'lan',
        label: 'Local Network (Ethernet / Wi-Fi)',
        hardware: this.hardware.ethernet === 'available' || this.hardware.wifi === 'available' ? 'available' : 'disabled',
        active: hasLan,
        detail: `PC IP: ${this.getLocalLanIp()}:${settings.port} (Auto-Discovery ${settings.autoLanDiscovery ? 'ON' : 'OFF'})`
      },
      {
        type: 'proximity',
        label: 'BLE Proximity Auto-Trigger',
        hardware: this.hardware.bluetooth,
        active: false,
        detail:
          this.hardware.bluetooth === 'available'
            ? `Adapter: ${this.hardware.bluetoothName || 'Ready'} (${settings.bleProximityRange})`
            : this.hardware.bluetooth === 'disabled'
              ? 'Bluetooth disabled in Windows Settings'
              : 'No Bluetooth adapter on this PC (add USB BT dongle to unlock 1–2m desk proximity)'
      },
      {
        type: 'wifi_direct',
        label: 'Wi-Fi Direct / PC Hotspot',
        hardware: this.hardware.wifi,
        active: false,
        detail:
          this.hardware.wifi === 'available'
            ? `Adapter: ${this.hardware.wifiName || 'Ready'}`
            : this.hardware.wifi === 'disabled'
              ? 'Wi-Fi adapter disabled'
              : 'No Wi-Fi adapter on this PC (Ethernet-only desktop; use Router Wi-Fi or USB)'
      },
      {
        type: 'bt_classic',
        label: 'Bluetooth Classic Fallback',
        hardware: this.hardware.bluetooth,
        active: false,
        detail:
          this.hardware.bluetooth === 'available'
            ? 'Available as slow (~1-2 Mbps) offline wireless fallback'
            : 'Requires Bluetooth adapter on PC'
      },
      {
        type: 'remote',
        label: 'Encrypted Remote Relay',
        hardware: settings.remoteRelayEnabled && settings.remoteRelayUrl ? 'available' : 'disabled',
        active: false,
        detail: settings.remoteRelayEnabled && settings.remoteRelayUrl
          ? `Relay: ${settings.remoteRelayUrl}`
          : 'Off by default — configure custom relay URL in Settings for off-network access'
      }
    ];
  }
}
