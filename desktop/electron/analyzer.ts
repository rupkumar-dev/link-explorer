import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { classifyMime } from './fsService';
import { resolveSafePath } from './security';
import type { DevicePermissions } from './types';

export interface CategorySummary {
  category: string;
  count: number;
  bytes: number;
}

export interface DuplicateGroup {
  hash: string;
  size: number;
  paths: string[];
}

export interface StorageAnalysisResult {
  rootPath: string;
  totalFiles: number;
  totalBytes: number;
  truncated: boolean;
  categories: CategorySummary[];
  largestFiles: Array<{ name: string; path: string; size: number; category: string }>;
  duplicateGroups: DuplicateGroup[];
}

async function hashFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('end', () => resolve(hash.digest('hex')));
    rs.on('error', reject);
  });
}

export async function analyzeDirectory(
  rootPath: string,
  permissions: DevicePermissions,
  maxFiles = 25000
): Promise<StorageAnalysisResult> {
  const safeRoot = resolveSafePath(rootPath, permissions);
  const categoryMap = new Map<string, { count: number; bytes: number }>();
  const allFiles: Array<{ name: string; path: string; size: number; category: string }> = [];
  const sizeBuckets = new Map<number, string[]>();

  const queue: Array<{ dir: string; depth: number }> = [{ dir: safeRoot, depth: 0 }];
  let totalFiles = 0;
  let totalBytes = 0;
  let truncated = false;

  while (queue.length > 0) {
    const current = queue.shift()!;
    let dirents: fs.Dirent[];
    try {
      dirents = await fsp.readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const d of dirents) {
      if (totalFiles >= maxFiles) {
        truncated = true;
        break;
      }
      if (d.name.startsWith('$') || d.name === 'node_modules') continue;
      const fullPath = path.join(current.dir, d.name);

      if (d.isDirectory()) {
        if (current.depth < 8) {
          queue.push({ dir: fullPath, depth: current.depth + 1 });
        }
        continue;
      }

      try {
        const st = await fsp.stat(fullPath);
        if (!st.isFile()) continue;
        totalFiles++;
        totalBytes += st.size;

        const category = classifyMime(false, path.extname(d.name));
        const prev = categoryMap.get(category) || { count: 0, bytes: 0 };
        categoryMap.set(category, { count: prev.count + 1, bytes: prev.bytes + st.size });

        allFiles.push({ name: d.name, path: fullPath, size: st.size, category });
        if (st.size > 0 && st.size <= 256 * 1024 * 1024) {
          const list = sizeBuckets.get(st.size) || [];
          list.push(fullPath);
          sizeBuckets.set(st.size, list);
        }
      } catch {
        // Ignore unreadable system files.
      }
    }
    if (truncated) break;
  }

  const categories: CategorySummary[] = [...categoryMap.entries()]
    .map(([category, v]) => ({ category, ...v }))
    .sort((a, b) => b.bytes - a.bytes);

  const largestFiles = [...allFiles].sort((a, b) => b.size - a.size).slice(0, 25);

  const duplicateGroups: DuplicateGroup[] = [];
  for (const [size, paths] of sizeBuckets.entries()) {
    if (paths.length < 2) continue;
    const byHash = new Map<string, string[]>();
    for (const p of paths) {
      try {
        const h = await hashFileSha256(p);
        const list = byHash.get(h) || [];
        list.push(p);
        byHash.set(h, list);
      } catch {
        // Ignore read error.
      }
    }
    for (const [hash, dupPaths] of byHash.entries()) {
      if (dupPaths.length >= 2) {
        duplicateGroups.push({ hash, size, paths: dupPaths });
      }
    }
  }
  duplicateGroups.sort((a, b) => b.size * (b.paths.length - 1) - a.size * (a.paths.length - 1));

  return {
    rootPath: safeRoot,
    totalFiles,
    totalBytes,
    truncated,
    categories,
    largestFiles,
    duplicateGroups: duplicateGroups.slice(0, 40)
  };
}
