import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { formatBytes, type FileEntry } from '../types';

interface PreviewModalProps {
  entry: FileEntry;
  side: 'local' | 'remote';
  localPort: number;
  onClose: () => void;
}

export const PreviewModal: React.FC<PreviewModalProps> = ({ entry, side, onClose }) => {
  const [url, setUrl] = useState<string>('');
  const [textContent, setTextContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function resolve() {
      try {
        if (side === 'remote') {
          const previewUrl = await window.linkExplorer.remotePreviewUrl(entry.path);
          if (cancelled) return;
          setUrl(previewUrl);
          if (entry.mimeCategory === 'text' && entry.size <= 512 * 1024) {
            const resp = await fetch(previewUrl);
            const text = await resp.text();
            if (!cancelled) setTextContent(text);
          }
        } else {
          const fileUrl = `file:///${entry.path.replace(/\\/g, '/')}`;
          setUrl(fileUrl);
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    }
    void resolve();
    return () => {
      cancelled = true;
    };
  }, [entry, side]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <strong>{entry.name}</strong>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {side === 'local' ? 'This PC' : 'Phone'} • {formatBytes(entry.size)} •{' '}
              {new Date(entry.mtimeMs).toLocaleString()}
            </div>
          </div>
          <button className="btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          {error && <div style={{ color: 'var(--danger)' }}>{error}</div>}
          {!error && entry.mimeCategory === 'image' && url && (
            <img src={url} alt={entry.name} style={{ maxWidth: '100%', maxHeight: '68vh', borderRadius: 8 }} />
          )}
          {!error && entry.mimeCategory === 'video' && url && (
            <video src={url} controls style={{ width: '100%', maxHeight: '68vh', borderRadius: 8 }} />
          )}
          {!error && entry.mimeCategory === 'audio' && url && (
            <audio src={url} controls style={{ width: '100%' }} />
          )}
          {!error && entry.mimeCategory === 'pdf' && url && (
            <iframe src={url} title={entry.name} style={{ width: '100%', height: '65vh', border: 'none' }} />
          )}
          {!error && entry.mimeCategory === 'text' && (
            <pre
              style={{
                background: 'var(--bg-base)',
                padding: 12,
                borderRadius: 8,
                overflow: 'auto',
                maxHeight: '65vh',
                margin: 0
              }}
            >
              {textContent ??
                (side === 'local'
                  ? 'Click "Open in Windows" in the explorer footer to open large local files with your default editor.'
                  : 'Loading text preview...')}
            </pre>
          )}
          {!error && !['image', 'video', 'audio', 'pdf', 'text'].includes(entry.mimeCategory) && (
            <div>
              <p>Live preview is not available for `{entry.ext || 'this'}` files.</p>
              <p style={{ color: 'var(--text-secondary)' }}>Path: {entry.path}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
