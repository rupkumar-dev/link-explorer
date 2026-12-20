# LinkExplorer — Unified PC ↔ Phone File Explorer & Continuity Bridge

**LinkExplorer** is a cross-platform (**Windows Desktop + Native Android**) unified File Explorer and device-bridge application designed so both PC and Phone share the **same File Explorer layout**, seamless **Auto + Manual multi-transport connectivity**, and **Windows-Explorer-grade Drag & Drop** (inside and outside the app).

---

## Features

### 1. Unified File Explorer (Same Layout on Windows & Android)
* **Single & Dual-Pane Split View:** Browse **This PC** (`C:`, `D:`, `Desktop`, `Downloads`, `Documents`, `Pictures`, `Videos`, `Music`) and **Connected Phone** (`Internal Storage`, `SD Card`, `DCIM/Camera`, `Downloads`) side by side.
* **View Modes & Navigation:** Details table, Grid cards, Compact list, clickable Breadcrumbs, Back/Forward/Up history, live recursive Search, Sort, Multi-select, and Dark/Light themes.
* **Full File Operations & Live Preview:** Create folders, Rename, Copy/Move, Delete (Recycle Bin on Windows), and built-in **HTTP Range (`206`) live streaming/preview** for images, videos, audio, PDFs, and text/code files without waiting to download first.
* **Optional Native Windows Explorer Mount:** Built-in local WebDAV bridge (`127.0.0.1:47475`) to mount your connected phone inside Windows **This PC**.

### 2. Universal Connectivity Engine (Auto Priority + Manual Control)
LinkExplorer automatically selects the best available link (or lets you switch manually via IP/Port, QR Code, or 6-digit PIN):
1. **USB Cable (`USB` — 100% Offline, Ultra Fast):** Auto-detects Android via `adb` and creates bidirectional tunnels (`adb forward 47472 -> 47471` & `adb reverse 47473 -> 47471`) with automatic loopback USB pairing — works even on PCs without Wi-Fi or Bluetooth hardware.
2. **Local Network (`LAN` — PC Ethernet/Wi-Fi + Phone Wi-Fi):** Zero-config UDP discovery (`47470`) + manual IP/Port + QR Code & 6-digit PIN pairing.
3. **BLE Proximity Auto-Trigger (`PROXIMITY`):** Configurable RSSI distance (`Near ~1m`, `Desk ~2m`, `Room ~5m`) when Bluetooth hardware is present.
4. **Wi-Fi Direct / Hotspot (`WIFI_DIRECT`):** Direct P2P wireless group/peer discovery when no router is available.
5. **Bluetooth Classic (`BT_CLASSIC`):** RFCOMM offline wireless file fallback.
6. **Remote Relay (`REMOTE`):** Optional user-configured encrypted relay URL (`wss://...`).

### 3. Windows-Explorer-Style Drag & Drop (Inside & Outside App)
* **PC ↔ Phone Split Drop:** Drag files or entire folders recursively between PC and Phone panes, onto specific subfolders, Breadcrumb segments, or Sidebar drives/roots.
* **Smart Move vs Copy Rules:** Same-drive defaults to **Move** (`Ctrl` to **Copy**); cross-drive defaults to **Copy** (`Shift` to **Move**); dropping a folder into itself is blocked.
* **Drag IN from Windows:** Drop files/folders directly from Windows Desktop or Windows File Explorer into the PC or Phone pane.
* **Drag OUT to Windows (Both Sides!):**
  * **This PC Pane → Outside App:** Drag PC files straight out onto Windows Desktop, File Explorer, or other apps.
  * **Phone Pane → Outside App:** Automatically pre-stages selected Phone items (up to 100 MB) into a temporary staging cache (`%TEMP%\LinkExplorer-Drag`) so you can drag Phone files/folders directly out onto Windows Desktop or File Explorer.

### 4. Continuity & Sync Extras
* **Transfer Queue:** Live speed/progress tracking with Pause & Cancel and HTTP Range resume support.
* **Universal Clipboard Sync:** Automatic or one-click clipboard sharing between PC and Phone.
* **Auto Folder Sync Rules:** Configure folder backup/sync rules (e.g., `DCIM/Camera → PC Backup`).
* **Android Share Sheet Integration:** Tap `Share → LinkExplorer` in any Android app to send files straight to your connected PC.
* **Security & Permissions:** Bearer token authentication, path-traversal/UNC protection, per-device permissions (`Read-Only`, `Full Drives`, `Clipboard`, `Remote Power`).

---

## Project Structure

```text
├── shared/
│   ├── protocol.md          # Unified HTTP / Range / WebSocket / Discovery / Pairing spec
│   └── design-tokens.json   # Shared Dark/Light File Explorer palette & layout tokens
├── desktop/                 # Windows App (Electron + React + TypeScript + Vite)
│   ├── electron/            # Main process: HTTP/WS server, FS engine, USB/LAN transports, WebDAV, Drag staging
│   ├── src/                 # Renderer: Dual/Single Explorer UI, Connections, Queue, Sync, Continuity
│   └── tests/               # Vitest unit & integration tests
├── android/                 # Native Android App (Kotlin + Jetpack Compose + Material 3)
│   └── app/src/main/        # ForegroundService, HTTP/Range server, BLE, BT RFCOMM, Wi-Fi Direct, LAN, UI
└── Start-LinkExplorer.bat   # Quick Windows launcher (for local dev/built mode)
```

---

## Download & Installation (GitHub Releases)

Download the pre-built binaries from the **[GitHub Releases](https://github.com/rupkumar-dev/link-explorer/releases)** page:
* **Windows (Installer):** `LinkExplorer-Setup-1.0.0.exe`
* **Windows (Portable — No Install):** `LinkExplorer-Portable-1.0.0.exe`
* **Android:** `LinkExplorer-v1.0.0.apk`

> **Android Permissions:** On first launch on Android 11+, tap the **"Allow All Files Access"** banner inside the app so LinkExplorer can browse Internal Storage & SD Card folders. For USB Cable auto-connect without Wi-Fi, enable **USB Debugging** in Android Developer Options.

---

## Build From Source

### Windows Desktop App (`desktop/`)
Requires **Node.js 20+** (tested on Node `26.13.0`):
```powershell
cd desktop
npm install
npm test
npm run build
npm run dev
```
To package Windows `.exe` binaries (`desktop/release/`):
```powershell
cd desktop
npm run dist:win
```

### Android App (`android/`)
Requires **Android SDK** (`compileSdk 36`) and **JDK 17–25** (or Android Studio JBR):
```powershell
cd android
.\gradlew.bat assembleDebug
```
The compiled APK is output at `android/app/build/outputs/apk/debug/app-debug.apk`.
