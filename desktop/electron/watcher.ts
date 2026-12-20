import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { RemotePhoneClient } from './remoteClient';
import type { SyncRule } from './types';

export class RealtimeSyncWatcher {
  private readonly watchers = new Map<string, fs.FSWatcher>();
  private readonly debounceTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly remote: RemotePhoneClient,
    private readonly onSyncedFile?: (rule: SyncRule, filePath: string) => void
  ) {}

  syncRules(rules: SyncRule[]): void {
    this.stopAll();
    for (const rule of rules) {
      if (!rule.enabled || rule.sourceSide !== 'local' || !rule.realTimeWatch) continue;
      if (!fs.existsSync(rule.sourcePath)) continue;
      try {
        const watcher = fs.watch(rule.sourcePath, { recursive: true }, (_eventType, filename) => {
          if (!filename) return;
          const base = path.basename(filename);
          if (base.startsWith('.') || base.endsWith('.tmp') || base.endsWith('.crdownload')) return;
          const fullPath = path.join(rule.sourcePath, filename);
          this.scheduleUpload(rule, fullPath);
        });
        this.watchers.set(rule.id, watcher);
      } catch {
        // Ignore watch errors on disconnected drives.
      }
    }
  }

  private scheduleUpload(rule: SyncRule, fullPath: string): void {
    const existing = this.debounceTimers.get(fullPath);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(async () => {
      this.debounceTimers.delete(fullPath);
      if (!this.remote.getEndpoint()) return;
      try {
        const st = await fsp.stat(fullPath);
        if (!st.isFile()) return;
        const relDir = path.dirname(path.relative(rule.sourcePath, fullPath)).replace(/\\/g, '/');
        const targetDir = relDir === '.' ? rule.destPath : `${rule.destPath.replace(/\/+$/, '')}/${relDir}`;
        await this.remote.uploadFile(fullPath, targetDir);
        this.onSyncedFile?.(rule, fullPath);
      } catch {
        // File might have been deleted or locked during write.
      }
    }, 750);
    this.debounceTimers.set(fullPath, timer);
  }

  stopAll(): void {
    for (const w of this.watchers.values()) {
      w.close();
    }
    this.watchers.clear();
    for (const t of this.debounceTimers.values()) {
      clearTimeout(t);
    }
    this.debounceTimers.clear();
  }
}
