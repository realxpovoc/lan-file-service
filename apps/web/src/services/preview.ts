import { apiUrl } from '../config/runtime';
import { responseError } from './api';
import type { StoredFile } from '../types/files';

type PreviewKind = 'image' | 'pdf' | 'text';
type Preview =
  | { readonly kind: 'image' | 'pdf'; readonly url: string }
  | { readonly kind: 'text'; readonly text: string; readonly truncated: boolean };

export function previewKind(mimeType: string): PreviewKind | null {
  if (mimeType === 'image/png' || mimeType === 'image/jpeg') return 'image';
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === 'text/plain' || mimeType === 'text/csv') return 'text';
  return null;
}

export async function loadPreview(file: StoredFile, signal: AbortSignal): Promise<Preview> {
  const kind = previewKind(file.mimeType);
  if (!kind) throw new Error('Preview is unavailable for this file type.');
  const url = apiUrl(`/files/${encodeURIComponent(file.id)}/preview`);
  const response = await fetch(url, { method: kind === 'text' ? 'GET' : 'HEAD', credentials: 'same-origin', signal });
  if (!response.ok) {
    throw responseError({ error: { message: response.status === 404 ? 'This file is no longer available.' : 'Unable to preview this file.' } }, response.status);
  }
  if (kind !== 'text') return { kind, url };
  const data: unknown = await response.json();
  if (typeof data !== 'object' || data === null || !('text' in data) || typeof data.text !== 'string' ||
    !('truncated' in data) || typeof data.truncated !== 'boolean') throw new Error('The server returned an invalid text preview.');
  return { kind, text: data.text, truncated: data.truncated };
}
