import React, { useState } from 'react';
import {
  Bluetooth,
  Cable,
  Globe,
  Laptop,
  QrCode,
  Radio,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi
} from 'lucide-react';
import type { AppStateSnapshot, DiscoveredDevice, TransportType } from '../types';

interface ConnectionsPanelProps {
  state: AppStateSnapshot;
  onRefresh: () => Promise<void>;
}

function transportIcon(t: TransportType) {
  switch (t) {
    case 'usb':
      return <Cable size={16} />;
    case 'lan':
      return <Wifi size={16} />;
    case 'proximity':
    case 'bt_classic':
      return <Bluetooth size={16} />;
    case 'wifi_direct':
      return <Radio size={16} />;
    case 'remote':
      return <Globe size={16} />;
  }
}

export const ConnectionsPanel: React.FC<ConnectionsPanelProps> = ({ state, onRefresh }) => {
  const [manualHost, setManualHost] = useState('192.168.1.');
  const [manualPort, setManualPort] = useState('47471');
  const [manualPin, setManualPin] = useState('');
  const [manualTransport, setManualTransport] = useState<TransportType>('lan');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleCreateQr = async () => {
    setBusy(true);
    try {
      await window.linkExplorer.createPairingSession();
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleConnectDiscovered = async (dev: DiscoveredDevice) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      let res = await window.linkExplorer.connectDiscovered(dev);
      if (res.needsPin) {
        const pin = window.prompt(`Enter the 6-digit PIN shown on "${dev.deviceName}":`);
        if (!pin) return;
        res = await window.linkExplorer.connectDiscovered(dev, pin.trim());
      }
      setStatusMsg(res.ok ? `Connected to ${dev.deviceName}` : res.error || 'Connection failed');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleManualConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await window.linkExplorer.connectManual({
        host: manualHost,
        port: Number(manualPort) || 47471,
        pin: manualPin.trim() || undefined,
        transport: manualTransport
      });
      setStatusMsg(res.ok ? `Connected to ${manualHost}` : res.error || 'Connection failed');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const toggleAutoMode = async (autoMode: boolean) => {
    await window.linkExplorer.updateSettings({
      autoMode,
      manualTransport: autoMode ? null : state.settings.manualTransport || 'lan'
    });
    await onRefresh();
  };

  return (
    <div className="panel-scroll">
      <div className="card">
        <div className="pane-title-row">
          <div>
            <strong style={{ fontSize: 15 }}>Connection Mode: Auto & Manual Control</strong>
            <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
              PC LAN IP: <code>{state.localIp}:{state.settings.port}</code> • WebDAV:{' '}
              <code>{state.webdav.url}</code>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className={`btn ${state.settings.autoMode ? 'primary' : ''}`}
              onClick={() => void toggleAutoMode(true)}
            >
              Auto Priority
            </button>
            <button
              className={`btn ${!state.settings.autoMode ? 'primary' : ''}`}
              onClick={() => void toggleAutoMode(false)}
            >
              Manual Mode
            </button>
            <button
              className="btn"
              onClick={async () => {
                setBusy(true);
                await window.linkExplorer.rescanTransports();
                await onRefresh();
                setBusy(false);
              }}
              disabled={busy}
            >
              <RefreshCw size={14} /> Rescan Hardware & Devices
            </button>
          </div>
        </div>
        {statusMsg && (
          <div style={{ padding: '8px 10px', borderRadius: 6, background: 'var(--bg-elevated)' }}>
            {statusMsg}
          </div>
        )}
      </div>

      <div className="cards-grid">
        {state.capabilities.map((cap) => (
          <div key={cap.type} className="card">
            <div className="pane-title-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {transportIcon(cap.type)}
                <strong>{cap.label}</strong>
              </div>
              <span
                className="badge-count"
                style={{
                  borderColor: cap.active
                    ? 'var(--success)'
                    : cap.hardware === 'available'
                      ? 'var(--accent)'
                      : 'var(--warning)',
                  color: cap.active ? 'var(--success)' : undefined
                }}
              >
                {cap.active ? 'Active' : cap.hardware === 'available' ? 'Ready' : cap.hardware === 'disabled' ? 'Disabled' : 'No Hardware'}
              </span>
            </div>
            <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{cap.detail}</div>
          </div>
        ))}
      </div>

      <div className="cards-grid">
        <div className="card">
          <div className="pane-title-row">
            <strong>Pair Phone via QR Code or 6-Digit PIN</strong>
            <button className="btn primary" onClick={() => void handleCreateQr()} disabled={busy}>
              <QrCode size={14} /> Generate QR / PIN
            </button>
          </div>
          {state.activePairing ? (
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              {state.activePairing.qrDataUrl && (
                <img
                  src={state.activePairing.qrDataUrl}
                  alt="Pairing QR"
                  style={{ width: 150, height: 150, borderRadius: 8, background: '#fff', padding: 6 }}
                />
              )}
              <div>
                <div style={{ color: 'var(--text-secondary)' }}>Enter this PIN in Android LinkExplorer:</div>
                <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: 4, margin: '6px 0' }}>
                  {state.activePairing.pin}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Host: <code>{state.localIp}:{state.activePairing.port}</code>
                </div>
              </div>
            </div>
          ) : (
            <div style={{ color: 'var(--text-secondary)' }}>
              Click &quot;Generate QR / PIN&quot; so your Android phone can scan or enter a 6-digit PIN to pair securely.
            </div>
          )}
        </div>

        <form className="card" onSubmit={handleManualConnect}>
          <strong>Manual Direct Connect (Any IP / Transport)</strong>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: 2, minWidth: 140 }}
              placeholder="Phone IP (e.g. 192.168.1.45 or 127.0.0.1)"
              value={manualHost}
              onChange={(e) => setManualHost(e.target.value)}
            />
            <input
              className="input"
              style={{ width: 85 }}
              placeholder="Port"
              value={manualPort}
              onChange={(e) => setManualPort(e.target.value)}
            />
            <input
              className="input"
              style={{ width: 105 }}
              placeholder="PIN (if new)"
              value={manualPin}
              onChange={(e) => setManualPin(e.target.value)}
            />
            <select
              className="input"
              value={manualTransport}
              onChange={(e) => setManualTransport(e.target.value as TransportType)}
            >
              <option value="lan">LAN / Wi-Fi</option>
              <option value="usb">USB Tunnel</option>
              <option value="wifi_direct">Wi-Fi Direct</option>
              <option value="remote">Remote Relay</option>
            </select>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn primary" type="submit" disabled={busy}>
              Connect Manually
            </button>
            {state.connectedRemote && (
              <button
                className="btn danger"
                type="button"
                onClick={() => void window.linkExplorer.disconnectRemote()}
              >
                Disconnect Active Phone
              </button>
            )}
          </div>
        </form>
      </div>

      <div className="card">
        <strong>Discovered Devices Nearby / USB / LAN ({state.discoveredDevices.length})</strong>
        {state.discoveredDevices.length === 0 ? (
          <div style={{ color: 'var(--text-secondary)' }}>
            No devices seen yet. Open LinkExplorer on your Android phone on the same Wi-Fi/Router, or plug in a USB cable with USB Debugging ON.
          </div>
        ) : (
          state.discoveredDevices.map((dev) => {
            const isConnected =
              state.connectedRemote?.deviceId === dev.deviceId &&
              state.connectedRemote?.transport === dev.transport;
            return (
              <div
                key={`${dev.transport}:${dev.deviceId}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--bg-elevated)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {dev.platform === 'windows' ? <Laptop size={18} /> : <Smartphone size={18} />}
                  <div>
                    <div>
                      <strong>{dev.deviceName}</strong>{' '}
                      <span className="badge-count">{dev.transport.toUpperCase()}</span>
                      {dev.paired && <span className="badge-count" style={{ marginLeft: 4 }}>Paired</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      {dev.host}:{dev.port}
                    </div>
                  </div>
                </div>
                <button
                  className={`btn ${isConnected ? 'active' : 'primary'}`}
                  onClick={() => void handleConnectDiscovered(dev)}
                  disabled={busy}
                >
                  {isConnected ? 'Connected' : 'Connect'}
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShieldCheck size={16} />
          <strong>Trusted Paired Devices & Security Permissions ({state.pairedDevices.length})</strong>
        </div>
        {state.pairedDevices.length === 0 ? (
          <div style={{ color: 'var(--text-secondary)' }}>No paired devices yet.</div>
        ) : (
          state.pairedDevices.map((p) => (
            <div
              key={p.deviceId}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '10px',
                borderRadius: 8,
                background: 'var(--bg-elevated)'
              }}
            >
              <div>
                <strong>{p.deviceName}</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Last seen: {new Date(p.lastSeenAt).toLocaleString()}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <label>
                  <input
                    type="checkbox"
                    checked={p.permissions.readOnly}
                    onChange={(e) =>
                      void window.linkExplorer.updateDevicePermissions(p.deviceId, { readOnly: e.target.checked })
                    }
                  />{' '}
                  Read-Only
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={p.permissions.allowFullDrives}
                    onChange={(e) =>
                      void window.linkExplorer.updateDevicePermissions(p.deviceId, {
                        allowFullDrives: e.target.checked
                      })
                    }
                  />{' '}
                  Full PC Drives
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={p.permissions.allowClipboard}
                    onChange={(e) =>
                      void window.linkExplorer.updateDevicePermissions(p.deviceId, {
                        allowClipboard: e.target.checked
                      })
                    }
                  />{' '}
                  Clipboard
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={p.permissions.allowRemotePower}
                    onChange={(e) =>
                      void window.linkExplorer.updateDevicePermissions(p.deviceId, {
                        allowRemotePower: e.target.checked
                      })
                    }
                  />{' '}
                  Remote Power
                </label>
                <button
                  className="btn danger"
                  onClick={() => void window.linkExplorer.removePairedDevice(p.deviceId)}
                >
                  <Trash2 size={14} /> Revoke
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
