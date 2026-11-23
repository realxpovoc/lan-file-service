import { open, rm, stat } from 'node:fs/promises';
import type { Request, Response, NextFunction } from 'express';
import { publicFile } from '../mappers/file.js';
import type { AppConfig } from '../config/env.js';
import { pipeline } from 'node:stream/promises';
import { prepareBundle } from '../services/bundle-service.js';
import { bundleSchema, idSchema, listSchema } from '../schemas/files.js';
import { FileService } from '../services/file-service.js';
import { isMissing } from '../repositories/file-repository.js';
import { HttpError } from '../utils/errors.js';

async function requireStoredFile(filename: string, size: number): Promise<void> {
  const binary = await stat(filename).catch((error: unknown) => {
    if (isMissing(error)) throw new HttpError(404, 'FILE_NOT_FOUND', 'File does not exist');
    throw error;
  });
  if (!binary.isFile() || binary.size !== size) throw new HttpError(404, 'FILE_NOT_FOUND', 'File does not exist');
}

const textPreviewLimit = 64 * 1024;

export class FileController {
  constructor(private readonly service: FileService, private readonly config: AppConfig) {}

  upload = (request: Request, response: Response): Promise<void> => this.receive(request, response);

  async receive(request: Request, response: Response, checkInbox?: () => void): Promise<void> {
    if (!request.file) throw new HttpError(400, 'FILE_REQUIRED', 'Select one file');
    const abort = new AbortController();
    const disconnected = (): void => { if (!response.writableEnded) abort.abort(); };
    response.once('close', disconnected);
    if (response.destroyed) disconnected();
    try {
      checkInbox?.();
      const file = await this.service.upload(request.file, abort.signal, { inbox: Boolean(checkInbox) });
      if (!response.destroyed) response.status(201).json({ file });
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    } finally {
      response.off('close', disconnected);
      await rm(request.file.path, { force: true });
    }
  }

  list = (request: Request, response: Response): void => {
    response.json(this.service.list(listSchema.parse(request.query)));
  };

  metadata = (request: Request, response: Response): void => {
    const file = this.service.repository.get(idSchema.parse(request.params.id));
    response.json({ file: publicFile(file, this.config.apiPrefix) });
  };

  download = async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    const file = this.service.repository.get(idSchema.parse(request.params.id));
    const filename = this.service.repository.binaryPath(file.id);
    await requireStoredFile(filename, file.size);
    if (request.method === 'GET') response.once('finish', (): void => {
      if (response.statusCode === 200 && Number(response.getHeader('Content-Length')) === file.size) {
        this.service.recordEvent('download', file.originalName);
      }
    });
    response.download(filename, file.originalName, { headers: { 'Content-Type': file.mimeType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }, dotfiles: 'deny' }, (error: Error | undefined) => {
      if (error && !request.destroyed) next(isMissing(error) ? new HttpError(404, 'FILE_NOT_FOUND', 'File does not exist') : error);
    });
  };

  preview = async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    const file = this.service.repository.get(idSchema.parse(request.params.id));
    const type = file.mimeType;
    const text = type === 'text/plain' || type === 'text/csv';
    if (!text && !['image/png', 'image/jpeg', 'application/pdf'].includes(type)) {
      throw new HttpError(415, 'PREVIEW_UNSUPPORTED', 'Preview is unavailable for this file type');
    }
    const filename = this.service.repository.binaryPath(file.id);
    await requireStoredFile(filename, file.size);
    response.set('Cache-Control', 'private, no-store');
    if (text) {
      if (request.method === 'HEAD') { response.type('application/json').status(200).end(); return; }
      const handle = await open(filename, 'r').catch((error: unknown) => {
        if (isMissing(error)) throw new HttpError(404, 'FILE_NOT_FOUND', 'File does not exist');
        throw error;
      });
      try {
        const buffer = Buffer.alloc(Math.min(file.size, textPreviewLimit));
        let count = 0;
        while (count < buffer.length) {
          const { bytesRead } = await handle.read(buffer, count, buffer.length - count, count);
          if (!bytesRead) break;
          count += bytesRead;
        }
        const truncated = file.size > textPreviewLimit;
        response.json({ text: new TextDecoder().decode(buffer.subarray(0, count), { stream: truncated }), truncated });
      } finally { await handle.close(); }
      return;
    }
    response.set({
      'Content-Disposition': 'inline',
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'; object-src 'self'; base-uri 'none'; form-action 'none'",
    });
    response.sendFile(filename, { cacheControl: false, dotfiles: 'deny' }, (error: Error | undefined): void => {
      if (error && !response.destroyed) next(isMissing(error) ? new HttpError(404, 'FILE_NOT_FOUND', 'File does not exist') : error);
    });
  };

  bundle = async (request: Request, response: Response): Promise<void> => {
    const { ids } = bundleSchema.parse(request.query);
    const prepared = await prepareBundle(this.service.repository, ids);
    try {
      if (response.destroyed) return;
      response.type('application/zip').attachment('lan-files.zip');
      if (request.method === 'HEAD') { response.status(200).end(); return; }
      const output = prepared.createStream();
      response.once('close', (): void => { prepared.close().catch((error: unknown): void => { console.error('Bundle cleanup failed', error instanceof Error ? error.name : 'Error'); }); });
      await pipeline(output, response);
      this.service.recordEvent('download', `lan-files.zip (${ids.length} files)`);
    } finally { await prepared.close(); }
  };

  remove = async (request: Request, response: Response): Promise<void> => {
    await this.service.repository.delete(idSchema.parse(request.params.id));
    response.status(204).end();
  };

  usage = async (_request: Request, response: Response): Promise<void> => { response.json(await this.service.usage()); };
}
