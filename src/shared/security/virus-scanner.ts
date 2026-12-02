import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Socket } from 'net';

export type ScanResult = { clean: true } | { clean: false; signature: string };

// clamd reads the stream in chunks; 64 KB is well under its limits.
const CHUNK = 64 * 1024;

/**
 * Virus scanning with ClamAV (clamd) over its TCP protocol (INSTREAM).
 *
 * Switched on by CLAMAV_HOST (and CLAMAV_PORT, default 3310). Without it,
 * `enabled` is false and callers skip the scan, as before. A clamd that
 * can't be reached or answers oddly is an error, never "clean": callers
 * should refuse the file for now and let the user try again.
 *
 * Run clamd next to the API, e.g. the clamav/clamav Docker image.
 */
@Injectable()
export class VirusScanner {
  private readonly logger = new Logger(VirusScanner.name);

  constructor(private readonly config: ConfigService) {}

  get enabled() {
    return !!this.config.get<string>('virusScan.clamavHost');
  }

  async scan(file: Buffer): Promise<ScanResult> {
    const host = this.config.get<string>('virusScan.clamavHost') as string;
    const port = this.config.get<number>('virusScan.clamavPort') ?? 3310;
    const timeoutMs = this.config.get<number>('virusScan.timeoutMs') ?? 30_000;

    const reply = await new Promise<string>((resolve, reject) => {
      const socket = new Socket();
      const parts: Buffer[] = [];
      socket.setTimeout(timeoutMs, () => socket.destroy(new Error('ClamAV timed out')));
      socket.on('error', reject);
      socket.on('data', (d) => parts.push(d));
      socket.on('close', () => resolve(Buffer.concat(parts).toString('utf8')));
      socket.connect(port, host, () => {
        socket.write('zINSTREAM\0');
        for (let i = 0; i < file.length; i += CHUNK) {
          const chunk = file.subarray(i, i + CHUNK);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(chunk.length, 0);
          socket.write(size);
          socket.write(chunk);
        }
        socket.end(Buffer.alloc(4)); // zero length: end of stream
      });
    });

    const text = reply.replace(/\0/g, '').trim();
    if (/:\s*OK$/.test(text)) return { clean: true };
    const found = /:\s*(.+)\s+FOUND$/.exec(text);
    if (found) {
      this.logger.warn(`ClamAV found ${found[1]}`);
      return { clean: false, signature: found[1] };
    }
    throw new Error(`Unexpected ClamAV reply: ${text.slice(0, 200) || '(empty)'}`);
  }
}
