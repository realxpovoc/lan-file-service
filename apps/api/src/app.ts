import path from 'node:path';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { type AppConfig, loadConfig, webDist } from './config/env.js';
import { FileRepository } from './repositories/file-repository.js';
import { LinkService } from './services/link-service.js';
import { FileService } from './services/file-service.js';
import { apiRoutes } from './routes/api.js';
import { errorHandler } from './middlewares/errors.js';

export async function createApp(config: AppConfig = loadConfig()): Promise<Express> {
  const repository = new FileRepository(config);
  await repository.initialize();
  const service = new FileService(repository, config);
  const links = new LinkService(service, config);
  await links.initialize();
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { 'script-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"], 'img-src': ["'self'", 'data:'], 'connect-src': ["'self'"], 'upgrade-insecure-requests': null } }, strictTransportSecurity: false, crossOriginOpenerPolicy: { policy: 'same-origin' } }));
  app.use(express.json({ limit: '8kb' }));
  app.get('/health', (_request, response): void => { response.json({ status: 'ok' }); });
  app.get('/app-config.json', (_request, response): void => { response.set('Cache-Control', 'no-store').json({ apiPrefix: config.apiPrefix }); });
  app.use(config.apiPrefix, (_request, response, next): void => { response.set('Cache-Control', 'no-store'); next(); }, apiRoutes(config, service, links));
  app.use('/api', (_request, response): void => { response.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route does not exist' } }); });
  app.use(express.static(webDist, { index: false }));
  app.get('/{*path}', (request, response, next): void => {
    if (request.path.includes('.') || !request.accepts('html')) { response.status(404).end(); return; }
    response.sendFile(path.join(webDist, 'index.html'), (error): void => { if (error) next(error); });
  });
  app.use(errorHandler);
  return app;
}
