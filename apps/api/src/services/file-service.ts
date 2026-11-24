import { createReadStream } from 'node:fs';
import { chmod, statfs } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import type { AppConfig } from '../config/env.js';
import { fileTypes } from '../config/file-types.js';
import type { ListQuery } from '../schemas/files.js';
import type { StoredFile } from '../types/file.js';
import { FileRepository } from '../repositories/file-repository.js';
import { validateFile } from './validate-file.js';
import { publicFile } from '../mappers/file.js';
import { HttpError } from '../utils/errors.js';

export class FileService {
  private reservedBytes = 0;
  private readonly events: { id: string; kind: 'upload' | 'inbox' | 'download'; name: string; at: string }[] = [];

  recordEvent(kind: 'upload' | 'inbox' | 'download', name: string): void {
    this.events.unshift({ id: randomUUID(), kind, name, at: new Date().toISOString() });
    this.events.splice(100);
  }

  transferEvents(): readonly { id: string; kind: 'upload' | 'inbox' | 'download'; name: string; at: string }[] {
    return [...this.events];
  }

  constructor(readonly repository: FileRepository, private readonly config: AppConfig) {}

  reserve(size: number): () => void {
    const quota = this.config.quotaBytes;
    if (quota !== null && this.repository.usedBytes() + this.reservedBytes + size > quota) throw new HttpError(507, 'STORAGE_QUOTA_EXCEEDED', 'Storage quota exceeded. Free some space before uploading.');
    this.reservedBytes += size;
    let released = false;
    return (): void => {
      if (released) return;
      released = true;
      this.reservedBytes -= size;
    };
  }

  async upload(file: Pick<Express.Multer.File, 'path' | 'originalname' | 'size'>, signal: AbortSignal, options: { reserved?: boolean; unicodeName?: boolean; inbox?: boolean } = {}): Promise<ReturnType<typeof publicFile>> {
    signal.throwIfAborted();
    const originalName = options.unicodeName ? file.originalname : decodeFilename(file.originalname);
    if (originalName.length === 0 || originalName.length > 255 || [...originalName].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 || character === '/' || character === '\\')) throw new HttpError(400, 'INVALID_FILENAME', 'Invalid filename');
    const release = options.reserved ? (): void => {} : this.reserve(file.size);
    try {
      const type = await validateFile(file.path, originalName);
      signal.throwIfAborted();
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file.path, { signal })) hash.update(chunk);
      const metadata: StoredFile = {
        id: randomUUID(), shortId: this.repository.createShortId(), originalName, ...type, size: file.size,
        checksum: hash.digest('hex'), uploadedAt: new Date().toISOString(),
      };
      await chmod(file.path, 0o600);
      await this.repository.insert(metadata, file.path, signal);
      this.recordEvent(options.inbox ? 'inbox' : 'upload', originalName);
      return publicFile(metadata, this.config.apiPrefix);
    } finally {
      release();
    }
  }

  private retentionCutoff(): number | null {
    const days = this.config.retentionDays;
    return days === null ? null : Date.now() - days * 86_400_000;
  }

  list(query: ListQuery): { files: ReturnType<typeof publicFile>[]; pagination: { page: number; pageSize: number; total: number; totalPages: number } } {
    const needle = query.search.toLocaleLowerCase();
    const cutoff = this.retentionCutoff();
    const filtered = this.repository.list().filter((file) =>
      file.originalName.toLocaleLowerCase().includes(needle) &&
      (!query.extension || file.extension === query.extension) &&
      (query.retention !== 'expired' || (cutoff !== null && Date.parse(file.uploadedAt) <= cutoff)));
    const direction = query.sortOrder === 'asc' ? 1 : -1;
    filtered.sort((left, right) => {
      const a = left[query.sortBy];
      const b = right[query.sortBy];
      const result = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
      return direction * result || left.id.localeCompare(right.id);
    });
    const start = (query.page - 1) * query.pageSize;
    return { files: filtered.slice(start, start + query.pageSize).map((file) => publicFile(file, this.config.apiPrefix)), pagination: { page: query.page, pageSize: query.pageSize, total: filtered.length, totalPages: Math.ceil(filtered.length / query.pageSize) } };
  }

  async usage(): Promise<{ totalFiles: number; usedBytes: number; capacityBytes: number | null; availableBytes: number | null; maxUploadBytes: number; extensions: string[]; quotaBytes: number | null; retentionDays: number | null; retentionEligibleCount: number }> {
    const storage = await statfs(this.config.uploadDir).catch(() => null);
    const capacityBytes = storage ? storage.blocks * storage.bsize : null;
    const availableBytes = storage ? storage.bavail * storage.bsize : null;
    const files = this.repository.list();
    const cutoff = this.retentionCutoff();
    return { totalFiles: files.length, usedBytes: this.repository.usedBytes(), capacityBytes, availableBytes, maxUploadBytes: this.config.maxUploadBytes, extensions: Object.keys(fileTypes), quotaBytes: this.config.quotaBytes, retentionDays: this.config.retentionDays, retentionEligibleCount: cutoff === null ? 0 : files.filter((file) => Date.parse(file.uploadedAt) <= cutoff).length };
  }
}

function decodeFilename(name: string): string {
  if ([...name].some((character) => character.charCodeAt(0) > 255)) return name;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(name, 'latin1')); } catch { return name; }
}
