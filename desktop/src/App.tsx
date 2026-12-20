import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Clipboard,
  Columns2,
  FolderSync,
  HardDrive,
  Laptop,
  MonitorSmartphone,
  Moon,
  PieChart,
  Smartphone,
  Sun,
  Wifi
} from 'lucide-react';
import { AnalyzerPanel } from './components/AnalyzerPanel';
import { ConnectionsPanel } from './components/ConnectionsPanel';
import { ExplorerPane } from './components/ExplorerPane';
import { ContinuityPanel, SyncPanel, TransfersPanel } from './components/ExtrasPanels';
import { MirrorCameraPanel } from './components/MirrorCameraPanel';
import { PreviewModal } from './components/PreviewModal';
import { formatBytes, type AppStateSnapshot, type FileEntry, type StorageRoot } from './types';
import { resolveDropAction, type DragSession } from './utils/dragDrop';

type ActiveTab = 'explorer' | 'connections' | 'transfers' | 'sync' | 'continuity' | 'mirror' | 'analyzer';
type PaneLayout = 'dual' | 'local' | 'remote';

export const App: React.FC = () => {
  const [state, setState] = useState<AppStateSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('explorer');
  const [paneLayout, setPaneLayout] = useState<PaneLayout>('dual');
  const [localRoots, setLocalRoots] = useState<StorageRoot[]>([]);
  const [remoteRoots, setRemoteRoots] = useState<StorageRoot[]>([]);
  const [localPath, setLocalPath] = useState('');
  const [remotePath, setRemotePath] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const [previewTarget, setPreviewTarget] = useState<{
    entry: FileEntry;
    entries: FileEntry[];
    side: 'local' | 'remote';
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dragSession, setDragSession] = useState<DragSession | null>(null);
  const [dropHint, setDropHint] = useState<string | null>(null);
  const [sidebarDropTarget, setSidebarDropTarget] = useState<string | null>(null);

  const showToast = useCallback((msg: string, duration = 3000) => {
    setToast(msg);
    setTimeout(() => setToast(null), duration);
  }, []);

  const loadState = useCallback(async () => {
    const snap = await window.linkExplorer.getState();
    setState(snap);
    document.documentElement.setAttribute('data-theme', snap.settings.theme || 'dark');

    const lRoots = await window.linkExplorer.localRoots();
    setLocalRoots(lRoots);
    setLocalPath((prev) => prev || lRoots[0]?.path || '');

    if (snap.connectedRemote) {
      try {
        const rRoots = await window.linkExplorer.remoteRoots();
        setRemoteRoots(rRoots);
        setRemotePath((prev) => prev || rRoots[0]?.path || '/storage/emulated/0');
      } catch {
        setRemoteRoots([]);
      }
    } else {
      setRemoteRoots([]);
    }
  }, []);

  useEffect(() => {
    void loadState();
    const unsubState = window.linkExplorer.onStateChanged(() => void loadState());
    const unsubTransfers = window.linkExplorer.onTransfersUpdated((transfers) => {
      setState((prev) => (prev ? { ...prev, transfers } : prev));
    });
    const unsubClip = window.linkExplorer.onClipboardReceived((_text, dev) => {
      showToast(`Clipboard updated from ${dev.deviceName}`);
    });
    const unsubOsDragEnd = window.linkExplorer.onOsDragEnded(() => {
      setTimeout(() => {
        setDragSession(null);
        setDropHint(null);
        setSidebarDropTarget(null);
      }, 80);
    });
    const unsubOtp = window.linkExplorer.onOtpCopied((otp, appName) => {
      showToast(`OTP ${otp} from ${appName} copied to PC clipboard!`, 5000);
    });
    return () => {
      unsubState();
      unsubTransfers();
      unsubClip();
      unsubOsDragEnd();
      unsubOtp();
    };
  }, [loadState, showToast]);

  if (!state) {
    return <div style={{ padding: 32 }}>Starting LinkExplorer...</div>;
  }

  const connected = Boolean(state.connectedRemote);
  const activeTransport = state.connectedRemote?.transport.toUpperCase() || 'OFFLINE';

  const handleSendToPhone = async (entries: FileEntry[], destDir = remotePath) => {
    if (!connected || !destDir) {
      showToast('Connect a phone first to transfer files.');
      return;
    }
    if (entries.length === 0) {
      showToast('Select files or folders to send to phone.');
      return;
    }
    showToast(`Sending ${entries.length} item(s) to Phone...`);
    await window.linkExplorer.sendToPhone(
      entries.map((f) => f.path),
      destDir
    );
    setRefreshToken((n) => n + 1);
    showToast('Transfer finished! Check Transfer Queue for details.');
  };

  const handleDownloadFromPhone = async (entries: FileEntry[], destDir = localPath) => {
    if (!connected || !destDir) return;
    if (entries.length === 0) {
      showToast('Select files or folders to download to PC.');
      return;
    }
    showToast(`Downloading ${entries.length} item(s) to PC...`);
    await window.linkExplorer.downloadFromPhone(
      entries.map((f) => ({ path: f.path, name: f.name, isDir: f.isDir, size: f.size })),
      destDir
    );
    setRefreshToken((n) => n + 1);
    showToast('Download finished!');
  };

  const handleStartDrag = (session: DragSession, e: React.DragEvent) => {
    setDragSession(session);
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('text/plain', session.entries.map((x) => x.path).join('\n'));
    if (session.sourceSide === 'local') {
      // Triggers native Windows OS drag so files can also be dropped onto Desktop or Windows File Explorer
      e.preventDefault();
      window.linkExplorer.startOsDrag(session.entries.map((x) => x.path));
    } else {
      const payload = session.entries.map((x) => ({
        path: x.path,
        name: x.name,
        isDir: x.isDir,
        size: x.size,
        mtimeMs: x.mtimeMs
      }));
      const staged = window.linkExplorer.getStagedSync(payload);
      if (staged && staged.length > 0) {
        e.preventDefault();
        window.linkExplorer.startOsDrag(staged);
      } else {
        void window.linkExplorer.prestagePhone(payload);
        setDropHint('Staging for Windows Desktop drop — or drop inside This PC pane');
      }
    }
  };

  const handleEndDrag = () => {
    setDragSession(null);
    setDropHint(null);
    setSidebarDropTarget(null);
  };

  const handleDropToDir = async (targetSide: 'local' | 'remote', targetDir: string, e: React.DragEvent) => {
    const externalPaths = window.linkExplorer.getPathsForFiles(Array.from(e.dataTransfer.files || []));
    const activeSession = dragSession;
    handleEndDrag();

    const action = resolveDropAction({
      session: activeSession,
      externalPaths,
      targetSide,
      targetDir,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey
    });

    if (!action.valid) {
      showToast(action.label, 2500);
      return;
    }

    try {
      if (!activeSession) {
        if (targetSide === 'local') {
          await window.linkExplorer.localCopy(externalPaths, targetDir, action.mode === 'move');
          showToast(`${action.mode === 'move' ? 'Moved' : 'Copied'} ${externalPaths.length} item(s)`);
        } else {
          await window.linkExplorer.sendToPhone(externalPaths, targetDir);
          showToast(`Sent ${externalPaths.length} item(s) to Phone`);
        }
      } else if (activeSession.sourceSide === targetSide) {
        const sources = activeSession.entries.map((x) => x.path);
        const move = action.mode === 'move';
        if (targetSide === 'local') {
          await window.linkExplorer.localCopy(sources, targetDir, move);
        } else {
          await window.linkExplorer.remoteCopy(sources, targetDir, move);
        }
        showToast(`${move ? 'Moved' : 'Copied'} ${sources.length} item(s)`);
      } else if (targetSide === 'remote') {
        await handleSendToPhone(activeSession.entries, targetDir);
      } else {
        await handleDownloadFromPhone(activeSession.entries, targetDir);
      }
      setRefreshToken((n) => n + 1);
    } catch (err) {
      showToast(`Drop failed: ${(err as Error).message}`, 4000);
    }
  };

  const toggleTheme = async () => {
    const nextTheme = state.settings.theme === 'dark' ? 'light' : 'dark';
    await window.linkExplorer.updateSettings({ theme: nextTheme });
    await loadState();
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-badge">
            <ArrowLeftRight size={16} />
          </div>
          <span>LinkExplorer</span>
          <span className="badge-count">{state.settings.deviceName}</span>
        </div>

        <div className="status-pill">
          <span className={`dot ${connected ? 'online' : ''}`} />
          <span>
            {connected
              ? `${state.connectedRemote!.deviceName} • ${activeTransport}`
              : 'Waiting for Phone (Auto / Manual)'}
          </span>
        </div>

        <div className="topbar-actions">
          {activeTab === 'explorer' && (
            <>
              <button
                className={`btn ${paneLayout === 'dual' ? 'active' : ''}`}
                onClick={() => setPaneLayout('dual')}
              >
                <Columns2 size={14} /> Split View
              </button>
              <button
                className={`btn ${paneLayout === 'local' ? 'active' : ''}`}
                onClick={() => setPaneLayout('local')}
              >
                <Laptop size={14} /> PC Only
              </button>
              <button
                className={`btn ${paneLayout === 'remote' ? 'active' : ''}`}
                onClick={() => setPaneLayout('remote')}
              >
                <Smartphone size={14} /> Phone Only
              </button>
            </>
          )}
          <button className="btn" onClick={() => void toggleTheme()} title="Switch Dark/Light Theme">
            {state.settings.theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </header>

      <div className="main-body">
        <aside className="sidebar">
          <div>
            <div className="sidebar-section-title">Workspace</div>
            <button
              className={`nav-item ${activeTab === 'explorer' ? 'selected' : ''}`}
              onClick={() => setActiveTab('explorer')}
            >
              <span className="nav-item-left">
                <HardDrive size={15} />
                <span className="nav-item-label">File Explorer</span>
              </span>
            </button>
            <button
              className={`nav-item ${activeTab === 'connections' ? 'selected' : ''}`}
              onClick={() => setActiveTab('connections')}
            >
              <span className="nav-item-left">
                <Wifi size={15} />
                <span className="nav-item-label">Connections</span>
              </span>
              <span className="badge-count">{state.discoveredDevices.length}</span>
            </button>
            <button
              className={`nav-item ${activeTab === 'transfers' ? 'selected' : ''}`}
              onClick={() => setActiveTab('transfers')}
            >
              <span className="nav-item-left">
                <ArrowLeftRight size={15} />
                <span className="nav-item-label">Transfer Queue</span>
              </span>
              <span className="badge-count">{state.transfers.length}</span>
            </button>
            <button
              className={`nav-item ${activeTab === 'sync' ? 'selected' : ''}`}
              onClick={() => setActiveTab('sync')}
            >
              <span className="nav-item-left">
                <FolderSync size={15} />
                <span className="nav-item-label">Auto Folder Sync</span>
              </span>
            </button>
            <button
              className={`nav-item ${activeTab === 'continuity' ? 'selected' : ''}`}
              onClick={() => setActiveTab('continuity')}
            >
              <span className="nav-item-left">
                <Clipboard size={15} />
                <span className="nav-item-label">Clipboard & Mount</span>
              </span>
            </button>
            <button
              className={`nav-item ${activeTab === 'mirror' ? 'selected' : ''}`}
              onClick={() => setActiveTab('mirror')}
            >
              <span className="nav-item-left">
                <MonitorSmartphone size={15} />
                <span className="nav-item-label">Screen & Camera</span>
              </span>
            </button>
            <button
              className={`nav-item ${activeTab === 'analyzer' ? 'selected' : ''}`}
              onClick={() => setActiveTab('analyzer')}
            >
              <span className="nav-item-left">
                <PieChart size={15} />
                <span className="nav-item-label">Storage Analyzer</span>
              </span>
            </button>
          </div>

          <div>
            <div className="sidebar-section-title">This PC Drives</div>
            {localRoots.map((root) => (
              <button
                key={root.id}
                className={`nav-item ${localPath === root.path && activeTab === 'explorer' ? 'selected' : ''} ${
                  sidebarDropTarget === `local:${root.path}` ? 'drop-target-highlight' : ''
                }`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setSidebarDropTarget(`local:${root.path}`);
                  setDropHint(`Drop to ${root.label}`);
                }}
                onDragLeave={() => {
                  setSidebarDropTarget(null);
                  setDropHint(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleDropToDir('local', root.path, e);
                }}
                onClick={() => {
                  setActiveTab('explorer');
                  if (paneLayout === 'remote') setPaneLayout('dual');
                  setLocalPath(root.path);
                }}
              >
                <span className="nav-item-left">
                  <HardDrive size={14} />
                  <span className="nav-item-label">{root.label}</span>
                </span>
                {typeof root.freeBytes === 'number' && (
                  <span className="badge-count">{formatBytes(root.freeBytes)}</span>
                )}
              </button>
            ))}
          </div>

          <div>
            <div className="sidebar-section-title">Connected Phone</div>
            {!connected ? (
              <div style={{ padding: '4px 10px', fontSize: 12, color: 'var(--text-secondary)' }}>
                Not connected — open Connections tab to pair via USB, LAN, or QR.
              </div>
            ) : (
              remoteRoots.map((root) => (
                <button
                  key={root.id}
                  className={`nav-item ${remotePath === root.path && activeTab === 'explorer' ? 'selected' : ''} ${
                    sidebarDropTarget === `remote:${root.path}` ? 'drop-target-highlight' : ''
                  }`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setSidebarDropTarget(`remote:${root.path}`);
                    setDropHint(`Send to Phone ${root.label}`);
                  }}
                  onDragLeave={() => {
                    setSidebarDropTarget(null);
                    setDropHint(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleDropToDir('remote', root.path, e);
                  }}
                  onClick={() => {
                    setActiveTab('explorer');
                    if (paneLayout === 'local') setPaneLayout('dual');
                    setRemotePath(root.path);
                  }}
                >
                  <span className="nav-item-left">
                    <Smartphone size={14} />
                    <span className="nav-item-label">{root.label}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </aside>

        <main className="content-area">
          {toast && (
            <div
              style={{
                padding: '7px 14px',
                background: 'var(--accent-soft)',
                borderBottom: '1px solid var(--accent)',
                fontSize: 12
              }}
            >
              {toast}
            </div>
          )}

          {activeTab === 'explorer' && (
            <div className="explorer-split">
              {(paneLayout === 'dual' || paneLayout === 'local') && (
                <ExplorerPane
                  side="local"
                  title="This PC (Windows)"
                  connected={true}
                  currentPath={localPath}
                  roots={localRoots}
                  otherSidePath={connected ? remotePath : ''}
                  dragSession={dragSession}
                  onStartDrag={handleStartDrag}
                  onEndDrag={handleEndDrag}
                  onDropToDir={handleDropToDir}
                  onDropHint={setDropHint}
                  onPathChange={setLocalPath}
                  onPreview={(entry, side, list) => setPreviewTarget({ entry, entries: list, side })}
                  onTransferToOther={handleSendToPhone}
                  refreshToken={refreshToken}
                />
              )}
              {(paneLayout === 'dual' || paneLayout === 'remote') && (
                <ExplorerPane
                  side="remote"
                  title={connected ? `Phone (${state.connectedRemote!.deviceName})` : 'Phone (Disconnected)'}
                  connected={connected}
                  currentPath={remotePath}
                  roots={remoteRoots}
                  otherSidePath={localPath}
                  dragSession={dragSession}
                  onStartDrag={handleStartDrag}
                  onEndDrag={handleEndDrag}
                  onDropToDir={handleDropToDir}
                  onDropHint={setDropHint}
                  onPathChange={setRemotePath}
                  onPreview={(entry, side, list) => setPreviewTarget({ entry, entries: list, side })}
                  onTransferToOther={handleDownloadFromPhone}
                  refreshToken={refreshToken}
                />
              )}
            </div>
          )}

          {activeTab === 'connections' && <ConnectionsPanel state={state} onRefresh={loadState} />}
          {activeTab === 'transfers' && <TransfersPanel transfers={state.transfers} />}
          {activeTab === 'sync' && <SyncPanel state={state} onRefresh={loadState} />}
          {activeTab === 'continuity' && <ContinuityPanel state={state} onRefresh={loadState} />}
          {activeTab === 'mirror' && <MirrorCameraPanel state={state} />}
          {activeTab === 'analyzer' && (
            <AnalyzerPanel state={state} localRoots={localRoots} remoteRoots={remoteRoots} />
          )}
        </main>
      </div>

      {dropHint && <div className="drop-banner">{dropHint}</div>}

      {previewTarget && (
        <PreviewModal
          entry={previewTarget.entry}
          entries={previewTarget.entries}
          side={previewTarget.side}
          localPort={state.settings.port}
          onSelectEntry={(next) => setPreviewTarget((prev) => (prev ? { ...prev, entry: next } : null))}
          onClose={() => setPreviewTarget(null)}
        />
      )}
    </div>
  );
};
