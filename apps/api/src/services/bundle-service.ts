import { open, type FileHandle } from 'node:fs/promises';
import type { ReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import yazl from 'yazl';
import type { StoredFile } from '../types/file.js';
import { FileRepository, isMissing } from '../repositories/file-repository.js';
import { HttpError } from '../utils/errors.js';

interface BundleSource {
  readonly file: StoredFile;
  readonly handle: FileHandle;
  readonly entryName: string;
}

function portableName(name: string): string {
  const normalized = name.normalize('NFC');
  const replaced = [...normalized].map((character) => {
    if (character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 || '<>:"/\\|?*'.includes(character)) return '_';
    return character;
  }).join('').replace(/[. ]+$/u, '');
  const basename = replaced;
  if (!basename) return 'file';
  const deviceName = basename.split('.')[0]?.trimEnd() ?? '';
  if (/^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/iu.test(deviceName)) return `_${basename}`;
  return basename;
}

function uniqueEntryName(name: string, usedNames: Set<string>): string {
  const safeName = portableName(name);
  const extension = path.posix.extname(safeName);
  const originalStem = safeName.slice(0, safeName.length - extension.length);
  let stem = '';
  for (const character of originalStem) {
    if (Buffer.byteLength(stem + character + extension, 'utf8') > 240) break;
    stem += character;
  }
  let candidate = stem + extension;
  let suffix = 2;
  while (usedNames.has(candidate.toLocaleLowerCase('en-US'))) {
    candidate = `${stem} (${suffix})${extension}`;
    suffix += 1;
  }
  usedNames.add(candidate.toLocaleLowerCase('en-US'));
  return candidate;
}

export class PreparedBundle {
  private readonly streams = new Set<ReadStream>();
  private output?: Readable;
  private closed = false;
  private closing?: Promise<PromiseSettledResult<void>[]>;

  constructor(private readonly sources: readonly BundleSource[]) {}

  createStream(): Readable {
    if (this.closed || this.output) throw new Error('Bundle is no longer available');
    const zip = new yazl.ZipFile();
    const output = zip.outputStream;
    if (!(output instanceof Readable)) throw new Error('ZIP output does not support streaming');
    this.output = output;
    zip.on('error', (error: Error): void => { output.destroy(error); });
    for (const source of this.sources) {
      zip.addReadStreamLazy(source.entryName, { size: source.file.size, compress: false, mtime: new Date(source.file.uploadedAt), mode: 0o100600 }, (callback): void => {
        if (this.closed) return;
        const stream = source.handle.createReadStream({ autoClose: false, start: 0 });
        this.streams.add(stream);
        stream.once('close', (): void => { this.streams.delete(stream); });
        callback(null, stream);
      });
    }
    zip.end();
    return output;
  }

  async close(): Promise<void> {
    if (this.closing) { await this.closing; return; }
    this.closed = true;
    this.output?.destroy();
    for (const stream of this.streams) stream.destroy();
    this.closing = Promise.allSettled(this.sources.map((source) => source.handle.close()));
    await this.closing;
  }
}

export async function prepareBundle(repository: FileRepository, ids: readonly string[]): Promise<PreparedBundle> {
  const files = ids.map((id) => repository.get(id));
  const sources: BundleSource[] = [];
  const usedNames = new Set<string>();
  try {
    for (const file of files) {
      const handle = await open(repository.binaryPath(file.id), 'r');
      const source = { file, handle, entryName: uniqueEntryName(file.originalName, usedNames) };
      sources.push(source);
      const details = await handle.stat();
      if (!details.isFile() || details.size !== file.size) throw new HttpError(404, 'FILE_NOT_FOUND', 'File does not exist');
    }
    return new PreparedBundle(sources);
  } catch (error) {
    await Promise.allSettled(sources.map((source) => source.handle.close()));
    if (isMissing(error)) throw new HttpError(404, 'FILE_NOT_FOUND', 'File does not exist');
    throw error;
  }
}
