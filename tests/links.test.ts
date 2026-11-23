import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../apps/api/src/app.js';
import { loadConfig } from '../apps/api/src/config/env.js';
import { accessKey, apiPrefix } from './fixtures.js';

const base = apiPrefix;
const host = 'lan.test:3001';
const name = 'inbox-receipt.txt';
let directory: string;
let config: ReturnType<typeof loadConfig>;
let app: Express;

beforeEach(async (): Promise<void> => {
  directory = await mkdtemp(join(tmpdir(), 'lan-links-test-'));
  config = loadConfig({
    NODE_ENV: 'test', API_KEY: accessKey,
    UPLOAD_DIR: join(directory, 'uploads'),
    METADATA_DIR: join(directory, 'metadata'),
    TEMP_DIR: join(directory, 'tmp'),
  });
  app = await createApp(config);
});

afterEach(async (): Promise<void> => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

function createInbox(): request.Test {
  return request(app).post(`${base}/links`).set('X-API-Key', accessKey)
    .send({ kind: 'inbox', label: 'Receipts', expiresInHours: 1 });
}

function submit(path: string, origin = `http://${host}`): request.Test {
  return request(app).post(path).set('Host', host).set('Origin', origin)
    .attach('file', Buffer.from('received bytes'), name);
}

it('allows an inbox guest to upload without giving access to files, links, or transfer events', async (): Promise<void> => {
  await request(app).get(`${base}/links`).expect(401);
  await request(app).get(`${base}/transfer-events`).expect(401);
  const { body: { link } } = await createInbox().expect(201);
  const inbox = `${base}/public/inbox/${link.token}`;
  const info = await request(app).get(inbox).expect(200);
  expect(info.body).toMatchObject({ label: 'Receipts', maxUploadBytes: config.maxUploadBytes, expiresAt: link.expiresAt });
  expect(JSON.stringify(info.body)).not.toContain(link.token);
  await request(app).get(`${base}/public/download/${link.token}`).expect(404);
  await submit(inbox, 'https://another.test').expect(403);
  const { body: { file } } = await submit(inbox).expect(201);
  expect(file.originalName).toBe(name);
  await request(app).get(`${base}/files`).expect(401);
  await request(app).get(`${base}/files/${file.id}/download`).expect(401);

  const restarted = await createApp(config);
  await request(restarted).get(inbox).expect(200);
  const events = await request(app).get(`${base}/transfer-events`).set('X-API-Key', accessKey).expect(200);
  expect(events.body.events).toEqual([expect.objectContaining({ kind: 'inbox', name })]);
  expect(JSON.stringify(events.body)).not.toContain(link.token);

  await request(restarted).delete(`${base}/links/${link.id}`).set('X-API-Key', accessKey).expect(204);
  await request(restarted).get(inbox).expect(404);
  const links = await request(restarted).get(`${base}/links`).set('X-API-Key', accessKey).expect(200);
  expect(links.body.links).toEqual([expect.objectContaining({ id: link.id, status: 'revoked' })]);
});

it('shares one file and records completed downloads without counting HEAD or partial responses', async (): Promise<void> => {
  const { body: { file } } = await request(app).post(`${base}/files/upload`).set('X-API-Key', accessKey)
    .attach('file', Buffer.from('shared bytes'), 'shared.txt').expect(201);
  const { body: { link } } = await request(app).post(`${base}/links`).set('X-API-Key', accessKey)
    .send({ kind: 'download', fileId: file.id, expiresInHours: 1 }).expect(201);
  const download = `${base}/public/download/${link.token}`;
  await request(app).head(download).expect(200);
  await request(app).get(download).set('Range', 'bytes=0-2').expect(206);
  await request(app).get(download).expect(200).expect('Content-Disposition', /shared\.txt/).expect('shared bytes');
  const events = await request(app).get(`${base}/transfer-events`).set('X-API-Key', accessKey).expect(200);
  expect(events.body.events.map((event: { kind: string }) => event.kind)).toEqual(['download', 'upload']);

  await request(app).delete(`${base}/files/${file.id}`).set('X-API-Key', accessKey).expect(204);
  await request(app).get(download).expect(404);
  const links = await request(app).get(`${base}/links`).set('X-API-Key', accessKey).expect(200);
  expect(links.body.links).toEqual([expect.objectContaining({ status: 'unavailable' })]);
});

it('enforces the expiry time on the server', async (): Promise<void> => {
  const { body: { link } } = await createInbox().expect(201);
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(link.expiresAt) + 1);
  const links = await request(app).get(`${base}/links`).set('X-API-Key', accessKey).expect(200);
  expect(links.body.links).toEqual([expect.objectContaining({ status: 'expired' })]);
  await submit(`${base}/public/inbox/${link.token}`).expect(404);
  expect((await request(app).get(`${base}/files`).set('X-API-Key', accessKey).expect(200)).body.files).toEqual([]);
});
