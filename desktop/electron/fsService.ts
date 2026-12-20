import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DevicePermissions, FileEntry, StorageRoot } from './types';
import { resolveSafePath } from './security';

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg', '.ico', '.avif']);
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac']);
const TEXT_EXTS = new Set([
  '.txt', '.md', '.json', '.js', '.ts', '.tsx', '.jsx', '.css', '.html', '.xml',
  '.yaml', '.yml', '.csv', '.log', '.py', '.kt', '.java', '.rs', '.ini', '.env', '.sh', '.ps1'
]);
const ARCHIVE_EXTS = new Set(['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2']);

export function classifyMime(isDir: boolean, ext: string): FileEntry['mimeCategory'] {
  if (isDir) return 'folder';
  const low = ext.toLowerCase();
  if (IMAGE_EXTS.has(low)) return 'image';
  if (VIDEO_EXTS.has(low)) return 'video';
  if (AUDIO_EXTS.has(low)) return 'audio';
  if (low === '.pdf') return 'pdf';
  if (TEXT_EXTS.has(low)) return 'text';
  if (ARCHIVE_EXTS.has(low)) return 'archive';
  return 'other';
}

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.mov': 'video/quicktime',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.pdf': 'application/pdf',
    '.json': 'application/json',
    '.html': 'text/html; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.log': 'text/plain; charset=utf-8'
  };
  return map[ext] || 'application/octet-stream';
}

export function getStorageRoots(permissions: DevicePermissions): StorageRoot[] {
  const roots: StorageRoot[] = [];
  const home = os.homedir();

  if (permissions.allowFullDrives) {
    if (process.platform === 'win32') {
      for (let code = 65; code <= 90; code++) {
        const letter = String.fromCharCode(code);
        const drivePath = `${letter}:\\`;
        try {
          if (fs.existsSync(drivePath)) {
            const stat = fs.statfsSync(drivePath);
            roots.push({
              id: `drive-${letter}`,
              label: `Local Disk (${letter}:)`,
              path: drivePath,
              kind: 'drive',
              totalBytes: Number(stat.blocks) * Number(stat.bsize),
              freeBytes: Number(stat.bavail) * Number(stat.bsize)
            });
          }
        } catch {
          // Drive not ready (e.g. empty optical/card slot).
        }
      }
    } else {
      const stat = fs.statfsSync('/');
      roots.push({
        id: 'drive-root',
        label: 'System Root (/)',
        path: '/',
        kind: 'drive',
        totalBytes: Number(stat.blocks) * Number(stat.bsize),
        freeBytes: Number(stat.bavail) * Number(stat.bsize)
      });
    }
  } else {
    for (const allowed of permissions.allowedRoots) {
      const resolved = path.resolve(allowed);
      if (fs.existsSync(resolved)) {
        roots.push({
          id: `allowed-${path.basename(resolved) || resolved}`,
          label: path.basename(resolved) || resolved,
          path: resolved,
          kind: 'quick'
        });
      }
    }
  }

  const quickNames = ['Desktop', 'Downloads', 'Documents', 'Pictures', 'Videos', 'Music'];
  for (const name of quickNames) {
    const candidate = path.join(home, name);
    try {
      if (fs.existsSync(candidate)) {
        resolveSafePath(candidate, permissions);
        roots.push({
          id: `quick-${name.toLowerCase()}`,
          label: name,
          path: candidate,
          kind: 'quick'
        });
      }
    } catch {
      // Skip quick folders outside allowed roots.
    }
  }

  return roots;
}

export async function listDirectory(
  dirPath: string,
  permissions: DevicePermissions,
  options: { sort?: 'name' | 'size' | 'mtime' | 'type'; order?: 'asc' | 'desc'; showHidden?: boolean } = {}
): Promise<{ path: string; parentPath: string | null; entries: FileEntry[] }> {
  const safePath = resolveSafePath(dirPath, permissions);
  const dirents = await fsp.readdir(safePath, { withFileTypes: true });
  const showHidden = options.showHidden ?? false;

  const entries: FileEntry[] = [];
  for (const dirent of dirents) {
    if (!showHidden && dirent.name.startsWith('.')) continue;
    const fullPath = path.join(safePath, dirent.name);
    try {
      const stat = await fsp.stat(fullPath);
      const isDir = stat.isDirectory();
      const ext = isDir ? '' : path.extname(dirent.name);
      entries.push({
        name: dirent.name,
        path: fullPath,
        isDir,
        size: isDir ? 0 : stat.size,
        mtimeMs: stat.mtimeMs,
        ext,
        mimeCategory: classifyMime(isDir, ext),
        hidden: dirent.name.startsWith('.')
      });
    } catch {
      // Skip locked/system files like pagefile.sys or System Volume Information.
    }
  }

  const sortBy = options.sort ?? 'name';
  const dirMul = options.order === 'desc' ? -1 : 1;

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    let cmp = 0;
    if (sortBy === 'size') cmp = a.size - b.size;
    else if (sortBy === 'mtime') cmp = a.mtimeMs - b.mtimeMs;
    else if (sortBy === 'type') cmp = a.ext.localeCompare(b.ext) || a.name.localeCompare(b.name);
    else cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    return cmp * dirMul;
  });

  const parsed = path.parse(safePath);
  const parentPath = parsed.root.toLowerCase() === safePath.toLowerCase() ? null : path.dirname(safePath);
  return { path: safePath, parentPath, entries };
}

export async function searchDirectory(
  rootPath: string,
  query: string,
  permissions: DevicePermissions,
  limit = 120
): Promise<FileEntry[]> {
  const safeRoot = resolveSafePath(rootPath, permissions);
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const results: FileEntry[] = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: safeRoot, depth: 0 }];
  const maxDepth = 6;

  while (queue.length > 0 && results.length < limit) {
    const current = queue.shift()!;
    let dirents: fs.Dirent[];
    try {
      dirents = await fsp.readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const dirent of dirents) {
      if (results.length >= limit) break;
      const fullPath = path.join(current.dir, dirent.name);
      const isDir = dirent.isDirectory();

      if (dirent.name.toLowerCase().includes(needle)) {
        try {
          const stat = await fsp.stat(fullPath);
          const ext = isDir ? '' : path.extname(dirent.name);
          results.push({
            name: dirent.name,
            path: fullPath,
            isDir,
            size: isDir ? 0 : stat.size,
            mtimeMs: stat.mtimeMs,
            ext,
            mimeCategory: classifyMime(isDir, ext),
            hidden: dirent.name.startsWith('.')
          });
        } catch {
          // Ignore unreadable entry.
        }
      }

      if (isDir && current.depth < maxDepth && !dirent.name.startsWith('$') && dirent.name !== 'node_modules') {
        queue.push({ dir: fullPath, depth: current.depth + 1 });
      }
    }
  }

  return results;
}

export async function statEntry(
  targetPath: string,
  permissions: DevicePermissions,
  includeHash = false
): Promise<FileEntry & { sha256?: string }> {
  const safePath = resolveSafePath(targetPath, permissions);
  const stat = await fsp.stat(safePath);
  const isDir = stat.isDirectory();
  const ext = isDir ? '' : path.extname(safePath);
  const base: FileEntry & { sha256?: string } = {
    name: path.basename(safePath) || safePath,
    path: safePath,
    isDir,
    size: isDir ? 0 : stat.size,
    mtimeMs: stat.mtimeMs,
    ext,
    mimeCategory: classifyMime(isDir, ext),
    hidden: path.basename(safePath).startsWith('.')
  };

  if (includeHash && !isDir && stat.size <= 512 * 1024 * 1024) {
    base.sha256 = await computeSha256(safePath);
  }
  return base;
}

function computeSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export async function makeDirectory(dirPath: string, permissions: DevicePermissions): Promise<string> {
  if (permissions.readOnly) {
    throw Object.assign(new Error('Device permissions are read-only'), { statusCode: 403 });
  }
  const safePath = resolveSafePath(dirPath, permissions);
  await fsp.mkdir(safePath, { recursive: true });
  return safePath;
}

export async function renameEntry(fromPath: string, toPath: string, permissions: DevicePermissions): Promise<string> {
  if (permissions.readOnly) {
    throw Object.assign(new Error('Device permissions are read-only'), { statusCode: 403 });
  }
  const safeFrom = resolveSafePath(fromPath, permissions);
  const safeTo = resolveSafePath(toPath, permissions);
  await fsp.rename(safeFrom, safeTo);
  return safeTo;
}

export async function copyOrMoveEntries(
  sources: string[],
  destDir: string,
  move: boolean,
  permissions: DevicePermissions
): Promise<string[]> {
  if (permissions.readOnly) {
    throw Object.assign(new Error('Device permissions are read-only'), { statusCode: 403 });
  }
  const safeDestDir = resolveSafePath(destDir, permissions);
  const created: string[] = [];

  for (const src of sources) {
    const safeSrc = resolveSafePath(src, permissions);
    const target = path.join(safeDestDir, path.basename(safeSrc));
    if (safeSrc === target) continue;

    if (move) {
      try {
        await fsp.rename(safeSrc, target);
      } catch {
        await fsp.cp(safeSrc, target, { recursive: true });
        await fsp.rm(safeSrc, { recursive: true, force: true });
      }
    } else {
      await fsp.cp(safeSrc, target, { recursive: true });
    }
    created.push(target);
  }
  return created;
}

export async function deleteEntries(
  paths: string[],
  permissions: DevicePermissions,
  trashHandler?: (p: string) => Promise<void>
): Promise<void> {
  if (permissions.readOnly) {
    throw Object.assign(new Error('Device permissions are read-only'), { statusCode: 403 });
  }
  for (const item of paths) {
    const safePath = resolveSafePath(item, permissions);
    const parsed = path.parse(safePath);
    if (parsed.root.toLowerCase() === safePath.toLowerCase()) {
      throw Object.assign(new Error('Refusing to delete drive root'), { statusCode: 403 });
    }
    if (trashHandler) {
      try {
        await trashHandler(safePath);
        continue;
      } catch {
        // Fall through to permanent delete if Trash fails on removable/unsupported volumes.
      }
    }
    await fsp.rm(safePath, { recursive: true, force: true });
  }
}

export async function computeSyncDiff(
  rootPath: string,
  remoteEntries: Array<{ relPath: string; size: number; mtimeMs: number }>,
  permissions: DevicePermissions
): Promise<{
  missingLocally: string[];
  newerLocally: Array<{ relPath: string; size: number; mtimeMs: number }>;
  newerRemotely: string[];
}> {
  const safeRoot = resolveSafePath(rootPath, permissions);
  await fsp.mkdir(safeRoot, { recursive: true });

  const localMap = new Map<string, { size: number; mtimeMs: number }>();
  async function walk(dir: string) {
    const dirents = await fsp.readdir(dir, { withFileTypes: true });
    for (const d of dirents) {
      const full = path.join(dir, d.name);
      if (d.isDirectory()) {
        await walk(full);
      } else {
        const st = await fsp.stat(full);
        const rel = path.relative(safeRoot, full).replace(/\\/g, '/');
        localMap.set(rel, { size: st.size, mtimeMs: st.mtimeMs });
      }
    }
  }
  await walk(safeRoot);

  const remoteMap = new Map(remoteEntries.map((e) => [e.relPath.replace(/\\/g, '/'), e]));
  const missingLocally: string[] = [];
  const newerRemotely: string[] = [];
  const newerLocally: Array<{ relPath: string; size: number; mtimeMs: number }> = [];

  for (const [rel, rem] of remoteMap.entries()) {
    const loc = localMap.get(rel);
    if (!loc) {
      missingLocally.push(rel);
    } else if (rem.mtimeMs > loc.mtimeMs + 1500 || (rem.size !== loc.size && rem.mtimeMs >= loc.mtimeMs)) {
      newerRemotely.push(rel);
    }
  }

  for (const [rel, loc] of localMap.entries()) {
    const rem = remoteMap.get(rel);
    if (!rem || loc.mtimeMs > rem.mtimeMs + 1500) {
      newerLocally.push({ relPath: rel, ...loc });
    }
  }

  return { missingLocally, newerLocally, newerRemotely };
}
