import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../apps/api/dist/app.js';
import { loadConfig } from '../apps/api/dist/config/env.js';

const directory = await mkdtemp(join(tmpdir(), 'lan-e2e-'));
const app = await createApp(loadConfig({
  NODE_ENV: 'production',
  PORT: 3101,
  UPLOAD_DIR: join(directory, 'uploads'),
  METADATA_DIR: join(directory, 'metadata'),
  TEMP_DIR: join(directory, 'tmp'),
}));
const server = app.listen(3101, '0.0.0.0');
async function stop() {
  await new Promise((resolve) => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
