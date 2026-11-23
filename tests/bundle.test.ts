import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';
import { loadConfig } from '../apps/api/src/config/env.js';
import { accessKey, apiPrefix, readZipEntries } from './fixtures.js';

describe('selected file ZIP bundles', (): void => {
  let app: Express;
  let directory: string;
  let config: ReturnType<typeof loadConfig>;

  beforeEach(async (): Promise<void> => {
    directory = await mkdtemp(join(tmpdir(), 'lan-bundle-test-'));
    config = loadConfig({
      NODE_ENV: 'test', API_KEY: accessKey,
      UPLOAD_DIR: join(directory, 'uploads'),
      METADATA_DIR: join(directory, 'metadata'),
      TEMP_DIR: join(directory, 'tmp'),
    });
    app = await createApp(config);
  });

  afterEach(async (): Promise<void> => {
    await rm(directory, { recursive: true, force: true });
  });

  async function upload(name: string, content: string): Promise<string> {
    const response = await request(app).post(`${apiPrefix}/files/upload`).set('X-API-Key', accessKey)
      .attach('file', Buffer.from(content), { filename: name, contentType: 'text/plain' }).expect(201);
    return response.body.file.id;
  }

  function bundle(ids: string[]): request.Test {
    return request(app).get(`${apiPrefix}/files/bundle`).query({ ids: ids.join(',') }).set('X-API-Key', accessKey)
      .buffer(true).parse((response, callback): void => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer): void => { chunks.push(chunk); });
        response.on('end', (): void => { callback(null, Buffer.concat(chunks)); });
        response.on('error', callback);
      });
  }

  it('requires authentication and validates bounded distinct UUID selections', async (): Promise<void> => {
    const ids = [randomUUID(), randomUUID()];
    await request(app).get(`${apiPrefix}/files/bundle`).query({ ids: ids.join(',') }).expect(401);
    await request(app).head(`${apiPrefix}/files/bundle`).query({ ids: ids.join(',') }).expect(401);
    for (const value of ['', ids[0], `${ids[0]},${ids[0]}`, `${ids[0]},invalid`, Array.from({ length: 26 }, (): string => randomUUID()).join(',')]) {
      await request(app).get(`${apiPrefix}/files/bundle`).query({ ids: value }).set('X-API-Key', accessKey).expect(400);
    }
  });

  it('preserves Thai names and every selected byte while resolving duplicate names', async (): Promise<void> => {
    const files = [
      { name: 'เอกสารภาษาไทย.txt', content: 'เนื้อหาไฟล์ภาษาไทย' },
      { name: 'report.txt', content: 'first report' },
      { name: 'report.txt', content: 'second report' },
      { name: 'report (2).txt', content: 'pre-existing suffixed report' },
    ];
    const ids: string[] = [];
    for (const file of files) ids.push(await upload(file.name, file.content));
    await upload('excluded.txt', 'This file must stay outside the archive');
    const response = await bundle(ids).expect(200);
    expect(response.headers['content-type']).toContain('application/zip');
    expect(response.headers['content-disposition']).toContain('attachment');
    expect(response.headers['content-disposition']).toContain('lan-files.zip');
    const entries = await readZipEntries(response.body);
    expect(entries).toHaveLength(files.length);
    expect(new Set(entries.map((entry): string => entry.name.toLocaleLowerCase('en-US'))).size).toBe(files.length);
    expect(entries.some((entry): boolean => entry.name === 'เอกสารภาษาไทย.txt')).toBe(true);
    expect(entries.find((entry): boolean => entry.name === 'เอกสารภาษาไทย.txt')?.content).toEqual(Buffer.from(files[0].content));
    expect(entries.some((entry): boolean => entry.name === 'excluded.txt')).toBe(false);
    expect(entries.map((entry): string => entry.content.toString('base64')).sort())
      .toEqual(files.map((file): string => Buffer.from(file.content).toString('base64')).sort());
  });

  it('accepts the maximum selection of 25 files', async (): Promise<void> => {
    const ids = await Promise.all(Array.from({ length: 25 }, (_, index): Promise<string> => upload(`entry-${index}.txt`, `file ${index}`)));
    const response = await bundle(ids).expect(200);
    expect(await readZipEntries(response.body)).toHaveLength(25);
  });

  it('preflights HEAD without bytes and reports missing files before sending attachment headers', async (): Promise<void> => {
    const ids = [await upload('one.txt', 'one'), await upload('two.txt', 'two')];
    const response = await request(app).head(`${apiPrefix}/files/bundle`).query({ ids: ids.join(',') }).set('X-API-Key', accessKey).expect(200);
    expect(response.headers['content-type']).toContain('application/zip');
    expect(response.headers['content-disposition']).toContain('lan-files.zip');
    expect(response.text).toBeUndefined();
    const unknown = await request(app).get(`${apiPrefix}/files/bundle`).query({ ids: [ids[0], randomUUID()].join(',') }).set('X-API-Key', accessKey).expect(404);
    expect(unknown.headers['content-disposition']).toBeUndefined();
    expect(unknown.headers['content-type']).toContain('application/json');
    await rm(join(config.uploadDir, ids[1]));
    for (const method of ['get', 'head'] as const) {
      const missing = await request(app)[method](`${apiPrefix}/files/bundle`).query({ ids: ids.join(',') }).set('X-API-Key', accessKey).expect(404);
      expect(missing.headers['content-disposition']).toBeUndefined();
      expect(missing.headers['content-type']).toContain('application/json');
    }
  });
});
