import type { StoredFile } from '../types/file.js';

export function publicFile(file: StoredFile, apiPrefix: string): StoredFile & { downloadUrl: string } {
  return { ...file, downloadUrl: `${apiPrefix}/files/${file.shortId}/download` };
}
