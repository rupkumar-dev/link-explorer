import React, { useState } from 'react';
import { Clipboard, FolderSync, HardDrive, Pause, Play, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { formatBytes, type AppStateSnapshot, type SyncRule, type TransferItem } from '../types';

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
        <div>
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
                <span className="badge-count">{r.sourceSide === 'remote' ? 'Phone → PC' : 'PC → Phone'}</span>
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
  const [remoteStats, setRemoteStats] = useState<{
    deviceName: string;
    cpuPercent: number;
    memoryUsedBytes: number;
    memoryTotalBytes: number;
    batteryPercent?: number;
  } | null>(null);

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
              style={{ width: '100%' }}
              value={state.settings.remoteRelayUrl}
              onChange={(e) => void window.linkExplorer.updateSettings({ remoteRelayUrl: e.target.value })}
              placeholder="wss://relay.example.com"
            />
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
    </div>
  );
};
