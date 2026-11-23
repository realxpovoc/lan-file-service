import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { getLanUrls } from './utils/network.js';

const config = loadConfig();
const app = await createApp(config);
const server = config.tlsCertFile && config.tlsKeyFile
  ? createHttpsServer({ cert: await readFile(config.tlsCertFile), key: await readFile(config.tlsKeyFile) }, app)
  : createHttpServer(app);
const protocol = config.tlsCertFile ? 'https' : 'http';
server.listen(config.port, config.host, (): void => {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  const urls = [`${protocol}://127.0.0.1:${port}/`, ...getLanUrls(port, Boolean(config.tlsCertFile && config.tlsKeyFile))];
  for (const url of urls) console.log(`Web ${url}\nAPI ${new URL(config.apiPrefix, url).href}`);
});
server.requestTimeout = 120_000;
server.headersTimeout = 30_000;
server.on('error', (error): void => { console.error(error.message); process.exitCode = 1; });
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, (): void => { server.close(); server.closeIdleConnections(); });
