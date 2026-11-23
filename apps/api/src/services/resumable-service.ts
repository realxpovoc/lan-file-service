import { open, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import { getFileType } from '../config/file-types.js';
import { FileService } from './file-service.js';
import { HttpError } from '../utils/errors.js';

const sessionLifetime = 30 * 60_000;
const maximumChunk = 1024 * 1024;
const uploadSchema = z.object({ name: z.string().min(1).max(255), size: z.number().int().positive() }).strict();

interface UploadSession {
  readonly name: string;
  readonly size: number;
  readonly filename: string;
  readonly release: () => void;
  offset: number;
  complete: boolean;
  busy: boolean;
  timer?: NodeJS.Timeout;
}

export interface UploadState {
  offset: number;
  complete: boolean;
}

export class ResumableService {
  private readonly sessions = new Map<string, UploadSession>();

  constructor(private readonly files: FileService, private readonly config: AppConfig) {}

  private state(session: UploadSession): UploadState {
    return { offset: session.offset, complete: session.complete };
  }

  private requireSession(id: string): UploadSession {
    const session = this.sessions.get(id);
    if (!session) throw new HttpError(404, 'UPLOAD_NOT_FOUND', 'Upload session expired or does not exist. Start a new upload.');
    if (session.busy) throw new HttpError(409, 'UPLOAD_BUSY', 'Upload operation is in progress. Retry after checking its status.');
    this.touch(id, session);
    return session;
  }

  private touch(id: string, session: UploadSession): void {
    clearTimeout(session.timer);
    session.timer = setTimeout((): void => {
      if (session.busy) { this.touch(id, session); return; }
      session.busy = true;
      this.discard(id, session).catch((error: unknown): void => { console.error('Upload expiry cleanup failed', error instanceof Error ? error.name : 'Error'); });
    }, sessionLifetime);
    session.timer.unref();
  }

  private async discard(id: string, session: UploadSession): Promise<void> {
    clearTimeout(session.timer);
    try { await rm(session.filename, { force: true }); }
    finally { session.release(); this.sessions.delete(id); }
  }

  async initialize(id: string, body: unknown, signal: AbortSignal): Promise<UploadState> {
    const input = uploadSchema.parse(body);
    if (input.size > this.config.maxUploadBytes) throw new HttpError(413, 'LIMIT_FILE_SIZE', 'File exceeds upload size limit');
    if ([...input.name].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 || character === '/' || character === '\\')) throw new HttpError(400, 'INVALID_FILENAME', 'Invalid filename');
    if (!getFileType(path.extname(input.name).slice(1).toLowerCase())) throw new HttpError(400, 'UNSUPPORTED_FILE_TYPE', 'Unsupported file extension');
    if (this.sessions.has(id)) {
      const session = this.requireSession(id);
      if (session.name !== input.name || session.size !== input.size) throw new HttpError(409, 'UPLOAD_METADATA_MISMATCH', 'Upload identifier already belongs to a different file');
      return this.state(session);
    }
    if (this.sessions.size >= 1024 || [...this.sessions.values()].filter((session) => !session.complete).length >= 16) throw new HttpError(429, 'UPLOAD_CAPACITY', 'Too many upload sessions. Finish or cancel existing uploads.');
    const release = this.files.reserve(input.size);
    const session: UploadSession = { ...input, filename: path.join(this.config.tempDir, `.lan-resume-${id}`), release, offset: 0, complete: false, busy: true };
    this.sessions.set(id, session);
    try {
      signal.throwIfAborted();
      await writeFile(session.filename, Buffer.alloc(0), { flag: 'wx', mode: 0o600 });
      signal.throwIfAborted();
      session.busy = false;
      this.touch(id, session);
      return this.state(session);
    } catch (error) { await this.discard(id, session); throw error; }
  }

  status(id: string): UploadState {
    return this.state(this.requireSession(id));
  }

  async append(id: string, offset: number, chunk: Buffer, signal: AbortSignal): Promise<UploadState> {
    const session = this.requireSession(id);
    if (session.complete) throw new HttpError(409, 'UPLOAD_COMPLETE', 'Upload is already complete');
    if (offset !== session.offset) throw new HttpError(409, 'UPLOAD_OFFSET_MISMATCH', 'Upload offset changed. Check the current offset before retrying.');
    if (chunk.length < 1 || chunk.length > maximumChunk || offset + chunk.length > session.size) throw new HttpError(400, 'INVALID_CHUNK_SIZE', 'Send a nonempty chunk up to 1 MiB within the declared file size');
    session.busy = true;
    try {
      const handle = await open(session.filename, 'r+');
      try {
        signal.throwIfAborted();
        let written = 0;
        while (written < chunk.length) {
          const result = await handle.write(chunk, written, chunk.length - written, offset + written);
          if (result.bytesWritten === 0) throw new Error('Upload write made no progress');
          written += result.bytesWritten;
          signal.throwIfAborted();
        }
        await handle.sync();
        signal.throwIfAborted();
        session.offset += chunk.length;
      } catch (error) { await handle.truncate(offset); throw error; }
      finally { await handle.close(); }
      return this.state(session);
    } catch (error) {
      if (!signal.aborted) await this.discard(id, session);
      throw error;
    } finally {
      session.busy = false;
      if (this.sessions.has(id)) this.touch(id, session);
    }
  }

  async complete(id: string, signal: AbortSignal): Promise<UploadState> {
    const session = this.requireSession(id);
    if (session.complete) return this.state(session);
    if (session.offset !== session.size) throw new HttpError(409, 'UPLOAD_INCOMPLETE', 'Upload all bytes before completing');
    signal.throwIfAborted();
    session.busy = true;
    try {
      const file = { path: session.filename, originalname: session.name, size: session.size };
      await this.files.upload(file, new AbortController().signal, { reserved: true, unicodeName: true });
      session.complete = true;
      session.release();
      return this.state(session);
    } catch (error) { await this.discard(id, session); throw error; }
    finally {
      session.busy = false;
      if (this.sessions.has(id)) this.touch(id, session);
    }
  }

  async cancel(id: string): Promise<void> {
    const session = this.requireSession(id);
    if (session.complete) throw new HttpError(409, 'UPLOAD_COMPLETE', 'Completed files must be deleted through file management');
    session.busy = true;
    await this.discard(id, session);
  }
}
