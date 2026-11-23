import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';
import { loadConfig } from '../apps/api/src/config/env.js';
import { accessKey, apiPrefix, zipFixture } from './fixtures.js';

describe('file previews and storage policies', (): void => {
  let app: Express;
  let directory: string;
  let config: ReturnType<typeof loadConfig>;

  beforeEach(async (): Promise<void> => {
    directory = await mkdtemp(join(tmpdir(), 'lan-policy-test-'));
    config = loadConfig({
      NODE_ENV: 'test', API_KEY: accessKey,
      UPLOAD_DIR: join(directory, 'uploads'), METADATA_DIR: join(directory, 'metadata'), TEMP_DIR: join(directory, 'tmp'),
    });
    app = await createApp(config);
  });

  afterEach(async (): Promise<void> => {
    await rm(directory, { recursive: true, force: true });
  });

  function upload(name: string, content: Buffer): request.Test {
    return request(app).post(`${apiPrefix}/files/upload`).set('X-API-Key', accessKey)
      .attach('file', content, { filename: name, contentType: 'application/octet-stream' });
  }

  it('authenticates safe inline previews and preserves binary file bytes', async (): Promise<void> => {
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
    const uploaded = await upload('ภาพทดสอบ.png', bytes).expect(201);
    const url = `${apiPrefix}/files/${uploaded.body.file.id}/preview`;
    await request(app).get(url).expect(401);
    await request(app).head(url).expect(401);
    const response = await request(app).get(url).set('X-API-Key', accessKey).buffer(true).parse((stream, callback): void => {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer): void => { chunks.push(chunk); });
      stream.on('end', (): void => { callback(null, Buffer.concat(chunks)); });
      stream.on('error', callback);
    }).expect(200);
    expect(response.body).toEqual(bytes);
    expect(response.headers['content-type']).toContain('image/png');
    expect(response.headers['content-disposition']).toContain('inline');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    const head = await request(app).head(url).set('X-API-Key', accessKey).expect(200);
    expect(head.text).toBeUndefined();
    expect(head.headers['content-type']).toContain('image/png');
    expect(uploaded.body.file.checksum).toBe(createHash('sha256').update(bytes).digest('hex'));
    const pdf = await upload('preview.pdf', Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF')).expect(201);
    const pdfHead = await request(app).head(`${apiPrefix}/files/${pdf.body.file.id}/preview`).set('X-API-Key', accessKey).expect(200);
    expect(pdfHead.headers['content-type']).toContain('application/pdf');
    expect(pdfHead.headers['content-disposition']).toContain('inline');
  });

  it('returns bounded UTF-8 text safely and rejects unsupported or missing previews', async (): Promise<void> => {
    const shortText = '<strong>literal text</strong>\nภาษาไทย';
    const text = await upload('literal.txt', Buffer.from(shortText)).expect(201);
    const short = await request(app).get(`${apiPrefix}/files/${text.body.file.id}/preview`).set('X-API-Key', accessKey).expect(200);
    expect(short.body).toEqual({ text: shortText, truncated: false });
    const longText = 'ก'.repeat(24000);
    const csv = await upload('long.csv', Buffer.from(longText)).expect(201);
    const bounded = await request(app).get(`${apiPrefix}/files/${csv.body.file.id}/preview`).set('X-API-Key', accessKey).expect(200);
    expect(bounded.body.truncated).toBe(true);
    expect(Buffer.byteLength(bounded.body.text)).toBeLessThanOrEqual(64 * 1024);
    expect(bounded.body.text).not.toContain('\uFFFD');
    expect(longText.startsWith(bounded.body.text)).toBe(true);
    const archive = await upload('unsupported.zip', zipFixture()).expect(201);
    await request(app).get(`${apiPrefix}/files/${archive.body.file.id}/preview`).set('X-API-Key', accessKey).expect(415);
    await rm(join(config.uploadDir, text.body.file.id));
    await request(app).get(`${apiPrefix}/files/${text.body.file.id}/preview`).set('X-API-Key', accessKey).expect(404);
  });

  it('enforces quota atomically across concurrent uploads and releases space after deletion', async (): Promise<void> => {
    config = loadConfig({ NODE_ENV: 'test', API_KEY: accessKey, UPLOAD_DIR: config.uploadDir, METADATA_DIR: config.metadataDir, TEMP_DIR: config.tempDir, STORAGE_QUOTA_MB: 0.001 });
    app = await createApp(config);
    const results = await Promise.all([upload('quota-one.txt', Buffer.alloc(700, 65)), upload('quota-two.txt', Buffer.alloc(700, 66))]);
    expect(results.map((result): number => result.status).sort()).toEqual([201, 507]);
    const rejected = results.find((result): boolean => result.status === 507);
    expect(rejected?.body.error.code).toBe('STORAGE_QUOTA_EXCEEDED');
    const accepted = results.find((result): boolean => result.status === 201);
    const usage = await request(app).get(`${apiPrefix}/storage/usage`).set('X-API-Key', accessKey).expect(200);
    expect(usage.body.usedBytes).toBe(700);
    expect(usage.body.totalFiles).toBe(1);
    expect(usage.body.quotaBytes).toBe(Math.floor(0.001 * 1024 * 1024));
    expect(await readdir(config.tempDir)).toHaveLength(0);
    await request(app).delete(`${apiPrefix}/files/${accepted?.body.file.id}`).set('X-API-Key', accessKey).expect(204);
    await upload('after-delete.txt', Buffer.alloc(700, 67)).expect(201);
  });

  it('releases admission after storage errors and supports disabled quota and retention', async (): Promise<void> => {
    config = loadConfig({ NODE_ENV: 'test', API_KEY: accessKey, UPLOAD_DIR: config.uploadDir, METADATA_DIR: config.metadataDir, TEMP_DIR: config.tempDir, STORAGE_QUOTA_MB: 0.001 });
    app = await createApp(config);
    await rm(config.uploadDir, { recursive: true });
    await upload('failed.txt', Buffer.alloc(700, 65)).expect(500);
    await mkdir(config.uploadDir);
    await upload('recovered.txt', Buffer.alloc(700, 65)).expect(201);
    config = loadConfig({ NODE_ENV: 'test', API_KEY: accessKey, UPLOAD_DIR: config.uploadDir, METADATA_DIR: config.metadataDir, TEMP_DIR: config.tempDir, STORAGE_QUOTA_MB: 0, FILE_RETENTION_DAYS: 0 });
    app = await createApp(config);
    await upload('unlimited.txt', Buffer.alloc(2000, 65)).expect(201);
    const usage = await request(app).get(`${apiPrefix}/storage/usage`).set('X-API-Key', accessKey).expect(200);
    expect(usage.body.quotaBytes).toBeNull();
    expect(usage.body.retentionDays).toBeNull();
    expect(usage.body.retentionEligibleCount).toBe(0);
    const review = await request(app).get(`${apiPrefix}/files?retention=expired`).set('X-API-Key', accessKey).expect(200);
    expect(review.body.pagination.total).toBe(0);
  });

  it('reviews expired files with combined filters and keeps bytes until explicit deletion', async (): Promise<void> => {
    const old = await upload('old-review.txt', Buffer.from('retained old bytes')).expect(201);
    const recent = await upload('recent-review.txt', Buffer.from('recent bytes')).expect(201);
    const metadataPath = join(config.metadataDir, `${old.body.file.id}.json`);
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    metadata.uploadedAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    await writeFile(metadataPath, JSON.stringify(metadata));
    app = await createApp(config);
    const usage = await request(app).get(`${apiPrefix}/storage/usage`).set('X-API-Key', accessKey).expect(200);
    expect(usage.body.quotaBytes).toBe(1024 * 1024 * 1024);
    expect(usage.body.retentionDays).toBe(30);
    expect(usage.body.retentionEligibleCount).toBe(1);
    const review = await request(app).get(`${apiPrefix}/files?retention=expired&extension=txt&search=old-review`).set('X-API-Key', accessKey).expect(200);
    expect(review.body.files.map((file: { id: string }): string => file.id)).toEqual([old.body.file.id]);
    await request(app).get(`${apiPrefix}/files/${old.body.file.id}`).set('X-API-Key', accessKey).expect(200);
    expect(await readFile(join(config.uploadDir, old.body.file.id), 'utf8')).toBe('retained old bytes');
    await request(app).delete(`${apiPrefix}/files/${old.body.file.id}`).set('X-API-Key', accessKey).expect(204);
    await request(app).get(`${apiPrefix}/files/${recent.body.file.id}`).set('X-API-Key', accessKey).expect(200);
  });

  it('cleans partial files when a real upload connection is cancelled', async (): Promise<void> => {
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve): void => { server.once('listening', resolve); });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Test server address unavailable');
      const boundary = 'lan-cancel-test';
      const prefix = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="cancelled.txt"\r\nContent-Type: text/plain\r\n\r\n`;
      const client = httpRequest({ hostname: '127.0.0.1', port: address.port, method: 'POST', path: `${apiPrefix}/files/upload`, headers: { 'X-API-Key': accessKey, 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': Buffer.byteLength(prefix) + 10000 } });
      const aborted = new Promise<Error>((resolve): void => { client.once('error', resolve); });
      client.write(prefix);
      client.write(Buffer.alloc(500, 65));
      await expect.poll(async (): Promise<number> => (await readdir(config.tempDir)).length).toBe(1);
      client.destroy(new Error('Test client cancelled upload'));
      await aborted;
      await expect.poll(async (): Promise<number> => (await readdir(config.tempDir)).length).toBe(0);
      expect(await readdir(config.metadataDir)).toHaveLength(0);
      expect(await readdir(config.uploadDir)).toHaveLength(0);
      await upload('after-cancel.txt', Buffer.from('next upload')).expect(201);
    } finally {
      await new Promise<void>((resolve, reject): void => { server.close((error): void => { if (error) reject(error); else resolve(); }); });
    }
  });
});
