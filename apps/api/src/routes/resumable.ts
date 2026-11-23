import express, { Router, type Response } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import { idSchema } from '../schemas/files.js';
import { FileService } from '../services/file-service.js';
import { ResumableService, type UploadState } from '../services/resumable-service.js';
import { HttpError } from '../utils/errors.js';

async function respond(response: Response, operation: (signal: AbortSignal) => Promise<UploadState>): Promise<void> {
  const abort = new AbortController();
  const disconnected = (): void => { if (!response.writableEnded) abort.abort(); };
  response.once('close', disconnected);
  if (response.destroyed) disconnected();
  try {
    const state = await operation(abort.signal);
    if (!response.destroyed) response.json(state);
  } catch (error) { if (!abort.signal.aborted) throw error; }
  finally { response.off('close', disconnected); }
}

export function resumableRoutes(files: FileService, config: AppConfig): Router {
  const router = Router();
  const uploads = new ResumableService(files, config);
  router.put('/:id', async (request, response): Promise<void> => {
    const id = idSchema.parse(request.params.id).toLowerCase();
    await respond(response, (signal) => uploads.initialize(id, request.body, signal));
  });
  router.get('/:id', (request, response): void => { response.json(uploads.status(idSchema.parse(request.params.id).toLowerCase())); });
  router.patch('/:id', express.raw({ type: 'application/octet-stream', limit: 1024 * 1024 }), async (request, response): Promise<void> => {
    const id = idSchema.parse(request.params.id).toLowerCase();
    if (!request.is('application/octet-stream') || !Buffer.isBuffer(request.body)) throw new HttpError(415, 'INVALID_CONTENT_TYPE', 'Send application/octet-stream chunks');
    const offset = z.string().regex(/^(0|[1-9][0-9]*)$/).transform(Number).pipe(z.number().int().nonnegative().safe()).parse(request.get('Upload-Offset'));
    const chunk: Buffer = request.body;
    await respond(response, (signal) => uploads.append(id, offset, chunk, signal));
  });
  router.post('/:id/complete', async (request, response): Promise<void> => {
    const id = idSchema.parse(request.params.id).toLowerCase();
    await respond(response, (signal) => uploads.complete(id, signal));
  });
  router.delete('/:id', async (request, response): Promise<void> => {
    await uploads.cancel(idSchema.parse(request.params.id).toLowerCase());
    response.status(204).end();
  });
  return router;
}
