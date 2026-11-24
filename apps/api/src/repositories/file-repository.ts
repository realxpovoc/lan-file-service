import { mkdir, readFile, readdir, rename, rm, stat, writeFile, open } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import type { StoredFile } from '../types/file.js';
import { HttpError } from '../utils/errors.js';

const metadataSchema = z.object({
  id: z.uuid(), shortId: z.string().regex(/^[A-Z0-9]{5}$/).optional(), originalName: z.string().min(1).max(255), extension: z.string(), mimeType: z.string(),
  size: z.number().int().nonnegative(), checksum: z.string().regex(/^[a-f0-9]{64}$/), uploadedAt: z.iso.datetime(),
});

export class FileRepository {
  private readonly files = new Map<string, StoredFile>();
  private readonly deleting = new Set<string>();

  constructor(private readonly config: AppConfig) {}

  binaryPath(id: string): string {
    return path.join(this.config.uploadDir, id);
  }

  private metadataPath(id: string): string {
    return path.join(this.config.metadataDir, `${id}.json`);
  }

  async initialize(): Promise<void> {
    await Promise.all([this.config.uploadDir, this.config.metadataDir, this.config.tempDir].map(async (directory) => mkdir(directory, { recursive: true, mode: 0o700 })));
    for (const name of await readdir(this.config.metadataDir)) {
      if (!name.endsWith('.json')) continue;
      const parsed = metadataSchema.parse(JSON.parse(await readFile(path.join(this.config.metadataDir, name), 'utf8')));
      const file = { ...parsed, shortId: parsed.shortId ?? this.createShortId() };
      if (name !== `${parsed.id}.json`) throw new Error('Invalid metadata filename');
      try {
        const binary = await stat(this.binaryPath(parsed.id));
        if (!binary.isFile() || binary.size !== parsed.size) throw new Error('Stored file integrity mismatch');
        this.files.set(parsed.id, file);
        if (!parsed.shortId) await this.saveMetadata(file);
      } catch (error) {
        if (isMissing(error)) {
          await rm(this.metadataPath(parsed.id), { force: true });
        } else throw error;
      }
    }
    for (const name of await readdir(this.config.tempDir)) {
      if (/^\.lan-(upload|resume)-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(name)) await rm(path.join(this.config.tempDir, name), { force: true });
    }
    for (const name of await readdir(this.config.metadataDir)) {
      if (!/^\.lan-[a-f0-9-]+\.(pending|deleted)$/.test(name)) continue;
      const markerPath = path.join(this.config.metadataDir, name);
      const marker = metadataSchema.parse(JSON.parse(await readFile(markerPath, 'utf8')));
      if (name !== `.lan-${marker.id}.pending` && name !== `.lan-${marker.id}.deleted`) throw new Error('Invalid recovery marker');
      if (!this.files.has(marker.id)) await rm(this.binaryPath(marker.id), { force: true });
      await rm(markerPath, { force: true });
    }
  }

  createShortId(): string {
    const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let id: string;
    do {
      const bytes = randomBytes(5);
      id = [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
    } while ([...this.files.values()].some((file) => file.shortId === id));
    return id;
  }

  private async saveMetadata(file: StoredFile): Promise<void> {
    const temporary = path.join(this.config.metadataDir, '.lan-metadata-' + randomBytes(8).toString('hex') + '.pending');
    await writeFile(temporary, JSON.stringify(file), { flag: 'wx', mode: 0o600 });
    await rename(temporary, this.metadataPath(file.id));
  }

  list(): StoredFile[] {
    return [...this.files.values()];
  }

  usedBytes(): number {
    let total = 0;
    for (const file of this.files.values()) total += file.size;
    return total;
  }

  has(id: string): boolean {
    return this.files.has(id);
  }

  get(id: string): StoredFile {
    const file = this.files.get(id) ?? [...this.files.values()].find((entry) => entry.shortId === id.toUpperCase());
    if (!file) throw new HttpError(404, 'FILE_NOT_FOUND', 'File does not exist');
    return file;
  }

  async insert(file: StoredFile, temporaryPath: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const staging = path.join(this.config.metadataDir, `.lan-${file.id}.pending`);
    let binaryMoved = false;
    try {
      await writeFile(staging, JSON.stringify(file), { flag: 'wx', mode: 0o600 });
      const handle = await open(staging, 'r');
      try { await handle.sync(); } finally { await handle.close(); }
      signal.throwIfAborted();
      await rename(temporaryPath, this.binaryPath(file.id));
      binaryMoved = true;
      signal.throwIfAborted();
      await rename(staging, this.metadataPath(file.id));
      this.files.set(file.id, file);
    } catch (error) {
      await rm(staging, { force: true });
      if (binaryMoved) await rm(this.binaryPath(file.id), { force: true });
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    const file = this.get(id);
    const internalId = file.id;
    if (this.deleting.has(internalId)) throw new HttpError(409, 'FILE_BUSY', 'File deletion is already in progress');
    this.deleting.add(internalId);
    const tombstone = path.join(this.config.metadataDir, `.lan-${internalId}.deleted`);
    try {
      await rename(this.metadataPath(internalId), tombstone);
      try {
        await rm(this.binaryPath(internalId), { force: true });
      } catch (error) {
        await rename(tombstone, this.metadataPath(internalId));
        throw error;
      }
      this.files.delete(internalId);
      await rm(tombstone, { force: true });
    } finally { this.deleting.delete(internalId); }
  }
}

export function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
