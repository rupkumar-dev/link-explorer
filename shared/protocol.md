# LinkExplorer Unified Protocol v1

All transports (`USB`, `LAN`, `PROXIMITY`, `WIFI_DIRECT`, `REMOTE`) carry the exact same authenticated HTTP + WebSocket API on port `47471` (configurable).

## 1. Discovery Packet (UDP Broadcast Port `47470`)
```json
{
  "protocol": "linkexplorer-v1",
  "deviceId": "uuid",
  "deviceName": "My-PC",
  "platform": "windows",
  "port": 47471,
  "wsPort": 47471,
  "capabilities": ["lan", "usb", "webdav", "clipboard", "sync"],
  "timestamp": 1734600000000
}
```

## 2. Pairing Handshake (Unauthenticated Setup Endpoints)
- `GET /api/ping` -> Device identity, platform, active capabilities (no file access).
- `POST /api/pair/request` -> Client sends `{ deviceId, deviceName, platform, pin? }`. Server displays/verifies 6-digit PIN or QR secret and issues a cryptographic bearer token (`token`), stored per trusted `deviceId`.
- `POST /api/pair/verify` -> Confirms trust & returns permissions `{ readOnly, allowedRoots, allowRemotePower, allowClipboard }`.

All other endpoints require header: `Authorization: Bearer <token>` (or query `?token=<token>` for `<video>`/`<img>` streaming).

## 3. File Explorer Endpoints
- `GET /api/roots` -> Lists drives (`C:\`, `D:\`, Internal Storage, SD Card) + quick folders (`Desktop`, `Downloads`, `Documents`, `Pictures`, `Videos`, `Music`) with free/total space.
- `GET /api/fs/list?path=...&sort=name&order=asc&showHidden=false` -> Returns normalized `FileEntry[]`.
- `GET /api/fs/search?root=...&query=...&limit=100` -> Recursive search across current root.
- `GET /api/fs/stat?path=...` -> Metadata + optional SHA-256 hash.
- `GET /api/fs/download?path=...` -> Supports HTTP `Range` (`206 Partial Content`) for live video/audio streaming & pause/resume transfers.
- `POST /api/fs/upload?destDir=...&name=...&offset=0` -> Chunked / resumable binary stream upload.
- `POST /api/fs/mkdir` `{ path }`
- `POST /api/fs/rename` `{ fromPath, toPath }`
- `POST /api/fs/copy` `{ sources: string[], destDir: string, move?: boolean }`
- `POST /api/fs/delete` `{ paths: string[] }` (respects Trash/Recycle Bin when safe, or delete).

## 4. Continuity & Control Endpoints + WebSocket (`/ws`)
- `GET /api/system/stats` -> CPU%, RAM%, Battery%, Storage%, Hostname, Active Transports.
- `POST /api/system/clipboard` `{ text }` / `GET /api/system/clipboard`.
- `POST /api/system/power` `{ action: "lock" | "sleep" | "notify" }` (requires explicit `allowRemotePower` permission).
- `POST /api/sync/diff` `{ rootPath, entries: [{ relPath, size, mtimeMs }] }` -> Incremental sync planner.
- WebSocket `/ws?token=...` pushes real-time events:
  - `clipboard:update`
  - `fs:changed`
  - `transfer:progress`
  - `device:stats`
  - `transport:status`
