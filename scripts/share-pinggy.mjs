import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const [fileId, ...extraArguments] = process.argv.slice(2);
if (extraArguments.length || !/^(?:[a-z0-9]{5}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(fileId ?? '')) {
  throw new Error('Usage: npm run share:pinggy -- <file-id>');
}

const { API_KEY: apiKey, API_PREFIX: prefix = '/api/v1', PORT: port = '3001' } = process.env;
if (!apiKey || !/^\/api\/[a-z0-9-]+$/i.test(prefix) || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error('Check API_KEY, API_PREFIX and PORT in .env before starting the tunnel.');
}

const upstream = `http://127.0.0.1:${port}${prefix}/files/${fileId}/download`;
const localHeaders = { 'X-API-Key': apiKey, 'Accept-Encoding': 'identity' };
const preflight = await fetch(upstream, {
  method: 'HEAD', headers: localHeaders, signal: AbortSignal.timeout(5000), redirect: 'error',
});
if (!preflight.ok) throw new Error(`Local file lookup returned HTTP ${preflight.status}.`);

const sshDirectory = mkdtempSync(join(tmpdir(), 'lan-file-pinggy-'));
process.once('exit', () => rmSync(sshDirectory, { recursive: true, force: true }));
const identity = join(sshDirectory, 'id_ed25519');
execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', identity], { stdio: 'inherit' });

const token = randomBytes(24).toString('base64url');
const expectedPath = Buffer.from(`/d/${token}`);
const server = createServer(async (request, response) => {
  const path = Buffer.from(request.url ?? '');
  if (!['GET', 'HEAD'].includes(request.method) || path.length !== expectedPath.length || !timingSafeEqual(path, expectedPath)) {
    response.writeHead(404).end();
    return;
  }

  const abort = new AbortController();
  response.once('close', () => abort.abort());
  try {
    const file = await fetch(upstream, {
      method: request.method, headers: localHeaders, signal: abort.signal, redirect: 'error',
    });
    if (!file.ok) {
      await file.body?.cancel();
      response.writeHead(file.status === 404 ? 404 : 502).end();
      return;
    }
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    for (const header of ['content-type', 'content-length', 'content-disposition']) {
      const value = file.headers.get(header);
      if (value !== null) response.setHeader(header, value);
    }
    if (file.body) await pipeline(file.body, response);
    else response.end();
  } catch {
    if (response.destroyed) return;
    if (response.headersSent) response.destroy();
    else response.writeHead(502).end();
  }
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const knownHosts = fileURLToPath(new URL('./pinggy-known-hosts', import.meta.url));
const ssh = spawn('ssh', [
  '-T', '-p', '443',
  '-o', 'BatchMode=yes',
  '-o', 'ExitOnForwardFailure=yes',
  '-o', 'ConnectTimeout=10',
  '-o', 'ServerAliveInterval=20',
  '-o', 'ServerAliveCountMax=3',
  '-o', 'StrictHostKeyChecking=yes',
  '-o', 'GlobalKnownHostsFile=none',
  '-o', `UserKnownHostsFile="${knownHosts}"`,
  '-o', 'IdentityAgent=none',
  '-o', 'IdentitiesOnly=yes',
  '-i', identity,
  '-R', `0:127.0.0.1:${server.address().port}`,
  'http@free.pinggy.io', 'x:https',
], { stdio: ['ignore', 'pipe', 'inherit'] });

const lifetime = setTimeout(() => ssh.kill(), 60 * 60 * 1000);
const startup = setTimeout(() => {
  console.error('Pinggy did not return a public URL.');
  process.exitCode = 1;
  ssh.kill();
}, 25_000);

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => ssh.kill());
const output = createInterface({ input: ssh.stdout });
output.on('line', (line) => {
  const match = line.trim().match(/^https:\/\/[a-z0-9-]+\.free\.pinggy\.net$/);
  if (!match) return;
  clearTimeout(startup);
  console.log(`Download URL: ${match[0]}/d/${token}`);
});

ssh.once('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
ssh.once('close', (code) => {
  if (code) process.exitCode = code;
  clearTimeout(startup);
  clearTimeout(lifetime);
  output.close();
  server.close();
  server.closeAllConnections();
});
