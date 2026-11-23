import { randomBytes, randomUUID } from 'node:crypto';
import { open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import { isMissing } from '../repositories/file-repository.js';
import { HttpError } from '../utils/errors.js';
import type { FileService } from './file-service.js';

const linkSchema = z.object({ id: z.uuid(), token: z.string().regex(/^[a-f0-9]{64}$/), kind: z.enum(['inbox', 'download']), label: z.string().min(1).max(120), fileId: z.uuid().optional(), expiresAt: z.iso.datetime(), revoked: z.boolean() });
const createSchema = z.object({ kind: z.enum(['inbox', 'download']), label: z.string().trim().min(1).max(120).optional(), fileId: z.uuid().optional(), expiresInHours: z.number().int().min(1).max(720).default(24) }).strict();
type Link = z.infer<typeof linkSchema>;
type LinkStatus = 'active' | 'expired' | 'revoked' | 'unavailable';
type ManagedLink = Omit<Link, 'revoked'> & { status: LinkStatus };
const linkCapacity = 1000;

export class LinkService {
  private links: Link[] = [];
  private pending: Promise<unknown> = Promise.resolve();
  private readonly filename: string;

  constructor(private readonly files: FileService, config: AppConfig) {
    this.filename = path.join(config.metadataDir, '.lan-links');
  }

  async initialize(): Promise<void> {
    try { this.links = z.array(linkSchema).max(linkCapacity).parse(JSON.parse(await readFile(this.filename, 'utf8'))); }
    catch (error) { if (!isMissing(error)) throw error; }
  }

  private status(link: Link): LinkStatus {
    if (link.revoked) return 'revoked';
    if (Date.parse(link.expiresAt) <= Date.now()) return 'expired';
    if (link.kind === 'download' && (!link.fileId || !this.files.repository.has(link.fileId))) return 'unavailable';
    return 'active';
  }

  private managed(link: Link): ManagedLink {
    const { id, token, kind, label, fileId, expiresAt } = link;
    return { id, token, kind, label, fileId, expiresAt, status: this.status(link) };
  }

  list(): ManagedLink[] {
    return this.links.map((link) => this.managed(link)).reverse();
  }

  require(token: unknown, kind: Link['kind']): Link {
    const link = this.links.find((entry) => entry.token === token && entry.kind === kind);
    if (!link || this.status(link) !== 'active') throw new HttpError(404, 'LINK_UNAVAILABLE', 'This link expired, was revoked, or is unavailable');
    return link;
  }

  private change<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.catch(() => {});
    return result;
  }

  private async save(links: Link[]): Promise<void> {
    const temporary = `${this.filename}-${randomUUID()}`;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      try { await handle.writeFile(JSON.stringify(links)); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temporary, this.filename);
      this.links = links;
    } finally { await rm(temporary, { force: true }); }
  }

  create(body: unknown): Promise<ManagedLink> {
    const input = createSchema.parse(body);
    return this.change(async () => {
      const links = [...this.links];
      if (links.length >= linkCapacity) {
        const inactive = links.findIndex((link) => this.status(link) !== 'active');
        if (inactive < 0) throw new HttpError(409, 'LINK_CAPACITY', 'Revoke an active link before creating another');
        links.splice(inactive, 1);
      }
      const file = input.kind === 'download' ? this.files.repository.get(z.uuid().parse(input.fileId)) : undefined;
      const link: Link = { id: randomUUID(), token: randomBytes(32).toString('hex'), kind: input.kind, label: input.label ?? file?.originalName.slice(0, 120) ?? 'File inbox', ...(file ? { fileId: file.id } : {}), expiresAt: new Date(Date.now() + input.expiresInHours * 3_600_000).toISOString(), revoked: false };
      await this.save([...links, link]);
      return this.managed(link);
    });
  }

  revoke(id: unknown): Promise<void> {
    const parsed = z.uuid().parse(id);
    return this.change(async () => {
      if (!this.links.some((link) => link.id === parsed)) throw new HttpError(404, 'LINK_UNAVAILABLE', 'Link does not exist');
      await this.save(this.links.map((link) => link.id === parsed ? { ...link, revoked: true } : link));
    });
  }
}
