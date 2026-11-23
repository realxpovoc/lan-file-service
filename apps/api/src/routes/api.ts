import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import type { AppConfig } from '../config/env.js';
import { Authentication } from '../middlewares/auth.js';
import { FileController } from '../controllers/files.js';
import { FileService } from '../services/file-service.js';
import { resumableRoutes } from './resumable.js';
import { getLanUrls } from '../utils/network.js';

export function apiRoutes(config: AppConfig, service: FileService): Router {
  const router = Router();
  const authentication = new Authentication(config);
  const controller = new FileController(service, config);
  const upload = multer({ storage: multer.diskStorage({ destination: config.tempDir, filename: (_request, _file, callback): void => callback(null, `.lan-upload-${randomUUID()}`) }), limits: { fileSize: config.maxUploadBytes, files: 1, fields: 0, parts: 1, fieldNameSize: 100 } });
  const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, handler: (_request, response): void => { response.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Try again later.' } }); } });
  router.get('/auth/session', (request, response): void => { response.json({ authenticated: authentication.authenticated(request) }); });
  router.post('/auth/session', loginLimit, (request, response): void => authentication.login(request, response));
  router.delete('/auth/session', (request, response): void => authentication.logout(request, response));
  router.use(authentication.protect);
  router.use('/uploads/resumable', resumableRoutes(service, config));
  router.get('/server/lan-urls', (request, response): void => {
    const port = request.socket.localPort ?? config.port;
    response.json({ lanUrls: getLanUrls(port, Boolean(config.tlsCertFile && config.tlsKeyFile)) });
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
