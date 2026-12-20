import React, { useState } from 'react';
import { CopyCheck, HardDrive, PieChart, Search, Trash2 } from 'lucide-react';
import { formatBytes, type AppStateSnapshot, type StorageAnalysisResult, type StorageRoot } from '../types';

interface AnalyzerPanelProps {
  state: AppStateSnapshot;
  localRoots: StorageRoot[];
  remoteRoots: StorageRoot[];
}

export const AnalyzerPanel: React.FC<AnalyzerPanelProps> = ({ state, localRoots, remoteRoots }) => {
  const [targetSide, setTargetSide] = useState<'local' | 'remote'>('local');
  const [selectedRoot, setSelectedRoot] = useState(localRoots[0]?.path || '');
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<StorageAnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const roots = targetSide === 'local' ? localRoots : remoteRoots;
  const activeRoot = selectedRoot && roots.some((r) => r.path === selectedRoot) ? selectedRoot : roots[0]?.path || '';

  const runAnalysis = async () => {
    if (!activeRoot) return;
    setLoading(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res =
        targetSide === 'local'
          ? await window.linkExplorer.localAnalyze(activeRoot)
          : await window.linkExplorer.remoteAnalyze(activeRoot);
      setReport(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const deleteTargets = async (paths: string[]) => {
    if (paths.length === 0) return;
    const ok = window.confirm(`Delete ${paths.length} file(s)?`);
    if (!ok) return;
    if (targetSide === 'local') {
      await window.linkExplorer.localDelete(paths);
    } else {
      await window.linkExplorer.remoteDelete(paths);
    }
    setStatusMsg(`Deleted ${paths.length} file(s). Re-scanning...`);
    await runAnalysis();
  };

  const totalWastedBytes =
    report?.duplicateGroups.reduce((acc, g) => acc + g.size * (g.paths.length - 1), 0) || 0;

  return (
    <div className="panel-scroll">
      <div className="card">
        <div className="pane-title-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <PieChart size={16} />
            <strong>Storage Analyzer &amp; Duplicate Finder</strong>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              className="input"
              value={targetSide}
              onChange={(e) => {
                const next = e.target.value as 'local' | 'remote';
                setTargetSide(next);
                setReport(null);
              }}
            >
              <option value="local">This PC (Windows)</option>
              <option value="remote" disabled={!state.connectedRemote}>
                Connected Phone {state.connectedRemote ? `(${state.connectedRemote.deviceName})` : '(Offline)'}
              </option>
            </select>
            <select
              className="input"
              value={activeRoot}
              onChange={(e) => setSelectedRoot(e.target.value)}
              disabled={roots.length === 0}
            >
              {roots.map((r) => (
                <option key={r.id} value={r.path}>
                  {r.label} ({r.path})
                </option>
              ))}
            </select>
            <button className="btn primary" disabled={loading || !activeRoot} onClick={() => void runAnalysis()}>
              <Search size={14} /> {loading ? 'Scanning...' : 'Analyze & Find Duplicates'}
            </button>
          </div>
        </div>
        {error && <div style={{ color: 'var(--danger)' }}>{error}</div>}
        {statusMsg && <div style={{ color: 'var(--success)' }}>{statusMsg}</div>}
      </div>

      {report && (
        <>
          <div className="cards-grid">
            <div className="card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <HardDrive size={16} />
                <strong>Category Breakdown ({report.totalFiles} files • {formatBytes(report.totalBytes)})</strong>
              </div>
              {report.truncated && (
                <div style={{ fontSize: 11.5, color: 'var(--warning)' }}>
                  Scan capped at first 25,000 files for speed.
                </div>
              )}
              {report.categories.map((c) => {
                const pct = report.totalBytes > 0 ? Math.round((c.bytes / report.totalBytes) * 100) : 0;
                return (
                  <div key={c.category} style={{ display: 'grid', gap: 4 }}>
                    <div className="pane-title-row" style={{ fontSize: 12 }}>
                      <span style={{ textTransform: 'capitalize' }}>
                        <strong>{c.category}</strong> ({c.count} files)
                      </span>
                      <span>
                        {formatBytes(c.bytes)} ({pct}%)
                      </span>
                    </div>
                    <div className="progress-bar">
                      <div className="progress-fill" style={{ width: `${Math.max(pct, 2)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="card">
              <div className="pane-title-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <CopyCheck size={16} />
                  <strong>
                    Exact Duplicate Groups ({report.duplicateGroups.length}) — {formatBytes(totalWastedBytes)} Reclaimable
                  </strong>
                </div>
              </div>
              {report.duplicateGroups.length === 0 ? (
                <div style={{ color: 'var(--text-secondary)' }}>No duplicate files found in this folder!</div>
              ) : (
                report.duplicateGroups.map((grp) => (
                  <div
                    key={grp.hash}
                    style={{ padding: 10, borderRadius: 8, background: 'var(--bg-elevated)', display: 'grid', gap: 6 }}
                  >
                    <div className="pane-title-row">
                      <span>
                        <strong>{formatBytes(grp.size)}</strong> × {grp.paths.length} copies
                      </span>
                      <button
                        className="btn danger"
                        onClick={() => void deleteTargets(grp.paths.slice(1))}
                      >
                        <Trash2 size={13} /> Delete {grp.paths.length - 1} Extra(s)
                      </button>
                    </div>
                    {grp.paths.map((p, idx) => (
                      <div key={p} style={{ fontSize: 11.5, color: idx === 0 ? 'var(--success)' : 'var(--text-secondary)' }}>
                        {idx === 0 ? '[Keep] ' : '[Dup] '}
                        {p}
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="card">
            <strong>Top Largest Files ({report.largestFiles.length})</strong>
            {report.largestFiles.map((f) => (
              <div
                key={f.path}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '6px 10px',
                  borderRadius: 6,
                  background: 'var(--bg-elevated)'
                }}
              >
                <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  <strong>{f.name}</strong>{' '}
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{f.path}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="badge-count">{formatBytes(f.size)}</span>
                  <button className="btn danger" onClick={() => void deleteTargets([f.path])}>
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
