import dgram from 'node:dgram';
import os from 'node:os';

export function buildMagicPacket(macAddress: string): Buffer {
  const clean = macAddress.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length !== 12) {
    throw new Error('Invalid MAC address (expected 6 hex byte pairs like AA:BB:CC:DD:EE:FF)');
  }
  const macBytes = Buffer.from(clean, 'hex');
  const packet = Buffer.alloc(6 + 16 * 6);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) {
    macBytes.copy(packet, 6 + i * 6);
  }
  return packet;
}

export function getPrimaryMacAddress(): string | null {
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const iface of entries) {
      if (iface.family === 'IPv4' && !iface.internal && iface.mac && iface.mac !== '00:00:00:00:00:00') {
        return iface.mac;
      }
    }
  }
  return null;
}

export async function sendWakeOnLan(
  macAddress: string,
  broadcastAddress = '255.255.255.255',
  port = 9
): Promise<void> {
  const packet = buildMagicPacket(macAddress);
  const sock = dgram.createSocket('udp4');
  await new Promise<void>((resolve, reject) => {
    sock.bind(() => {
      try {
        sock.setBroadcast(true);
      } catch {
        // Ignore if broadcast flag isn't supported.
      }
      sock.send(packet, port, broadcastAddress, (err) => {
        sock.close();
        if (err) reject(err);
        else resolve();
      });
    });
  });
}
