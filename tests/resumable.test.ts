import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';
import { loadConfig } from '../apps/api/src/config/env.js';
import { accessKey, apiPrefix } from './fixtures.js';

describe('resumable uploads', (): void => {
  let app: Express;
  let directory: string;
  let config: ReturnType<typeof loadConfig>;

  beforeEach(async (): Promise<void> => {
    directory = await mkdtemp(join(tmpdir(), 'lan-resumable-test-'));
    config = loadConfig({ NODE_ENV: 'test', API_KEY: accessKey, UPLOAD_DIR: join(directory, 'uploads'), METADATA_DIR: join(directory, 'metadata'), TEMP_DIR: join(directory, 'tmp') });
    app = await createApp(config);
  });

  afterEach(async (): Promise<void> => {
    await rm(directory, { recursive: true, force: true });
  });

  function endpoint(id: string): string {
    return `${apiPrefix}/uploads/resumable/${id}`;
  }

  function initialize(id: string, size: number, name = 'resumable.txt'): request.Test {
    return request(app).put(endpoint(id)).set('X-API-Key', accessKey).send({ name, size });
  }

  function chunk(id: string, offset: number, bytes: Buffer): request.Test {
    return request(app).patch(endpoint(id)).set('X-API-Key', accessKey).set('Content-Type', 'application/octet-stream').set('Upload-Offset', String(offset)).send(bytes);
  }

  it('authenticates sessions and rejects invalid input and stale offsets', async (): Promise<void> => {
    const id = randomUUID();
    await request(app).put(endpoint(id)).send({ name: 'file.txt', size: 10 }).expect(401);
    await request(app).get(endpoint(id)).expect(401);
    await request(app).patch(endpoint(id)).set('Content-Type', 'application/octet-stream').set('Upload-Offset', '0').send(Buffer.from('a')).expect(401);
    await request(app).delete(endpoint(id)).expect(401);
    await request(app).post(`${endpoint(id)}/complete`).expect(401);
    await initialize('invalid', 10).expect(400);
    await initialize(id, 0).expect(400);
    await initialize(id, 30 * 1024 * 1024 + 1).expect(413);
    await initialize(id, 10).expect(200);
    await chunk(id, 3, Buffer.from('a')).expect(409);
    await chunk(id, 0, Buffer.alloc(1024 * 1024 + 1, 65)).expect(413);
    await chunk(id, 0, Buffer.alloc(11, 65)).expect(400);
    await request(app).post(`${endpoint(id)}/complete`).set('X-API-Key', accessKey).expect(409);
  });

  it('uses authoritative offsets after lost responses and commits exact bytes only once', async (): Promise<void> => {
    const id = randomUUID();
    const bytes = Buffer.concat([Buffer.alloc(1024 * 1024, 65), Buffer.from('ข้อความภาษาไทย')]);
    const created = await initialize(id, bytes.length, 'ต่อเนื่อง.txt').expect(200);
    expect(created.body).toMatchObject({ offset: 0, complete: false });
    await chunk(id, 0, bytes.subarray(0, 1024 * 1024)).expect(200);
    const status = await request(app).get(endpoint(id)).set('X-API-Key', accessKey).expect(200);
    expect(status.body).toMatchObject({ offset: 1024 * 1024, complete: false });
    const replay = await initialize(id, bytes.length, 'ต่อเนื่อง.txt').expect(200);
    expect(replay.body.offset).toBe(1024 * 1024);
    await chunk(id, 0, bytes.subarray(0, 1024 * 1024)).expect(409);
    await chunk(id, 1024 * 1024, bytes.subarray(1024 * 1024)).expect(200);
    const complete = await request(app).post(`${endpoint(id)}/complete`).set('X-API-Key', accessKey).expect(200);
    expect(complete.body).toMatchObject({ offset: bytes.length, complete: true });
    const repeated = await request(app).post(`${endpoint(id)}/complete`).set('X-API-Key', accessKey).expect(200);
    expect(repeated.body).toMatchObject({ offset: bytes.length, complete: true });
    const files = await request(app).get(`${apiPrefix}/files`).set('X-API-Key', accessKey).expect(200);
    expect(files.body.files).toHaveLength(1);
    expect(files.body.files[0].originalName).toBe('ต่อเนื่อง.txt');
    const download = await request(app).get(files.body.files[0].downloadUrl).set('X-API-Key', accessKey).expect(200);
    expect(Buffer.from(download.text)).toEqual(bytes);
    const finished = await request(app).get(endpoint(id)).set('X-API-Key', accessKey).expect(200);
    expect(finished.body).toMatchObject({ offset: bytes.length, complete: true });
  });

  it('cancels partial sessions without stored files and frees quota for the next upload', async (): Promise<void> => {
    config = loadConfig({ NODE_ENV: 'test', API_KEY: accessKey, UPLOAD_DIR: config.uploadDir, METADATA_DIR: config.metadataDir, TEMP_DIR: config.tempDir, STORAGE_QUOTA_MB: 0.001 });
    app = await createApp(config);
    const id = randomUUID();
    await initialize(id, 700).expect(200);
    await chunk(id, 0, Buffer.alloc(350, 65)).expect(200);
    await request(app).delete(endpoint(id)).set('X-API-Key', accessKey).expect(204);
    await request(app).delete(endpoint(id)).set('X-API-Key', accessKey).expect(404);
    await request(app).get(endpoint(id)).set('X-API-Key', accessKey).expect(404);
    expect(await readdir(config.uploadDir)).toHaveLength(0);
    expect(await readdir(config.metadataDir)).toHaveLength(0);
    const next = randomUUID();
    await initialize(next, 700).expect(200);
    await chunk(next, 0, Buffer.alloc(700, 66)).expect(200);
    await request(app).post(`${endpoint(next)}/complete`).set('X-API-Key', accessKey).expect(200);
    const files = await request(app).get(`${apiPrefix}/files`).set('X-API-Key', accessKey).expect(200);
    expect(files.body.files).toHaveLength(1);
  });
});
