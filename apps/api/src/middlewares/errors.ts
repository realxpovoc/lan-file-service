import type { ErrorRequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { HttpError } from '../utils/errors.js';

export const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, next): void => {
  if (response.headersSent) { next(error); return; }
  if (error instanceof HttpError) {
    response.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  if (error instanceof multer.MulterError) {
    const oversized = error.code === 'LIMIT_FILE_SIZE';
    response.status(oversized ? 413 : 400).json({ error: { code: error.code, message: oversized ? 'File exceeds upload size limit' : 'Upload one file using the file field' } });
    return;
  }
  if (error instanceof ZodError) { response.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Invalid request parameters' } }); return; }
  if (error instanceof SyntaxError && 'status' in error && error.status === 400) { response.status(400).json({ error: { code: 'INVALID_JSON', message: 'Invalid JSON request' } }); return; }
  if (error instanceof Error && 'status' in error && error.status === 413) { response.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request exceeds size limit' } }); return; }
  console.error('Request failed', error instanceof Error && 'code' in error ? error.code : 'INTERNAL_ERROR');
  response.status(500).json({ error: { code: 'STORAGE_ERROR', message: 'Unable to complete storage operation' } });
};
