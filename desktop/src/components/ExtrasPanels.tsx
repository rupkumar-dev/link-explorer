import React, { useEffect, useState } from 'react';
import { Bell, Clipboard, Copy, FolderSync, HardDrive, Pause, Play, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { formatBytes, type AppStateSnapshot, type PhoneNotification, type SyncRule, type TransferItem, type UpdateCheckResult } from '../types';

export const TransfersPanel: React.FC<{ transfers: TransferItem[] }> = ({ transfers }) => (
  <div className="panel-scroll">
    <div className="card">
      <strong>Transfer Queue ({transfers.length})</strong>
      {transfers.length === 0 ? (
        <div style={{ color: 'var(--text-secondary)' }}>
          No file transfers yet. Select files in either Explorer pane and click &quot;Send to Phone&quot; or &quot;Download to PC&quot;.
        </div>
      ) : (
        transfers.map((t) => {
          const pct = t.totalBytes > 0 ? Math.min(100, Math.round((t.transferredBytes / t.totalBytes) * 100)) : 100;
          return (
            <div
              key={t.id}
              style={{ padding: 10, borderRadius: 8, background: 'var(--bg-elevated)', display: 'grid', gap: 6 }}
            >
              <div className="pane-title-row">
                <div>
                  <strong>{t.fileName}</strong>{' '}
                  <span className="badge-count">{t.direction === 'upload' ? 'PC → Phone' : 'Phone → PC'}</span>{' '}
                  <span className="badge-count">{t.transport.toUpperCase()}</span>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {t.status} • {pct}% ({formatBytes(t.transferredBytes)} / {formatBytes(t.totalBytes)})
                    {t.status === 'running' && t.speedBps > 0 ? ` • ${formatBytes(t.speedBps)}/s` : ''}
                  </span>
                  {t.status === 'running' && (
                    <>
                      <button className="btn" onClick={() => void window.linkExplorer.pauseTransfer(t.id)}>
                        <Pause size={13} />
                      </button>
                      <button className="btn danger" onClick={() => void window.linkExplorer.cancelTransfer(t.id)}>
                        <XCircle size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${pct}%` }} />
              </div>
              {t.error && <div style={{ color: 'var(--danger)', fontSize: 12 }}>{t.error}</div>}
            </div>
          );
        })
      )}
    </div>
  </div>
);

export const SyncPanel: React.FC<{ state: AppStateSnapshot; onRefresh: () => Promise<void> }> = ({
  state,
  onRefresh
}) => {
  const [name, setName] = useState('Phone Camera Backup');
  const [sourceSide, setSourceSide] = useState<'local' | 'remote'>('remote');
  const [sourcePath, setSourcePath] = useState('/storage/emulated/0/DCIM/Camera');
  const [destPath, setDestPath] = useState('C:\\Users\\Public\\PhoneBackup');
  const [realTimeWatch, setRealTimeWatch] = useState(true);
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  const addRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const rule: SyncRule = {
      id: `${Date.now()}`,
      name,
      sourceSide,
      sourcePath,
      destPath,
      enabled: true,
      autoOnConnect: true,
      realTimeWatch,
      allowedTransports: ['usb', 'lan', 'wifi_direct']
    };
    await window.linkExplorer.updateSettings({ syncRules: [...state.settings.syncRules, rule] });
    await onRefresh();
  };

  const removeRule = async (id: string) => {
    await window.linkExplorer.updateSettings({
      syncRules: state.settings.syncRules.filter((r) => r.id !== id)
    });
    await onRefresh();
  };

  const handleRun = async (rule: SyncRule) => {
    const res = await window.linkExplorer.runSyncRule(rule);
    setResultMsg(`${rule.name}: ${res.summary}`);
  };

  return (
    <div className="panel-scroll">
      <form className="card" onSubmit={addRule}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FolderSync size={16} />
          <strong>Add Folder Sync / Auto-Backup Rule</strong>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Rule Name" />
          <select
            className="input"
            value={sourceSide}
            onChange={(e) => setSourceSide(e.target.value as 'local' | 'remote')}
          >
            <option value="remote">Phone → PC</option>
            <option value="local">PC → Phone</option>
          </select>
          <input
            className="input"
            value={sourcePath}
            onChange={(e) => setSourcePath(e.target.value)}
            placeholder="Source Path"
          />
          <input
            className="input"
            value={destPath}
            onChange={(e) => setDestPath(e.target.value)}
            placeholder="Destination Path"
          />
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <label>
            <input
              type="checkbox"
              checked={realTimeWatch}
              onChange={(e) => setRealTimeWatch(e.target.checked)}
            />{' '}
            Instant Real-Time Watch (auto-sync new files immediately)
          </label>
          <button className="btn primary" type="submit">
            <Plus size={14} /> Add Sync Rule
          </button>
        </div>
        {resultMsg && <div style={{ color: 'var(--success)' }}>{resultMsg}</div>}
      </form>

      <div className="card">
        <strong>Configured Sync Rules ({state.settings.syncRules.length})</strong>
        {state.settings.syncRules.length === 0 ? (
          <div style={{ color: 'var(--text-secondary)' }}>No sync rules yet.</div>
        ) : (
          state.settings.syncRules.map((r) => (
            <div
              key={r.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: 10,
                borderRadius: 8,
                background: 'var(--bg-elevated)'
              }}
            >
              <div>
                <strong>{r.name}</strong>{' '}
                <span className="badge-count">{r.sourceSide === 'remote' ? 'Phone → PC' : 'PC → Phone'}</span>{' '}
                {r.realTimeWatch && <span className="badge-count">Real-Time</span>}
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {r.sourcePath} → {r.destPath}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn primary" onClick={() => void handleRun(r)}>
                  <Play size={13} /> Sync Now
                </button>
                <button className="btn danger" onClick={() => void removeRule(r.id)}>
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export const ContinuityPanel: React.FC<{ state: AppStateSnapshot; onRefresh: () => Promise<void> }> = ({
  state,
  onRefresh
}) => {
  const [clipText, setClipText] = useState('');
  const [mountStatus, setMountStatus] = useState<string | null>(null);
  const [ctxInstalled, setCtxInstalled] = useState(false);
  const [ctxMsg, setCtxMsg] = useState<string | null>(null);
  const [quickDropOpen, setQuickDropOpen] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateErr, setUpdateErr] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<PhoneNotification[]>([]);
  const [remoteStats, setRemoteStats] = useState<{
    deviceName: string;
    cpuPercent: number;
    memoryUsedBytes: number;
    memoryTotalBytes: number;
    batteryPercent?: number;
  } | null>(null);

  useEffect(() => {
    void window.linkExplorer.getNotifications().then(setNotifications);
    void window.linkExplorer.getContextMenuStatus().then(setCtxInstalled);
    void window.linkExplorer.isQuickDropOpen().then(setQuickDropOpen);
    return window.linkExplorer.onNotificationsUpdated(setNotifications);
  }, []);

  const loadRemoteStats = async () => {
    try {
      const s = await window.linkExplorer.remoteStats();
      setRemoteStats(s);
    } catch {
      setRemoteStats(null);
    }
  };

  return (
    <div className="panel-scroll">
      <div className="cards-grid">
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Clipboard size={16} />
            <strong>Universal Clipboard Sync</strong>
          </div>
          <label>
            <input
              type="checkbox"
              checked={state.settings.autoClipboardSync}
              onChange={(e) =>
                void window.linkExplorer.updateSettings({ autoClipboardSync: e.target.checked }).then(onRefresh)
              }
            />{' '}
            Auto-sync PC clipboard to connected phone
          </label>
          <textarea
            className="input"
            rows={4}
            placeholder="Paste or type text to send straight to Phone clipboard..."
            value={clipText}
            onChange={(e) => setClipText(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn primary"
              onClick={async () => {
                await window.linkExplorer.pushClipboard(clipText || undefined);
              }}
            >
              Send Clipboard to Phone
            </button>
            <button
              className="btn"
              onClick={async () => {
                setClipText(await window.linkExplorer.getLocalClipboard());
              }}
            >
              Load PC Clipboard
            </button>
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <HardDrive size={16} />
            <strong>Windows Native File Explorer Mount (WebDAV)</strong>
          </div>
          <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
            Mount your connected Android phone directly inside Windows &quot;This PC&quot; as a network drive!
            <br />
            Local WebDAV Endpoint: <code>{state.webdav.url}</code>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn primary"
              onClick={async () => {
                const res = await window.linkExplorer.mountWindowsDrive();
                setMountStatus(res.message);
                await onRefresh();
              }}
            >
              Mount in Windows Explorer
            </button>
            <button
              className="btn"
              onClick={async () => {
                const res = await window.linkExplorer.unmountWindowsDrive();
                setMountStatus(res.message);
                await onRefresh();
              }}
            >
              Unmount
            </button>
          </div>
          {mountStatus && <div style={{ fontSize: 12 }}>{mountStatus}</div>}
        </div>
      </div>

      <div className="card">
        <div className="pane-title-row">
          <strong>Windows Right-Click &quot;Send to Phone&quot; &amp; Floating Quick-Drop Pill</strong>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            className={`btn ${ctxInstalled ? 'danger' : 'primary'}`}
            onClick={async () => {
              const res = ctxInstalled
                ? await window.linkExplorer.uninstallContextMenu()
                : await window.linkExplorer.installContextMenu();
              setCtxMsg(res.message);
              setCtxInstalled(await window.linkExplorer.getContextMenuStatus());
            }}
          >
            {ctxInstalled ? 'Remove from Windows Right-Click Menu' : 'Add "Send to Phone" to Windows Right-Click Menu'}
          </button>
          <button
            className={`btn ${quickDropOpen ? 'active' : 'primary'}`}
            onClick={async () => {
              const next = await window.linkExplorer.toggleQuickDrop();
              setQuickDropOpen(next);
            }}
          >
            {quickDropOpen ? 'Hide Floating Quick-Drop Pill' : 'Show Floating Quick-Drop Pill'}
          </button>
        </div>
        {ctxMsg && <div style={{ fontSize: 12, color: 'var(--accent)' }}>{ctxMsg}</div>}
      </div>

      <div className="card">
        <div className="pane-title-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={16} />
            <strong>Live Phone Notifications & Auto-OTP Copy ({notifications.length})</strong>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <label>
              <input
                type="checkbox"
                checked={state.settings.mirrorNotifications}
                onChange={(e) =>
                  void window.linkExplorer.updateSettings({ mirrorNotifications: e.target.checked }).then(onRefresh)
                }
              />{' '}
              Mirror Notifications
            </label>
            <label>
              <input
                type="checkbox"
                checked={state.settings.autoOtpCopy}
                onChange={(e) =>
                  void window.linkExplorer.updateSettings({ autoOtpCopy: e.target.checked }).then(onRefresh)
                }
              />{' '}
              Auto-Copy OTP
            </label>
            <button className="btn" onClick={() => void window.linkExplorer.clearNotifications()}>
              Clear
            </button>
          </div>
        </div>
        {notifications.length === 0 ? (
          <div style={{ color: 'var(--text-secondary)' }}>
            Enable Notification Access in Android LinkExplorer to mirror Phone notifications and auto-copy OTP codes here.
          </div>
        ) : (
          notifications.slice(0, 12).map((n) => (
            <div
              key={n.id}
              style={{
                padding: 9,
                borderRadius: 8,
                background: 'var(--bg-elevated)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8
              }}
            >
              <div>
                <div>
                  <strong>{n.appName}</strong> — {n.title || 'Notification'}{' '}
                  {n.otpCode && (
                    <span className="badge-count" style={{ borderColor: 'var(--success)', color: 'var(--success)' }}>
                      OTP: {n.otpCode}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{n.text}</div>
              </div>
              <button
                className="btn"
                onClick={() => void window.linkExplorer.pushClipboard(n.otpCode || n.text)}
                title={n.otpCode ? `Copy OTP ${n.otpCode}` : 'Copy text'}
              >
                <Copy size={13} /> {n.otpCode ? `Copy ${n.otpCode}` : 'Copy'}
              </button>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <div className="pane-title-row">
          <strong>Connected Phone Status & Settings</strong>
          <button className="btn" onClick={() => void loadRemoteStats()}>
            <RefreshCw size={13} /> Refresh Phone Stats
          </button>
        </div>
        {remoteStats ? (
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <div>
              Device: <strong>{remoteStats.deviceName}</strong>
            </div>
            <div>
              RAM: <strong>{formatBytes(remoteStats.memoryUsedBytes)}</strong> /{' '}
              {formatBytes(remoteStats.memoryTotalBytes)}
            </div>
            {typeof remoteStats.batteryPercent === 'number' && (
              <div>
                Battery: <strong>{remoteStats.batteryPercent}%</strong>
              </div>
            )}
          </div>
        ) : (
          <div style={{ color: 'var(--text-secondary)' }}>
            Connect a phone and click &quot;Refresh Phone Stats&quot; to view live phone telemetry.
          </div>
        )}
      </div>

      <div className="card">
        <strong>Advanced Connection Settings</strong>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
              Custom ADB Path (Optional)
            </div>
            <input
              className="input"
              style={{ width: '100%' }}
              value={state.settings.adbCustomPath}
              onChange={(e) => void window.linkExplorer.updateSettings({ adbCustomPath: e.target.value })}
              placeholder="Auto-detected from Android SDK"
            />
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
              Remote Relay URL (Optional wss://...)
            </div>
            <input
              className="input"
              style={{ width: '100%', marginBottom: 6 }}
              value={state.settings.remoteRelayUrl}
              onChange={(e) => void window.linkExplorer.updateSettings({ remoteRelayUrl: e.target.value })}
              placeholder="wss://relay.example.com"
            />
            <label style={{ fontSize: 12 }}>
              <input
                type="checkbox"
                checked={state.settings.remoteRelayEnabled}
                onChange={(e) =>
                  void window.linkExplorer.updateSettings({ remoteRelayEnabled: e.target.checked }).then(onRefresh)
                }
              />{' '}
              Enable Remote Relay Host (4G/5G access)
            </label>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
              BLE Proximity Distance
            </div>
            <select
              className="input"
              style={{ width: '100%' }}
              value={state.settings.bleProximityRange}
              onChange={(e) =>
                void window.linkExplorer
                  .updateSettings({ bleProximityRange: e.target.value as 'near' | 'desk' | 'room' })
                  .then(onRefresh)
              }
            >
              <option value="near">Near (~1m)</option>
              <option value="desk">Desk (~2m)</option>
              <option value="room">Room (~5m)</option>
            </select>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="pane-title-row">
          <strong>App Version &amp; GitHub Releases Updater</strong>
          <button
            className="btn primary"
            onClick={async () => {
              setUpdateErr(null);
              try {
                const res = await window.linkExplorer.checkUpdate();
                setUpdateResult(res);
              } catch (err) {
                setUpdateErr((err as Error).message);
              }
            }}
          >
            <RefreshCw size={13} /> Check for Updates
          </button>
        </div>
        {updateErr && <div style={{ color: 'var(--danger)', fontSize: 12 }}>{updateErr}</div>}
        {updateResult ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 12.5 }}>
              Current: <strong>v{updateResult.currentVersion}</strong> • Latest on GitHub:{' '}
              <strong>v{updateResult.latestVersion}</strong>{' '}
              {updateResult.updateAvailable ? '(New update available!)' : '(Up to date)'}
            </div>
            <button
              className="btn"
              onClick={() => void window.linkExplorer.openExternal(updateResult.releaseUrl)}
            >
              Open GitHub Release
            </button>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            Check GitHub Releases (<code>rupkumar-dev/link-explorer</code>) for newer Windows &amp; Android builds.
          </div>
        )}
      </div>
    </div>
  );
};
