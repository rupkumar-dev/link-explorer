import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const FILE_KEY = 'HKCU\\Software\\Classes\\*\\shell\\LinkExplorerSendToPhone';
const DIR_KEY = 'HKCU\\Software\\Classes\\Directory\\shell\\LinkExplorerSendToPhone';

export function buildContextMenuCommand(execPath: string, appPath: string | null): string {
  if (appPath) {
    return `"${execPath}" "${appPath}" --send-to-phone "%1"`;
  }
  return `"${execPath}" --send-to-phone "%1"`;
}

export function extractSendToPhoneArgs(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--send-to-phone' && i + 1 < argv.length) {
      const target = argv[i + 1].trim().replace(/^"(.*)"$/, '$1');
      if (target && fs.existsSync(target)) {
        out.push(target);
      }
      i++;
    }
  }
  return out;
}

export async function isContextMenuInstalled(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    await execFileAsync('reg', ['query', FILE_KEY], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export async function installContextMenu(execPath: string, appPath: string | null): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, message: 'Context menu integration is Windows-only.' };
  }
  const cmd = buildContextMenuCommand(execPath, appPath);
  const label = 'Send to Phone (LinkExplorer)';
  try {
    for (const key of [FILE_KEY, DIR_KEY]) {
      await execFileAsync('reg', ['add', key, '/ve', '/d', label, '/f'], { timeout: 3000 });
      await execFileAsync('reg', ['add', key, '/v', 'Icon', '/d', `"${execPath}",0`, '/f'], { timeout: 3000 });
      await execFileAsync('reg', ['add', `${key}\\command`, '/ve', '/d', cmd, '/f'], { timeout: 3000 });
    }
    return { ok: true, message: 'Added "Send to Phone (LinkExplorer)" to Windows Right-Click menu.' };
  } catch (err) {
    return { ok: false, message: `Registry update failed: ${(err as Error).message}` };
  }
}

export async function uninstallContextMenu(): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, message: 'Windows-only feature.' };
  }
  for (const key of [FILE_KEY, DIR_KEY]) {
    await execFileAsync('reg', ['delete', key, '/f'], { timeout: 3000 }).catch(() => {});
  }
  return { ok: true, message: 'Removed "Send to Phone (LinkExplorer)" from Windows Right-Click menu.' };
}
