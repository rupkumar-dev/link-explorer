import { spawn } from 'node:child_process';
import net from 'node:net';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const vite = spawn(npmCmd, ['run', 'dev:vite'], { stdio: 'inherit', shell: isWin });

function waitForPort(port, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
        sock.destroy();
        resolve();
      });
      sock.on('error', () => {
        sock.destroy();
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for Vite on port ${port}`));
        } else {
          setTimeout(attempt, 350);
        }
      });
    };
    attempt();
  });
}

try {
  await waitForPort(5173);
  const electron = spawn(npmCmd, ['run', 'dev:electron'], {
    stdio: 'inherit',
    shell: isWin,
    env: { ...process.env, LINKEXPLORER_DEV_URL: 'http://localhost:5173' }
  });
  electron.on('exit', (code) => {
    vite.kill();
    process.exit(code ?? 0);
  });
} catch (err) {
  console.error(err);
  vite.kill();
  process.exit(1);
}
