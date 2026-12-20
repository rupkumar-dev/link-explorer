import React, { useEffect, useRef, useState } from 'react';
import { Camera, Download, MonitorSmartphone, Power, RefreshCw, RotateCcw, Send, Smartphone } from 'lucide-react';
import type { AppStateSnapshot } from '../types';

export const MirrorCameraPanel: React.FC<{ state: AppStateSnapshot }> = ({ state }) => {
  const connected = Boolean(state.connectedRemote);
  const [mirrorMode, setMirrorMode] = useState<'adb' | 'stream'>('adb');
  const [mirrorActive, setMirrorActive] = useState(false);
  const [screenData, setScreenData] = useState<{ dataUrl: string; width: number; height: number } | null>(null);
  const [streamUrl, setStreamUrl] = useState('');
  const [remoteText, setRemoteText] = useState('');

  const [cameraActive, setCameraActive] = useState(false);
  const [useFrontCam, setUseFrontCam] = useState(false);
  const [cameraUrl, setCameraUrl] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!mirrorActive || mirrorMode !== 'adb') return;
    let alive = true;
    async function tick() {
      while (alive) {
        const shot = await window.linkExplorer.adbScreenshot().catch(() => null);
        if (alive && shot) setScreenData(shot);
        await new Promise((r) => setTimeout(r, 220));
      }
    }
    void tick();
    return () => {
      alive = false;
    };
  }, [mirrorActive, mirrorMode]);

  const startMirrorStream = async () => {
    if (!connected) return;
    const url = await window.linkExplorer.remoteScreenStreamUrl();
    setStreamUrl(url);
    setMirrorMode('stream');
    setMirrorActive(true);
  };

  const toPhoneCoords = (e: React.MouseEvent<HTMLImageElement>) => {
    const el = imgRef.current;
    const w = screenData?.width || 1080;
    const h = screenData?.height || 2400;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x: rx * w, y: ry * h };
  };

  const handleToggleCamera = async (front = useFrontCam) => {
    if (!connected) return;
    try {
      await window.linkExplorer.remoteStartCamera(front);
      const url = await window.linkExplorer.remoteCameraStreamUrl();
      setUseFrontCam(front);
      setCameraUrl(url);
      setCameraActive(true);
      setStatusMsg(`Phone ${front ? 'Front' : 'Back'} camera streaming.`);
    } catch (err) {
      setStatusMsg((err as Error).message);
    }
  };

  const handleStopCamera = async () => {
    await window.linkExplorer.remoteStopCamera().catch(() => {});
    setCameraActive(false);
    setCameraUrl('');
  };

  const handleSnapCamera = async () => {
    try {
      const saved = await window.linkExplorer.remoteSnapCamera();
      setStatusMsg(`Snapshot saved to ${saved}`);
    } catch (err) {
      setStatusMsg((err as Error).message);
    }
  };

  return (
    <div className="panel-scroll">
      {statusMsg && (
        <div className="card" style={{ borderColor: 'var(--accent)' }}>
          <span>{statusMsg}</span>
        </div>
      )}

      <div className="cards-grid">
        {/* Phone Screen Mirror & Remote Control */}
        <div className="card">
          <div className="pane-title-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <MonitorSmartphone size={16} />
              <strong>Phone Screen Mirror & Remote Touch</strong>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className={`btn ${mirrorActive && mirrorMode === 'adb' ? 'primary' : ''}`}
                onClick={() => {
                  if (mirrorActive && mirrorMode === 'adb') setMirrorActive(false);
                  else {
                    setMirrorMode('adb');
                    setMirrorActive(true);
                  }
                }}
              >
                {mirrorActive && mirrorMode === 'adb' ? 'Stop USB Mirror' : 'Start USB Mirror'}
              </button>
              <button
                className={`btn ${mirrorActive && mirrorMode === 'stream' ? 'primary' : ''}`}
                disabled={!connected}
                onClick={() => {
                  if (mirrorActive && mirrorMode === 'stream') setMirrorActive(false);
                  else void startMirrorStream();
                }}
              >
                {mirrorActive && mirrorMode === 'stream' ? 'Stop Stream' : 'Wi-Fi Stream'}
              </button>
            </div>
          </div>

          <div
            style={{
              background: 'var(--bg-base)',
              borderRadius: 8,
              minHeight: 360,
              display: 'grid',
              placeItems: 'center',
              overflow: 'hidden',
              border: '1px solid var(--border)'
            }}
          >
            {!mirrorActive ? (
              <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-secondary)' }}>
                <Smartphone size={36} />
                <p>
                  Click <strong>Start USB Mirror</strong> to view &amp; control your USB-connected phone (click to tap,
                  drag to swipe), or start <strong>Screen Mirror</strong> on Phone app for Wi-Fi MJPEG streaming.
                </p>
                <button
                  className="btn"
                  onClick={() => void window.linkExplorer.launchScrcpy().then((r) => setStatusMsg(r.message))}
                >
                  Launch scrcpy (if installed)
                </button>
              </div>
            ) : mirrorMode === 'stream' ? (
              <img src={streamUrl} alt="Phone Screen Stream" style={{ maxHeight: 480, maxWidth: '100%' }} />
            ) : screenData ? (
              <img
                ref={imgRef}
                src={screenData.dataUrl}
                alt="Phone Screen"
                draggable={false}
                style={{ maxHeight: 480, maxWidth: '100%', cursor: 'crosshair', userSelect: 'none' }}
                onMouseDown={(e) => {
                  dragStartRef.current = toPhoneCoords(e);
                }}
                onMouseUp={(e) => {
                  const start = dragStartRef.current;
                  dragStartRef.current = null;
                  if (!start) return;
                  const end = toPhoneCoords(e);
                  const dist = Math.hypot(end.x - start.x, end.y - start.y);
                  if (dist < 18) {
                    void window.linkExplorer.adbTap(end.x, end.y);
                  } else {
                    void window.linkExplorer.adbSwipe(start.x, start.y, end.x, end.y);
                  }
                }}
              />
            ) : (
              <span style={{ color: 'var(--text-secondary)' }}>Waiting for phone screen frame via USB ADB...</span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => void window.linkExplorer.adbKey(4)}>
              Back
            </button>
            <button className="btn" onClick={() => void window.linkExplorer.adbKey(3)}>
              Home
            </button>
            <button className="btn" onClick={() => void window.linkExplorer.adbKey(187)}>
              Recents
            </button>
            <button className="btn" onClick={() => void window.linkExplorer.adbKey(26)}>
              <Power size={13} /> Wake/Sleep
            </button>
            <form
              style={{ flex: 1, display: 'flex', gap: 4, minWidth: 160 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!remoteText.trim()) return;
                void window.linkExplorer.adbText(remoteText);
                setRemoteText('');
              }}
            >
              <input
                className="input"
                style={{ flex: 1 }}
                placeholder="Type text onto phone..."
                value={remoteText}
                onChange={(e) => setRemoteText(e.target.value)}
              />
              <button className="btn primary" type="submit">
                <Send size={13} />
              </button>
            </form>
          </div>
        </div>

        {/* Phone Camera as PC Webcam / Document Scanner */}
        <div className="card">
          <div className="pane-title-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Camera size={16} />
              <strong>Phone Camera (PC Webcam &amp; Document Snap)</strong>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className="btn primary"
                disabled={!connected}
                onClick={() => (cameraActive ? void handleStopCamera() : void handleToggleCamera(useFrontCam))}
              >
                {cameraActive ? 'Stop Camera' : 'Start Camera'}
              </button>
              {cameraActive && (
                <button className="btn" onClick={() => void handleToggleCamera(!useFrontCam)}>
                  <RotateCcw size={13} /> Flip ({useFrontCam ? 'Back' : 'Front'})
                </button>
              )}
            </div>
          </div>

          <div
            style={{
              background: 'var(--bg-base)',
              borderRadius: 8,
              minHeight: 360,
              display: 'grid',
              placeItems: 'center',
              overflow: 'hidden',
              border: '1px solid var(--border)'
            }}
          >
            {cameraActive && cameraUrl ? (
              <img src={cameraUrl} alt="Phone Camera" style={{ maxHeight: 480, maxWidth: '100%' }} />
            ) : (
              <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-secondary)' }}>
                <Camera size={36} />
                <p>
                  Stream your Phone&apos;s Back or Front camera straight into LinkExplorer, snap photos/documents to PC
                  Downloads, or paste the MJPEG URL into OBS Studio as a Webcam source!
                </p>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={!cameraActive} onClick={() => void handleSnapCamera()}>
              <Download size={14} /> Snap Photo to PC Downloads
            </button>
            <button
              className="btn"
              disabled={!cameraUrl}
              onClick={async () => {
                await navigator.clipboard.writeText(cameraUrl);
                setStatusMsg('Copied MJPEG Webcam URL for OBS / VLC!');
              }}
            >
              <RefreshCw size={14} /> Copy OBS Webcam URL
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
