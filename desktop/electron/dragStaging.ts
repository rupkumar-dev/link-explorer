import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RemotePhoneClient } from './remoteClient';

export interface StageEntryInput {
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  mtimeMs?: number;
}

export interface StagedResult {
  ready: boolean;
  localPaths: string[];
  skippedReason?: string;
}

const MAX_AUTO_STAGE_BYTES = 100 * 1024 * 1024; // 100 MB cap for automatic OS drag pre-staging

export class DragStagingManager {
  readonly stagingRoot: string;
  private readonly cache = new Map<string, { localPath: string; mtimeMs: number; size: number }>();
  private readonly inFlight = new Map<string, Promise<string>>();

  constructor(rootDir?: string) {
    this.stagingRoot = rootDir || path.join(os.tmpdir(), 'LinkExplorer-Drag');
  }

  private cacheKey(entry: StageEntryInput): string {
    return `${entry.path}|${entry.size}|${entry.mtimeMs || 0}`;
  }

  getAlreadyStagedPaths(entries: StageEntryInput[]): string[] | null {
    const out: string[] = [];
    for (const entry of entries) {
      const hit = this.cache.get(this.cacheKey(entry));
      if (!hit || !fs.existsSync(hit.localPath)) {
        return null;
      }
      out.push(hit.localPath);
    }
    return out.length > 0 ? out : null;
  }

  async stageEntries(entries: StageEntryInput[], remote: RemotePhoneClient): Promise<StagedResult> {
    if (entries.length === 0) {
      return { ready: false, localPaths: [], skippedReason: 'No entries selected' };
    }

    const knownTotal = entries.reduce((sum, e) => sum + (e.isDir ? 0 : Math.max(0, e.size)), 0);
    if (knownTotal > MAX_AUTO_STAGE_BYTES) {
      return {
        ready: false,
        localPaths: [],
        skippedReason: 'Selection exceeds 100 MB auto-stage limit; drop into PC pane or click Download instead.'
      };
    }

    await fsp.mkdir(this.stagingRoot, { recursive: true });
    const localPaths: string[] = [];
    let stagedBytes = knownTotal;

    for (const entry of entries) {
      const key = this.cacheKey(entry);
      const cached = this.cache.get(key);
      if (cached && fs.existsSync(cached.localPath)) {
        localPaths.push(cached.localPath);
        continue;
      }

      let job = this.inFlight.get(key);
      if (!job) {
        job = this.downloadEntryToStage(entry, remote, () => stagedBytes, (added) => {
          stagedBytes += added;
        });
        this.inFlight.set(key, job);
      }

      try {
        const localPath = await job;
        this.cache.set(key, {
          localPath,
          mtimeMs: entry.mtimeMs || 0,
          size: entry.size
        });
        localPaths.push(localPath);
      } finally {
        this.inFlight.delete(key);
      }
    }

    return { ready: localPaths.length > 0, localPaths };
  }

  private async downloadEntryToStage(
    entry: StageEntryInput,
    remote: RemotePhoneClient,
    getBytes: () => number,
    addBytes: (n: number) => void
  ): Promise<string> {
    const hash = crypto.createHash('sha1').update(`${entry.path}|${entry.mtimeMs || 0}`).digest('hex').slice(0, 10);
    const batchDir = path.join(this.stagingRoot, hash);
    await fsp.mkdir(batchDir, { recursive: true });

    const safeName = path.basename(entry.name).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_') || 'item';
    const targetPath = path.join(batchDir, safeName);

    if (entry.isDir) {
      await fsp.mkdir(targetPath, { recursive: true });
      const listing = await remote.listDirectory(entry.path);
      for (const child of listing.entries) {
        if (!child.isDir) {
          if (getBytes() + child.size > MAX_AUTO_STAGE_BYTES) {
            throw new Error('Folder exceeds 100 MB drag staging limit');
          }
          addBytes(child.size);
        }
        await this.downloadRecursiveInto(child, targetPath, remote, getBytes, addBytes);
      }
      return targetPath;
    }

    await remote.downloadFile(entry.path, batchDir, safeName, entry.size, false);
    return targetPath;
  }

  private async downloadRecursiveInto(
    entry: { path: string; name: string; isDir: boolean; size: number },
    destDir: string,
    remote: RemotePhoneClient,
    getBytes: () => number,
    addBytes: (n: number) => void
  ): Promise<void> {
    const safeName = path.basename(entry.name).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_') || 'item';
    if (entry.isDir) {
      const subDir = path.join(destDir, safeName);
      await fsp.mkdir(subDir, { recursive: true });
      const listing = await remote.listDirectory(entry.path);
      for (const child of listing.entries) {
        if (!child.isDir) {
          if (getBytes() + child.size > MAX_AUTO_STAGE_BYTES) {
            throw new Error('Folder exceeds 100 MB drag staging limit');
          }
          addBytes(child.size);
        }
        await this.downloadRecursiveInto(child, subDir, remote, getBytes, addBytes);
      }
    } else {
      await remote.downloadFile(entry.path, destDir, safeName, entry.size, false);
    }
  }

  async cleanup(): Promise<void> {
    this.cache.clear();
    this.inFlight.clear();
    await fsp.rm(this.stagingRoot, { recursive: true, force: true }).catch(() => {});
  }
}
