import { createServer, Server } from 'net';
import { AddressInfo } from 'net';
import { VirusScanner } from './virus-scanner';

// A tiny fake clamd: reads the INSTREAM frames, rebuilds the file and
// answers like the real one (FOUND for the EICAR test string).
function fakeClamd(answer?: (file: Buffer) => string): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      let buf = Buffer.alloc(0);
      socket.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const cmd = 'zINSTREAM\0';
        if (buf.length < cmd.length) return;
        let off = cmd.length;
        const chunks: Buffer[] = [];
        while (buf.length >= off + 4) {
          const n = buf.readUInt32BE(off);
          if (n === 0) {
            const file = Buffer.concat(chunks);
            const reply = answer
              ? answer(file)
              : file.toString('latin1').includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')
                ? 'stream: Eicar-Test-Signature FOUND\0'
                : 'stream: OK\0';
            socket.end(reply);
            return;
          }
          if (buf.length < off + 4 + n) return;
          chunks.push(buf.subarray(off + 4, off + 4 + n));
          off += 4 + n;
        }
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const scannerFor = (port?: number, extra: Record<string, unknown> = {}) =>
  new VirusScanner({
    get: (k: string) =>
      ({ 'virusScan.clamavHost': port ? '127.0.0.1' : undefined, 'virusScan.clamavPort': port, ...extra })[k],
  } as any);

describe('VirusScanner (clamd INSTREAM)', () => {
  let server: Server;
  afterEach(() => server?.close());

  it('is off without CLAMAV_HOST', () => {
    expect(scannerFor().enabled).toBe(false);
  });

  it('a clean file is clean, even across many chunks', async () => {
    server = await fakeClamd();
    const scanner = scannerFor((server.address() as AddressInfo).port);
    expect(scanner.enabled).toBe(true);
    await expect(scanner.scan(Buffer.alloc(200 * 1024, 7))).resolves.toEqual({ clean: true });
  });

  it('reports what it found', async () => {
    server = await fakeClamd();
    const eicar = Buffer.from('X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
    await expect(scannerFor((server.address() as AddressInfo).port).scan(eicar)).resolves.toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
  });

  it('an odd reply or no scanner is an error, never "clean"', async () => {
    server = await fakeClamd(() => 'INSTREAM size limit exceeded. ERROR\0');
    await expect(scannerFor((server.address() as AddressInfo).port).scan(Buffer.from('x'))).rejects.toThrow(/Unexpected ClamAV reply/);
    await expect(scannerFor(1, { 'virusScan.timeoutMs': 2000 }).scan(Buffer.from('x'))).rejects.toThrow();
  });
});
