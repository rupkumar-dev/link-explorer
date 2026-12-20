import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Archive,
  CheckSquare,
  Edit3,
  Eye,
  File,
  FileText,
  Film,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Music,
  RefreshCw,
  Search,
  Send,
  Table2,
  Trash2
} from 'lucide-react';
import { formatBytes, type FileEntry, type StorageRoot } from '../types';
import { resolveDropAction, type DragSession } from '../utils/dragDrop';

interface ExplorerPaneProps {
  side: 'local' | 'remote';
  title: string;
  connected: boolean;
  currentPath: string;
  roots: StorageRoot[];
  otherSidePath: string;
  dragSession: DragSession | null;
  onStartDrag: (session: DragSession, e: React.DragEvent) => void;
  onEndDrag: () => void;
  onDropToDir: (targetSide: 'local' | 'remote', targetDir: string, e: React.DragEvent) => void;
  onDropHint: (hint: string | null) => void;
  onPathChange: (nextPath: string) => void;
  onPreview: (entry: FileEntry, side: 'local' | 'remote', entries: FileEntry[]) => void;
  onTransferToOther: (entries: FileEntry[]) => Promise<void>;
  refreshToken: number;
}

type ViewMode = 'details' | 'grid' | 'compact';

function FileIcon({ entry, size = 18 }: { entry: FileEntry; size?: number }) {
  if (entry.isDir) return <Folder size={size} color="#f59e0b" fill="#f59e0b33" />;
  switch (entry.mimeCategory) {
    case 'image':
      return <ImageIcon size={size} color="#38bdf8" />;
    case 'video':
      return <Film size={size} color="#a855f7" />;
    case 'audio':
      return <Music size={size} color="#10b981" />;
    case 'pdf':
    case 'text':
      return <FileText size={size} color="#60a5fa" />;
    case 'archive':
      return <Archive size={size} color="#fb923c" />;
    default:
      return <File size={size} color="#94a3b8" />;
  }
}

const thumbCache = new Map<string, string>();

function EntryThumb({ entry, side }: { entry: FileEntry; side: 'local' | 'remote' }) {
  const isMedia = !entry.isDir && (entry.mimeCategory === 'image' || entry.mimeCategory === 'video');
  const cacheKey = `${side}:${entry.path}:${entry.mtimeMs}`;
  const [src, setSrc] = useState<string | null>(() => (isMedia ? thumbCache.get(cacheKey) || null : null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isMedia || src || failed) return;
    let cancelled = false;
    async function load() {
      try {
        const nextUrl =
          side === 'local'
            ? await window.linkExplorer.localThumbnail(entry.path, 240)
            : await window.linkExplorer.remoteThumbnailUrl(entry.path, 240);
        if (!cancelled && nextUrl) {
          thumbCache.set(cacheKey, nextUrl);
          setSrc(nextUrl);
        } else if (!cancelled) {
          setFailed(true);
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [cacheKey, entry.path, failed, isMedia, side, src]);

  if (isMedia && src && !failed) {
    return (
      <div
        style={{
          width: 78,
          height: 62,
          borderRadius: 6,
          overflow: 'hidden',
          background: 'var(--bg-base)',
          display: 'grid',
          placeItems: 'center'
        }}
      >
        <img
          src={src}
          alt={entry.name}
          loading="lazy"
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      </div>
    );
  }
  return <FileIcon entry={entry} size={34} />;
}

export const ExplorerPane: React.FC<ExplorerPaneProps> = ({
  side,
  title,
  connected,
  currentPath,
  roots,
  otherSidePath,
  dragSession,
  onStartDrag,
  onEndDrag,
  onDropToDir,
  onDropHint,
  onPathChange,
  onPreview,
  onTransferToOther,
  refreshToken
}) => {
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<ViewMode>('details');
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'mtime' | 'type'>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState('');
  const [hoverDropTarget, setHoverDropTarget] = useState<string | null>(null);
  const [paneDropState, setPaneDropState] = useState<'none' | 'valid' | 'invalid'>('none');
  const [stageHint, setStageHint] = useState<string | null>(null);

  const triggerPrestage = (items: FileEntry[]) => {
    if (side !== 'remote' || !connected || items.length === 0) return;
    const payload = items.map((x) => ({
      path: x.path,
      name: x.name,
      isDir: x.isDir,
      size: x.size,
      mtimeMs: x.mtimeMs
    }));
    const existing = window.linkExplorer.getStagedSync(payload);
    if (existing && existing.length > 0) {
      setStageHint('Ready to drag onto Desktop / Explorer');
      return;
    }
    setStageHint('Staging for Windows drag-out...');
    void window.linkExplorer.prestagePhone(payload).then((res) => {
      if (res.ready) setStageHint('Ready to drag onto Desktop / Explorer');
      else setStageHint(res.skippedReason || null);
    });
  };

  const api = side === 'local'
    ? {
        list: window.linkExplorer.localList,
        search: window.linkExplorer.localSearch,
        mkdir: window.linkExplorer.localMkdir,
        rename: window.linkExplorer.localRename,
        del: window.linkExplorer.localDelete
      }
    : {
        list: window.linkExplorer.remoteList,
        search: window.linkExplorer.remoteSearch,
        mkdir: window.linkExplorer.remoteMkdir,
        rename: window.linkExplorer.remoteRename,
        del: window.linkExplorer.remoteDelete
      };

  const loadDir = async (target: string, pushHistory = false) => {
    if (side === 'remote' && !connected) {
      setEntries([]);
      setError('Phone not connected yet.');
      return;
    }
    setLoading(true);
    setError(null);
    setSearching(false);
    try {
      const res = await api.list(target, { sort: sortBy, order: sortOrder });
      setEntries(res.entries);
      setParentPath(res.parentPath);
      setSelected(new Set());
      setPathDraft(res.path);
      if (res.path !== currentPath) {
        onPathChange(res.path);
      }
      if (pushHistory) {
        const nextHist = history.slice(0, histIdx + 1).concat(res.path);
        setHistory(nextHist);
        setHistIdx(nextHist.length - 1);
      } else if (history.length === 0) {
        setHistory([res.path]);
        setHistIdx(0);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (side === 'remote' && !connected) {
      setEntries([]);
      return;
    }
    if (currentPath) {
      void loadDir(currentPath, false);
    } else if (roots.length > 0) {
      void loadDir(roots[0].path, true);
    } else if (side === 'local') {
      void loadDir('', true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPath, connected, sortBy, sortOrder, refreshToken, roots.length]);

  const navigateTo = (target: string) => {
    onPathChange(target);
    void loadDir(target, true);
  };

  const goBack = () => {
    if (histIdx > 0) {
      const prev = history[histIdx - 1];
      setHistIdx(histIdx - 1);
      onPathChange(prev);
      void loadDir(prev, false);
    }
  };

  const goForward = () => {
    if (histIdx < history.length - 1) {
      const next = history[histIdx + 1];
      setHistIdx(histIdx + 1);
      onPathChange(next);
      void loadDir(next, false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      void loadDir(currentPath, false);
      return;
    }
    setLoading(true);
    setSearching(true);
    setError(null);
    try {
      const found = await api.search(currentPath, searchQuery.trim());
      setEntries(found);
      setSelected(new Set());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const toggleSelect = (itemPath: string, multi: boolean) => {
    setSelected((prev) => {
      const next = new Set(multi ? prev : []);
      if (next.has(itemPath)) next.delete(itemPath);
      else next.add(itemPath);
      return next;
    });
  };

  const selectedEntries = entries.filter((e) => selected.has(e.path));

  const handleNewFolder = async () => {
    const name = window.prompt('New folder name:');
    if (!name?.trim()) return;
    const sep = currentPath.includes('\\') ? '\\' : '/';
    const base = currentPath.endsWith(sep) ? currentPath : `${currentPath}${sep}`;
    await api.mkdir(`${base}${name.trim()}`);
    await loadDir(currentPath, false);
  };

  const handleRename = async () => {
    if (selectedEntries.length !== 1) return;
    const target = selectedEntries[0];
    const nextName = window.prompt('Rename to:', target.name);
    if (!nextName?.trim() || nextName === target.name) return;
    const sep = target.path.includes('\\') ? '\\' : '/';
    const dir = target.path.slice(0, target.path.lastIndexOf(sep));
    await api.rename(target.path, `${dir}${sep}${nextName.trim()}`);
    await loadDir(currentPath, false);
  };

  const handleDelete = async () => {
    if (selectedEntries.length === 0) return;
    const ok = window.confirm(`Delete ${selectedEntries.length} selected item(s)?`);
    if (!ok) return;
    await api.del(selectedEntries.map((s) => s.path));
    await loadDir(currentPath, false);
  };

  const breadcrumbs = currentPath
    ? currentPath.split(/[\\/]+/).filter(Boolean)
    : [];

  const buildCrumbPath = (idx: number): string => {
    if (currentPath.includes('\\')) {
      const parts = breadcrumbs.slice(0, idx + 1);
      return parts.length === 1 && parts[0].endsWith(':') ? `${parts[0]}\\` : parts.join('\\');
    }
    return `/${breadcrumbs.slice(0, idx + 1).join('/')}`;
  };

  const handleBreadcrumbClick = (idx: number) => {
    navigateTo(buildCrumbPath(idx));
  };

  const handleItemMouseDown = (entry: FileEntry) => {
    if (side !== 'remote') return;
    const items = selected.has(entry.path) ? selectedEntries : [entry];
    triggerPrestage(items);
  };

  const handleItemDragStart = (entry: FileEntry, e: React.DragEvent) => {
    const dragged = selected.has(entry.path) ? selectedEntries : [entry];
    if (!selected.has(entry.path)) {
      setSelected(new Set([entry.path]));
    }
    onStartDrag({ sourceSide: side, sourceDir: currentPath, entries: dragged }, e);
  };

  const handleTargetDragOver = (targetDir: string, e: React.DragEvent, isSpecificTarget: boolean) => {
    if (side === 'remote' && !connected) return;
    e.preventDefault();
    if (isSpecificTarget) e.stopPropagation();

    const extCount = e.dataTransfer?.items?.length || 0;
    const fakeExternal = !dragSession && extCount > 0 ? Array(extCount).fill('external') : [];
    const action = resolveDropAction({
      session: dragSession,
      externalPaths: fakeExternal,
      targetSide: side,
      targetDir,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey
    });

    e.dataTransfer.dropEffect = !action.valid ? 'none' : action.mode === 'move' ? 'move' : 'copy';
    if (isSpecificTarget) {
      setHoverDropTarget(targetDir);
      setPaneDropState('none');
    } else {
      setHoverDropTarget(null);
      setPaneDropState(action.valid ? 'valid' : 'invalid');
    }
    onDropHint(`${action.label} → ${targetDir}`);
  };

  const handleTargetDrop = (targetDir: string, e: React.DragEvent, isSpecificTarget: boolean) => {
    if (side === 'remote' && !connected) return;
    e.preventDefault();
    if (isSpecificTarget) e.stopPropagation();
    setHoverDropTarget(null);
    setPaneDropState('none');
    onDropHint(null);
    onDropToDir(side, targetDir, e);
  };

  const clearDragHover = () => {
    setHoverDropTarget(null);
    setPaneDropState('none');
    onDropHint(null);
  };

  return (
    <section
      className={`explorer-pane ${
        paneDropState === 'valid'
          ? 'pane-drop-active'
          : paneDropState === 'invalid'
            ? 'pane-drop-invalid'
            : ''
      }`}
    >
      <div className="pane-header">
        <div className="pane-title-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <strong>{title}</strong>
            {searching && <span className="badge-count">Search: {entries.length}</span>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button className={`btn ${viewMode === 'details' ? 'active' : ''}`} onClick={() => setViewMode('details')} title="Details View">
              <Table2 size={14} />
            </button>
            <button className={`btn ${viewMode === 'grid' ? 'active' : ''}`} onClick={() => setViewMode('grid')} title="Grid View">
              <LayoutGrid size={14} />
            </button>
            <button className={`btn ${viewMode === 'compact' ? 'active' : ''}`} onClick={() => setViewMode('compact')} title="Compact View">
              <List size={14} />
            </button>
          </div>
        </div>

        <div className="pane-toolbar">
          <button className="btn" onClick={goBack} disabled={histIdx <= 0} title="Back">
            <ArrowLeft size={14} />
          </button>
          <button className="btn" onClick={goForward} disabled={histIdx >= history.length - 1} title="Forward">
            <ArrowRight size={14} />
          </button>
          <button className="btn" onClick={() => parentPath && navigateTo(parentPath)} disabled={!parentPath} title="Up">
            <ArrowUp size={14} />
          </button>
          <button className="btn" onClick={() => void loadDir(currentPath, false)} title="Refresh">
            <RefreshCw size={14} />
          </button>

          {editingPath ? (
            <form
              style={{ flex: 1, display: 'flex', gap: 4 }}
              onSubmit={(e) => {
                e.preventDefault();
                setEditingPath(false);
                navigateTo(pathDraft);
              }}
            >
              <input
                className="input"
                style={{ flex: 1 }}
                value={pathDraft}
                onChange={(e) => setPathDraft(e.target.value)}
                onBlur={() => setEditingPath(false)}
                autoFocus
              />
            </form>
          ) : (
            <div className="breadcrumb-bar" onDoubleClick={() => setEditingPath(true)} title="Double-click to type path">
              {breadcrumbs.length === 0 ? (
                <span style={{ color: 'var(--text-secondary)' }}>/</span>
              ) : (
                breadcrumbs.map((seg, i) => {
                  const crumbPath = buildCrumbPath(i);
                  return (
                    <React.Fragment key={`${seg}-${i}`}>
                      {i > 0 && <span style={{ color: 'var(--text-secondary)' }}>/</span>}
                      <button
                        className={`crumb-btn ${hoverDropTarget === crumbPath ? 'drop-target-highlight' : ''}`}
                        onClick={() => handleBreadcrumbClick(i)}
                        onDragOver={(e) => handleTargetDragOver(crumbPath, e, true)}
                        onDragLeave={() => setHoverDropTarget(null)}
                        onDrop={(e) => handleTargetDrop(crumbPath, e, true)}
                      >
                        {seg}
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>
          )}

          <form onSubmit={handleSearch} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input
              className="input"
              style={{ width: 150 }}
              placeholder="Search files..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <button className="btn" type="submit" title="Search">
              <Search size={14} />
            </button>
          </form>
        </div>

        <div className="pane-toolbar">
          <button className="btn" onClick={() => void handleNewFolder()} disabled={side === 'remote' && !connected}>
            <FolderPlus size={14} /> New Folder
          </button>
          <button
            className="btn primary"
            disabled={selectedEntries.length === 0 || !otherSidePath}
            onClick={() => void onTransferToOther(selectedEntries)}
          >
            <Send size={14} /> {side === 'local' ? 'Send to Phone' : 'Download to PC'} ({selectedEntries.length})
          </button>
          <button
            className="btn"
            disabled={selectedEntries.length !== 1 || selectedEntries[0].isDir}
            onClick={() => selectedEntries[0] && onPreview(selectedEntries[0], side, entries)}
          >
            <Eye size={14} /> Preview
          </button>
          <button className="btn" disabled={selectedEntries.length !== 1} onClick={() => void handleRename()}>
            <Edit3 size={14} /> Rename
          </button>
          <button className="btn danger" disabled={selectedEntries.length === 0} onClick={() => void handleDelete()}>
            <Trash2 size={14} /> Delete
          </button>
          <button
            className="btn"
            onClick={() => {
              if (selected.size === entries.length) setSelected(new Set());
              else setSelected(new Set(entries.map((e) => e.path)));
            }}
          >
            <CheckSquare size={14} /> All
          </button>
          <select
            className="input"
            value={`${sortBy}:${sortOrder}`}
            onChange={(e) => {
              const [s, o] = e.target.value.split(':') as ['name' | 'size' | 'mtime' | 'type', 'asc' | 'desc'];
              setSortBy(s);
              setSortOrder(o);
            }}
          >
            <option value="name:asc">Name (A-Z)</option>
            <option value="name:desc">Name (Z-A)</option>
            <option value="mtime:desc">Newest First</option>
            <option value="size:desc">Largest First</option>
            <option value="type:asc">Type</option>
          </select>
        </div>
      </div>

      <div
        className="file-scroll"
        onDragOver={(e) => handleTargetDragOver(currentPath, e, false)}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            clearDragHover();
          }
        }}
        onDrop={(e) => handleTargetDrop(currentPath, e, false)}
      >
        {error && (
          <div className="card" style={{ borderColor: 'var(--warning)', marginBottom: 10 }}>
            <span>{error}</span>
          </div>
        )}
        {loading ? (
          <div style={{ padding: 24, color: 'var(--text-secondary)' }}>Loading directory...</div>
        ) : entries.length === 0 ? (
          <div style={{ padding: 24, color: 'var(--text-secondary)' }}>
            {side === 'remote' && !connected
              ? 'Connect your Android phone (USB, LAN, Wi-Fi Direct, or Manual IP) to browse phone storage.'
              : 'This folder is empty.'}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="file-grid">
            {entries.map((entry) => (
              <div
                key={entry.path}
                draggable
                onMouseDown={() => handleItemMouseDown(entry)}
                onDragStart={(e) => handleItemDragStart(entry, e)}
                onDragEnd={onEndDrag}
                onDragOver={entry.isDir ? (e) => handleTargetDragOver(entry.path, e, true) : undefined}
                onDragLeave={entry.isDir ? () => setHoverDropTarget(null) : undefined}
                onDrop={entry.isDir ? (e) => handleTargetDrop(entry.path, e, true) : undefined}
                className={`grid-card ${selected.has(entry.path) ? 'selected' : ''} ${
                  hoverDropTarget === entry.path ? 'drop-target-highlight' : ''
                }`}
                onClick={(e) => toggleSelect(entry.path, e.ctrlKey || e.metaKey)}
                onDoubleClick={() => {
                  if (entry.isDir) navigateTo(entry.path);
                  else onPreview(entry, side, entries);
                }}
              >
                <EntryThumb entry={entry} side={side} />
                <div className="grid-card-name">{entry.name}</div>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  {entry.isDir ? 'Folder' : formatBytes(entry.size)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <table className="file-table">
            <thead>
              <tr>
                <th>Name</th>
                {viewMode === 'details' && <th>Modified</th>}
                {viewMode === 'details' && <th>Type</th>}
                <th>Size</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr
                  key={entry.path}
                  draggable
                  onMouseDown={() => handleItemMouseDown(entry)}
                  onDragStart={(e) => handleItemDragStart(entry, e)}
                  onDragEnd={onEndDrag}
                  onDragOver={entry.isDir ? (e) => handleTargetDragOver(entry.path, e, true) : undefined}
                  onDragLeave={entry.isDir ? () => setHoverDropTarget(null) : undefined}
                  onDrop={entry.isDir ? (e) => handleTargetDrop(entry.path, e, true) : undefined}
                  className={`file-row ${selected.has(entry.path) ? 'selected' : ''} ${
                    hoverDropTarget === entry.path ? 'drop-target-highlight' : ''
                  }`}
                  onClick={(e) => toggleSelect(entry.path, e.ctrlKey || e.metaKey)}
                  onDoubleClick={() => {
                    if (entry.isDir) navigateTo(entry.path);
                    else onPreview(entry, side, entries);
                  }}
                >
                  <td>
                    <div className="file-name-cell">
                      <FileIcon entry={entry} size={16} />
                      <span>{entry.name}</span>
                    </div>
                  </td>
                  {viewMode === 'details' && (
                    <td style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
                      {new Date(entry.mtimeMs).toLocaleString()}
                    </td>
                  )}
                  {viewMode === 'details' && (
                    <td style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
                      {entry.isDir ? 'Folder' : entry.ext.toUpperCase() || 'File'}
                    </td>
                  )}
                  <td style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
                    {entry.isDir ? '—' : formatBytes(entry.size)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="pane-footer">
        <span>
          {entries.length} item(s) • {selected.size} selected
        </span>
        {side === 'remote' && stageHint && (
          <span style={{ color: stageHint.startsWith('Ready') ? 'var(--success)' : 'var(--text-secondary)' }}>
            {stageHint}
          </span>
        )}
        {side === 'local' && selectedEntries.length === 1 && (
          <button
            className="btn"
            style={{ padding: '2px 8px' }}
            onClick={() => void window.linkExplorer.localOpenInOs(selectedEntries[0].path)}
          >
            <ArrowUpRight size={12} /> Open in Windows
          </button>
        )}
      </div>
    </section>
  );
};
