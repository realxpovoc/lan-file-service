import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';
import { loadConfig } from '../apps/api/src/config/env.js';
import { accessKey, apiPrefix, zipEntries, zipFixture } from './fixtures.js';

describe('LAN shared file API', (): void => {
  let app: Express;
  let directory: string;
  let config: ReturnType<typeof loadConfig>;

  beforeEach(async (): Promise<void> => {
    directory = await mkdtemp(join(tmpdir(), 'lan-api-test-'));
    config = loadConfig({
      NODE_ENV: 'test',
      API_KEY: accessKey,
      UPLOAD_DIR: join(directory, 'uploads'),
      METADATA_DIR: join(directory, 'metadata'),
      TEMP_DIR: join(directory, 'tmp'),
    });
    app = await createApp(config);
  });

  afterEach(async (): Promise<void> => {
    await rm(directory, { recursive: true, force: true });
  });

  function upload(name: string, buffer: Buffer = zipFixture()): request.Test {
    return request(app).post(`${apiPrefix}/files/upload`).set('X-API-Key', accessKey)
      .attach('file', buffer, { filename: name, contentType: 'application/octet-stream' });
  }

  it('rejects placing file storage in publicly served web directories', (): void => {
    for (const directory of ['apps/web/public/files', 'apps/web/dist/files']) {
      expect((): ReturnType<typeof loadConfig> => loadConfig({ API_KEY: accessKey, UPLOAD_DIR: directory }))
        .toThrow('Storage directories must be outside the public web build');
    }
  });

  it('reports health and rejects missing and invalid credentials', async (): Promise<void> => {
    await request(app).get('/health').expect(200);
    await request(app).get(`${apiPrefix}/files`).expect(401);
    await request(app).get(`${apiPrefix}/files`).set('X-API-Key', 'wrong').expect(401);
    await request(app).post(`${apiPrefix}/auth/session`).set('Host', 'localhost:3001').set('Origin', 'http://localhost:3001').send({ apiKey: 'wrong' }).expect(401);
  });

  it('protects LAN addresses and returns public web URLs without credentials', async (): Promise<void> => {
    await request(app).get(`${apiPrefix}/server/lan-urls`).expect(401);
    const response = await request(app).get(`${apiPrefix}/server/lan-urls`).set('X-API-Key', accessKey).expect(200);
    expect(Array.isArray(response.body.lanUrls)).toBe(true);
    expect(JSON.stringify(response.body)).not.toContain(accessKey);
    for (const value of response.body.lanUrls) {
      const url = new URL(value);
      expect(['http:', 'https:']).toContain(url.protocol);
      expect(url.pathname).toBe('/');
      expect(url.search).toBe('');
      expect(url.username).toBe('');
      expect(url.password).toBe('');
    }
    const publicConfig = await request(app).get('/app-config.json').expect(200);
    expect(publicConfig.body).toEqual({ apiPrefix });
  });

  it('rate limits repeated login attempts', async (): Promise<void> => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await request(app).post(`${apiPrefix}/auth/session`).set('Host', 'localhost:3001')
        .set('Origin', 'http://localhost:3001').send({ apiKey: 'wrong' }).expect(401);
    }
    await request(app).post(`${apiPrefix}/auth/session`).set('Host', 'localhost:3001')
      .set('Origin', 'http://localhost:3001').send({ apiKey: 'wrong' }).expect(429);
  });

  it('uploads valid ZIP, preserves metadata and exact bytes, and deletes persistently', async (): Promise<void> => {
    const bytes = zipFixture();
    const result = await upload('documents.zip', bytes).expect(201);
    const file = result.body.file;
    expect(file.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(file.shortId).toMatch(/^[A-Z0-9]{5}$/);
    expect(file.originalName).toBe('documents.zip');
    expect(file.size).toBe(bytes.length);
    expect(file.checksum).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(JSON.stringify(file)).not.toContain(directory);
    await request(app).get(`${apiPrefix}/files/${file.shortId}`).set('X-API-Key', accessKey).expect(200)
      .expect((response): void => { expect(response.body.file).toEqual(file); });
    const download = await request(app).get(file.downloadUrl).set('X-API-Key', accessKey).buffer(true).parse((response, callback): void => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer): void => { chunks.push(chunk); });
      response.on('end', (): void => { callback(null, Buffer.concat(chunks)); });
      response.on('error', callback);
    }).expect(200);
    expect(Buffer.from(download.body)).toEqual(bytes);
    expect(download.headers['content-length']).toBe(String(bytes.length));
    expect(download.headers['content-disposition']).toContain('documents.zip');
    const restarted = await createApp(config);
    await request(restarted).get(`${apiPrefix}/files/${file.shortId}`).set('X-API-Key', accessKey).expect(200);
    await request(app).delete(`${apiPrefix}/files/${file.shortId}`).set('X-API-Key', accessKey).expect(204);
    await request(app).get(file.downloadUrl).set('X-API-Key', accessKey).expect(404);
    expect(await readdir(config.uploadDir)).toHaveLength(0);
    expect(await readdir(config.metadataDir)).toHaveLength(0);
  });

  it('accepts supported document and image content and detects Office archive layouts', async (): Promise<void> => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
    await upload('pixel.png', png).expect(201);
    await upload('report.pdf', Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF')).expect(201);
    await upload('table.csv', Buffer.from('name,value\nทดสอบ,1\n')).expect(201);
    const common = [
      { name: '[Content_Types].xml', content: Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
      { name: '_rels/.rels', content: Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>') },
    ];
    await upload('document.docx', zipEntries([...common, { name: 'word/document.xml', content: Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>') }])).expect(201);
    await upload('workbook.xlsx', zipEntries([...common, { name: 'xl/workbook.xml', content: Buffer.from('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>') }])).expect(201);
    await upload('invalid.docx', zipFixture()).expect(400);
    await upload('invalid.png', Buffer.from('text')).expect(400);
  });

  it('keeps concurrently uploaded files distinct', async (): Promise<void> => {
    const results = await Promise.all(Array.from({ length: 5 }, (_, index): Promise<request.Response> => upload(`parallel-${index}.zip`).expect(201)));
    expect(new Set(results.map((result): string => result.body.file.id)).size).toBe(5);
    const listing = await request(app).get(`${apiPrefix}/files`).set('X-API-Key', accessKey).expect(200);
    expect(listing.body.pagination.total).toBe(5);
    expect(await readdir(config.metadataDir)).toHaveLength(5);
  });

  it('preserves Thai filenames in metadata and download headers', async (): Promise<void> => {
    const result = await upload('เอกสารทดสอบ.zip').expect(201);
    expect(result.body.file.originalName).toBe('เอกสารทดสอบ.zip');
    const download = await request(app).get(result.body.file.downloadUrl).set('X-API-Key', accessKey).expect(200);
    expect(download.headers['content-disposition']).toContain(encodeURIComponent('เอกสารทดสอบ.zip'));
  });

  it('searches, filters, sorts and paginates files and reports usage', async (): Promise<void> => {
    await upload('Alpha.zip').expect(201);
    await upload('Beta.zip').expect(201);
    await upload('notes.txt', Buffer.from('text notes')).expect(201);
    const list = await request(app).get(`${apiPrefix}/files?page=1&pageSize=1&search=ALPHA`)
      .set('X-API-Key', accessKey).expect(200);
    expect(list.body.files).toHaveLength(1);
    expect(list.body.files[0].originalName).toBe('Alpha.zip');
    expect(list.body.pagination.total).toBe(1);
    const filtered = await request(app).get(`${apiPrefix}/files?extension=zip&pageSize=1&page=2&sortBy=originalName&sortOrder=asc`)
      .set('X-API-Key', accessKey).expect(200);
    expect(filtered.body.files[0].originalName).toBe('Beta.zip');
    expect(filtered.body.pagination.totalPages).toBe(2);
    const usage = await request(app).get(`${apiPrefix}/storage/usage`).set('X-API-Key', accessKey).expect(200);
    expect(usage.body.totalFiles).toBe(3);
    expect(usage.body.usedBytes).toBeGreaterThan(0);
    expect(usage.body.maxUploadBytes).toBe(30 * 1024 * 1024);
    await request(app).get(`${apiPrefix}/files?pageSize=100000`).set('X-API-Key', accessKey).expect(400);
    await request(app).get(`${apiPrefix}/files/not-a-uuid`).set('X-API-Key', accessKey).expect(400);
  });

  it('rejects invalid content, unsupported extensions and missing or multiple files, cleaning temporary data', async (): Promise<void> => {
    await upload('wrong.zip', Buffer.from('plain text')).expect(400);
    await upload('application.exe', Buffer.from('plain text')).expect(400);
    await request(app).post(`${apiPrefix}/files/upload`).set('X-API-Key', accessKey).expect(400);
    await request(app).post(`${apiPrefix}/files/upload`).set('X-API-Key', accessKey)
      .attach('file', zipFixture(), 'one.zip').attach('file', zipFixture(), 'two.zip').expect(400);
    expect(await readdir(config.tempDir)).toHaveLength(0);
    expect(await readdir(config.uploadDir)).toHaveLength(0);
    expect(await readdir(config.metadataDir)).toHaveLength(0);
  });

  it('accepts exactly 30 MiB and rejects oversized files', async (): Promise<void> => {
    const overhead = zipFixture('boundary.txt', Buffer.alloc(0)).length;
    const bytes = zipFixture('boundary.txt', Buffer.alloc(30 * 1024 * 1024 - overhead, 65));
    expect(bytes.length).toBe(30 * 1024 * 1024);
    await upload('boundary.zip', bytes).expect(201);
    await upload('oversized.zip', Buffer.alloc(30 * 1024 * 1024 + 1, 65)).expect(413);
    expect(await readdir(config.tempDir)).toHaveLength(0);
  });

  it('supports cookie sessions and requires the matching Origin for browser mutations', async (): Promise<void> => {
    const browser = request.agent(app);
    await browser.get(`${apiPrefix}/auth/session`).expect(200)
      .expect((response): void => { expect(response.body.authenticated).toBe(false); });
    const login = await browser.post(`${apiPrefix}/auth/session`).set('Host', 'localhost:3001')
      .set('Origin', 'http://localhost:3001').send({ apiKey: accessKey }).expect(200);
    expect(login.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(login.headers['set-cookie'][0]).toMatch(/SameSite=Strict/i);
    expect(JSON.stringify(login.body)).not.toContain(accessKey);
    await browser.get(`${apiPrefix}/files`).expect(200);
    await browser.post(`${apiPrefix}/files/upload`).set('Host', 'localhost:3001')
      .set('Origin', 'http://other-device:3001').attach('file', zipFixture(), 'other.zip').expect(403);
    await browser.post(`${apiPrefix}/files/upload`).attach('file', zipFixture(), 'browser.zip').expect(403);
    await browser.post(`${apiPrefix}/files/upload`).set('Host', 'localhost:3001')
      .set('Origin', 'http://localhost:3001').attach('file', zipFixture(), 'browser.zip').expect(201);
    await browser.delete(`${apiPrefix}/auth/session`).set('Host', 'localhost:3001')
      .set('Origin', 'http://localhost:3001').expect(200);
    await browser.get(`${apiPrefix}/files`).expect(401);
  });

  it('expires browser sessions and loses them after restart', async (): Promise<void> => {
    const expiring = await createApp({ ...config, sessionTtlMs: 6 });
    const browser = request.agent(expiring);
    await browser.post(`${apiPrefix}/auth/session`).set('Host', 'localhost:3001')
      .set('Origin', 'http://localhost:3001').send({ apiKey: accessKey }).expect(200);
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 20));
    await browser.get(`${apiPrefix}/files`).expect(401);
    const login = await request(app).post(`${apiPrefix}/auth/session`).set('Host', 'localhost:3001')
      .set('Origin', 'http://localhost:3001').send({ apiKey: accessKey }).expect(200);
    const restarted = await createApp(config);
    await request(restarted).get(`${apiPrefix}/files`).set('Cookie', login.headers['set-cookie']).expect(401);
  });

  it('handles storage failures and cleans partial uploads', async (): Promise<void> => {
    await rm(config.uploadDir, { recursive: true });
    await upload('cannot-save.zip').expect(500);
    expect(await readdir(config.tempDir)).toHaveLength(0);
    expect(await readdir(config.metadataDir)).toHaveLength(0);
  });
});
