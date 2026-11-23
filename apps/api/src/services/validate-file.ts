import { readFile, open } from 'node:fs/promises';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';
import { getFileType } from '../config/file-types.js';
import { HttpError } from '../utils/errors.js';

async function inspectZip(filename: string): Promise<Set<string>> {
  return new Promise((resolve, reject) => {
    yauzl.open(filename, { lazyEntries: true, autoClose: true, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
      if (error || !zip) { reject(new HttpError(400, 'INVALID_CONTENT', 'Invalid ZIP structure')); return; }
      const entries = new Set<string>();
      const rawEntryOptions: yauzl.ZipFileOptions & { decodeFileData: boolean } = { decodeFileData: false, decompress: null, decrypt: null, start: null, end: null };
      let finished = false;
      const fail = (): void => {
        if (finished) return;
        finished = true;
        zip.close();
        reject(new HttpError(400, 'INVALID_CONTENT', 'Invalid ZIP structure'));
      };
      zip.on('error', fail);
      zip.on('entry', (entry: yauzl.Entry) => {
        if (entries.has(entry.fileName)) { fail(); return; }
        entries.add(entry.fileName);
        zip.openReadStream(entry, rawEntryOptions, (streamError, stream) => {
          if (streamError || !stream) { fail(); return; }
          stream.on('error', fail);
          stream.on('end', () => { if (!finished) zip.readEntry(); });
          stream.resume();
        });
      });
      zip.on('end', () => {
        if (finished) return;
        finished = true;
        resolve(entries);
      });
      zip.readEntry();
    });
  });
}

function validatePng(buffer: Buffer): boolean {
  if (!buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
  let offset = 8;
  let first = true;
  let hasData = false;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const kind = buffer.toString('ascii', offset + 4, offset + 8);
    if (offset + length + 12 > buffer.length) return false;
    if (crc32(buffer.subarray(offset + 4, offset + 8 + length)) !== buffer.readUInt32BE(offset + 8 + length)) return false;
    if (first && (kind !== 'IHDR' || length !== 13)) return false;
    if (kind === 'IDAT') hasData = true;
    if (kind === 'IEND') return length === 0 && hasData && offset + 12 === buffer.length;
    first = false;
    offset += length + 12;
  }
  return false;
}

function validateJpeg(buffer: Buffer): boolean {
  if (buffer.length < 4 || buffer[0] !== 255 || buffer[1] !== 216) return false;
  let offset = 2;
  let hasFrame = false;
  let hasScan = false;
  const frameMarkers = [192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207];
  while (offset < buffer.length) {
    if (buffer[offset] !== 255) return false;
    while (buffer[offset] === 255) offset += 1;
    const marker = buffer[offset];
    offset += 1;
    if (marker === 217) return hasFrame && hasScan && offset === buffer.length;
    if (marker === undefined || marker === 0 || marker === 216 || offset + 2 > buffer.length) return false;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) return false;
    if (frameMarkers.includes(marker)) {
      if (length < 8 || buffer.readUInt16BE(offset + 3) === 0 || buffer.readUInt16BE(offset + 5) === 0) return false;
      hasFrame = true;
    }
    offset += length;
    if (marker !== 218) continue;
    if (!hasFrame) return false;
    hasScan = true;
    while (offset < buffer.length) {
      if (buffer[offset] !== 255) { offset += 1; continue; }
      const next = buffer[offset + 1];
      if (next === 0 || (next !== undefined && next >= 208 && next <= 215)) { offset += 2; continue; }
      break;
    }
  }
  return false;
}

async function validateBinary(filename: string, kind: string): Promise<boolean> {
  const buffer = await readFile(filename);
  if (kind === 'png') return validatePng(buffer);
  if (kind === 'jpeg') return validateJpeg(buffer);
  if (kind === 'pdf') return buffer.subarray(0, 5).toString() === '%PDF-' && buffer.subarray(-1024).toString('latin1').includes('%%EOF');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    for (const character of text) {
      const code = character.charCodeAt(0);
      if (code < 32 && ![9, 10, 13].includes(code)) return false;
    }
    return true;
  } catch { return false; }
}

export async function validateFile(filename: string, originalName: string): Promise<{ extension: string; mimeType: string }> {
  const extension = path.extname(originalName).slice(1).toLowerCase();
  const type = getFileType(extension);
  if (!type) throw new HttpError(400, 'UNSUPPORTED_FILE_TYPE', 'Unsupported file extension');
  if (['zip', 'docx', 'xlsx'].includes(type.kind)) {
    const handle = await open(filename, 'r');
    const header = Buffer.alloc(4);
    try { await handle.read(header, 0, 4, 0); } finally { await handle.close(); }
    if (!['504b0304', '504b0506'].includes(header.toString('hex'))) throw new HttpError(400, 'INVALID_CONTENT', 'Invalid ZIP signature');
    const names = await inspectZip(filename);
    const officeRoots: Record<string, string> = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml' };
    const root = officeRoots[type.kind];
    if (root && (!names.has('[Content_Types].xml') || !names.has('_rels/.rels') || !names.has(root))) throw new HttpError(400, 'INVALID_CONTENT', 'Invalid Office archive structure');
  } else if (!await validateBinary(filename, type.kind)) throw new HttpError(400, 'INVALID_CONTENT', 'File content does not match the extension');
  return { extension, mimeType: type.mimeType };
}
