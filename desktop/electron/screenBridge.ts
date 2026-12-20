import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { nativeImage } from 'electron';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function captureAdbScreenshot(
  adbPath: string,
  serial?: string
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const args = serial ? ['-s', serial, 'exec-out', 'screencap', '-p'] : ['exec-out', 'screencap', '-p'];
  return new Promise((resolve) => {
    const child = spawn(adbPath, args);
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill();
      resolve(null);
    }, 4500);

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || chunks.length === 0) {
        resolve(null);
        return;
      }
      try {
        const buf = Buffer.concat(chunks);
        const img = nativeImage.createFromBuffer(buf);
        if (img.isEmpty()) {
          resolve(null);
          return;
        }
        const size = img.getSize();
        const scaled = size.height > 900 ? img.resize({ height: 900 }) : img;
        const jpg = scaled.toJPEG(72);
        resolve({
          dataUrl: `data:image/jpeg;base64,${jpg.toString('base64')}`,
          width: size.width,
          height: size.height
        });
      } catch {
        resolve(null);
      }
    });
  });
}

export async function sendAdbTap(
  adbPath: string,
  x: number,
  y: number,
  serial?: string
): Promise<void> {
  const args = [...(serial ? ['-s', serial] : []), 'shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))];
  await execFileAsync(adbPath, args, { timeout: 2500 });
}

export async function sendAdbSwipe(
  adbPath: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  serial?: string
): Promise<void> {
  const args = [
    ...(serial ? ['-s', serial] : []),
    'shell',
    'input',
    'swipe',
    String(Math.round(x1)),
    String(Math.round(y1)),
    String(Math.round(x2)),
    String(Math.round(y2)),
    '220'
  ];
  await execFileAsync(adbPath, args, { timeout: 3000 });
}

export async function sendAdbKey(adbPath: string, keycode: number, serial?: string): Promise<void> {
  const args = [...(serial ? ['-s', serial] : []), 'shell', 'input', 'keyevent', String(keycode)];
  await execFileAsync(adbPath, args, { timeout: 2500 });
}

export async function sendAdbText(adbPath: string, text: string, serial?: string): Promise<void> {
  const safe = text.replace(/ /g, '%s').replace(/['"\\;&|<>()$`]/g, '');
  if (!safe) return;
  const args = [...(serial ? ['-s', serial] : []), 'shell', 'input', 'text', safe];
  await execFileAsync(adbPath, args, { timeout: 3000 });
}

export function launchScrcpyIfAvailable(serial?: string): { ok: boolean; message: string } {
  const candidates = ['C:\\scrcpy\\scrcpy.exe', 'scrcpy.exe', 'scrcpy'];
  for (const bin of candidates) {
    if (bin.includes('\\') && !fs.existsSync(bin)) continue;
    try {
      const child = spawn(bin, serial ? ['-s', serial] : [], { detached: true, stdio: 'ignore' });
      child.unref();
      return { ok: true, message: 'Launched scrcpy window.' };
    } catch {
      // Try next candidate.
    }
  }
  return { ok: false, message: 'scrcpy not found on PATH — using built-in LinkExplorer Mirror instead.' };
}
