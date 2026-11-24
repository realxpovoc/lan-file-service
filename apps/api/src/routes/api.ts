import { LinkService } from '../services/link-service.js';
import { fileTypes } from '../config/file-types.js';
import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import multer from 'multer';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { AppConfig } from '../config/env.js';
import { Authentication } from '../middlewares/auth.js';
import { FileController } from '../controllers/files.js';
import { FileService } from '../services/file-service.js';
import { resumableRoutes } from './resumable.js';
import { getLanUrls } from '../utils/network.js';

export function apiRoutes(config: AppConfig, service: FileService, links: LinkService): Router {
  const router = Router();
  const authentication = new Authentication(config);
  const clientKey = config.publicOrigin ? {
    keyGenerator: (request: Request): string => {
      const clientIp = request.get('x-real-ip');
      return ipKeyGenerator(clientIp && isIP(clientIp) ? clientIp : request.ip ?? 'unknown');
    },
  } : {};
  const controller = new FileController(service, config);
  const upload = multer({ storage: multer.diskStorage({ destination: config.tempDir, filename: (_request, _file, callback): void => callback(null, `.lan-upload-${randomUUID()}`) }), limits: { fileSize: config.maxUploadBytes, files: 1, fields: 0, parts: 1, fieldNameSize: 100 } });
  const loginLimit = rateLimit({ ...clientKey, windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, handler: (_request, response): void => { response.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Try again later.' } }); } });
  router.get('/auth/session', (request, response): void => { response.json({ authenticated: authentication.authenticated(request) }); });
  router.post('/auth/session', loginLimit, (request, response): void => authentication.login(request, response));
  router.delete('/auth/session', (request, response): void => authentication.logout(request, response));
  const publicLimit = rateLimit({ ...clientKey, windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false });
  router.use('/public', publicLimit);
  router.get('/public/inbox/:token', (request, response): void => {
    const link = links.require(request.params.token, 'inbox');
    response.json({ label: link.label, expiresAt: link.expiresAt, maxUploadBytes: config.maxUploadBytes, extensions: Object.keys(fileTypes) });
  });
  router.post('/public/inbox/:token', (request, _response, next): void => {
    authentication.validateOrigin(request);
    links.require(request.params.token, 'inbox');
    next();
  }, upload.single('file'), (request, response): Promise<void> => controller.receive(request, response, (): void => {
    links.require(request.params.token, 'inbox');
  }));
  router.get('/public/download/:token', async (request, response, next): Promise<void> => {
    const link = links.require(request.params.token, 'download');
    Object.assign(request.params, { id: link.fileId ?? '' });
    await controller.download(request, response, next);
  });
  router.use(authentication.protect);
  router.get('/links', (_request, response): void => { response.json({ links: links.list() }); });
  router.post('/links', async (request, response): Promise<void> => { response.status(201).json({ link: await links.create(request.body) }); });
  router.delete('/links/:id', async (request, response): Promise<void> => { await links.revoke(request.params.id); response.status(204).end(); });
  router.get('/transfer-events', (_request, response): void => { response.json({ events: service.transferEvents() }); });
  router.use('/uploads/resumable', resumableRoutes(service, config));
  router.get('/server/lan-urls', (request, response): void => {
    const port = request.socket.localPort ?? config.port;
    const lanUrls = config.publicOrigin ? [`${config.publicOrigin}/`] : getLanUrls(port, Boolean(config.tlsCertFile && config.tlsKeyFile));
    response.json({ lanUrls });
  });
  router.post('/files/upload', upload.single('file'), controller.upload);
  router.get('/files', controller.list);
  router.head('/files/bundle', controller.bundle);
  router.get('/files/bundle', controller.bundle);
  router.get('/files/:id', controller.metadata);
  router.get('/files/:id/download', controller.download);
  router.get('/files/:id/preview', controller.preview);
  router.delete('/files/:id', controller.remove);
  router.get('/storage/usage', controller.usage);
  return router;
}
