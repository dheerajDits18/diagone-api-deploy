import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { StorageService } from './storage.service';

/** A tiny S3-style server (path style: PUT and GET /bucket/key) so the adapter is tested without a network. */
describe('StorageService with an S3 bucket', () => {
  const objects = new Map<string, Buffer>();
  const seen: { method?: string; auth?: string }[] = [];
  let server: Server;
  let storage: StorageService;

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push({
        method: req.method,
        auth: String(req.headers.authorization ?? '').slice(0, 16),
      });
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const key = decodeURIComponent(req.url!.split('?')[0]);
        if (req.method === 'PUT') {
          objects.set(key, Buffer.concat(chunks));
          res.writeHead(200, { ETag: '"x"' }).end();
        } else if (objects.has(key))
          res
            .writeHead(200, { 'Content-Length': objects.get(key)!.length })
            .end(objects.get(key));
        else
          res
            .writeHead(404, { 'Content-Type': 'application/xml' })
            .end('<Error><Code>NoSuchKey</Code></Error>');
      });
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const port = (server.address() as AddressInfo).port;
    const config = {
      get: () => ({
        endpoint: `http://127.0.0.1:${port}`,
        region: 'auto',
        bucket: 'b',
        accessKeyId: 'k',
        secretAccessKey: 's',
      }),
    } as unknown as ConfigService<never, true>;
    storage = new StorageService({} as DataSource, config);
  });
  afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  it('stores the bytes in the bucket and reads them back', async () => {
    const bytes = Buffer.from('%PDF-1.4 test bytes');
    const stored = await storage.put('orders/DG-1', 'a b.pdf', bytes);
    expect(stored.storageKey).toMatch(/^orders\/DG-1\/[0-9a-f-]{36}_a_b\.pdf$/);
    expect(objects.get(`/b/${stored.storageKey}`)?.equals(bytes)).toBe(true);
    expect((await storage.get(stored.storageKey)).equals(bytes)).toBe(true);
    expect(seen.every((s) => s.auth?.startsWith('AWS4-HMAC-SHA256'))).toBe(
      true,
    );
  });

  it('throws for a key that is not in the bucket', async () => {
    await expect(storage.get('orders/none')).rejects.toBeDefined();
  });
});
