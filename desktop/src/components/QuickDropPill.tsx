import React, { useEffect, useState } from 'react';
import { Smartphone, UploadCloud, X } from 'lucide-react';
import type { AppStateSnapshot } from '../types';

export const QuickDropPill: React.FC = () => {
  const [state, setState] = useState<AppStateSnapshot | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
    void window.linkExplorer.getState().then(setState);
    return window.linkExplorer.onStateChanged(() => {
      void window.linkExplorer.getState().then(setState);
    });
  }, []);

  const connected = Boolean(state?.connectedRemote);

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const paths = window.linkExplorer.getPathsForFiles(Array.from(e.dataTransfer.files || []));
    if (paths.length === 0) return;
    if (!connected) {
      setStatus('Connect phone first!');
      setTimeout(() => setStatus(null), 2500);
      return;
    }
    setStatus(`Sending ${paths.length} item(s)...`);
    try {
      const roots = await window.linkExplorer.remoteRoots();
      const dest = roots.find((r) => r.label === 'Downloads')?.path || roots[0]?.path || '/storage/emulated/0/Download';
      await window.linkExplorer.sendToPhone(paths, dest);
      setStatus(`Sent ${paths.length} item(s)!`);
    } catch (err) {
      setStatus((err as Error).message);
    }
    setTimeout(() => setStatus(null), 2500);
  };

  return (
    <div
      style={{
        height: '100vh',
        width: '100vw',
        background: dragActive ? 'var(--accent-soft)' : 'var(--bg-surface)',
        border: `2px ${dragActive ? 'dashed' : 'solid'} var(--accent)`,
        borderRadius: 14,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '8px 12px',
        userSelect: 'none'
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          // @ts-expect-error Electron draggable region CSS
          WebkitAppRegion: 'drag'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700 }}>
          <Smartphone size={13} color="#3b82f6" />
          <span>{connected ? state!.connectedRemote!.deviceName : 'LinkExplorer Drop'}</span>
        </div>
        <button
          className="btn"
          style={{
            padding: '2px 4px',
            // @ts-expect-error Electron non-drag button
            WebkitAppRegion: 'no-drag'
          }}
          onClick={() => void window.linkExplorer.toggleQuickDrop(false)}
          title="Hide Quick-Drop"
        >
          <X size={12} />
        </button>
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 11.5,
          color: status ? 'var(--success)' : 'var(--text-secondary)'
        }}
      >
        <UploadCloud size={14} />
        <span>{status || (connected ? 'Drop files here to send to Phone' : 'Waiting for Phone...')}</span>
      </div>
    </div>
  );
};
