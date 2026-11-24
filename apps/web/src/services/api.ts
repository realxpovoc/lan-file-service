import { apiUrl } from '../config/runtime';
import type { FileFilters, FileList, StorageUsage, StoredFile } from '../types/files';

interface ErrorResponse { readonly error?: { readonly message?: string } }

export function responseError(body: ErrorResponse, status: number): Error {
  if (status === 401) window.dispatchEvent(new Event('session-expired'));
  return new Error(body.error?.message ?? `Request failed (${status}). Please try again.`);
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), { ...init, credentials: 'same-origin' });
  if (!response.ok) {
    const body: ErrorResponse = await response.json().catch(() => ({}));
    throw responseError(body, response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function getSession(): Promise<{ authenticated: boolean }> {
  return request('/auth/session');
}

export function login(apiKey: string): Promise<{ authenticated: boolean }> {
  return request('/auth/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey }) });
}

export function logout(): Promise<unknown> {
  return request('/auth/session', { method: 'DELETE' });
}

export function listFiles(filters: FileFilters): Promise<FileList> {
  const query = new URLSearchParams(Object.entries(filters).map(([key, value]) => [key, String(value)]));
  if (!filters.extension) query.delete('extension');
  if (!filters.retention) query.delete('retention');
  return request(`/files?${query.toString()}`);
}

export function storageUsage(): Promise<StorageUsage> {
  return request('/storage/usage');
}

export async function getLanUrls(): Promise<readonly string[]> {
  const response = await request<{ lanUrls: unknown }>('/server/lan-urls');
  if (!Array.isArray(response.lanUrls)) throw new Error('Invalid network information from the server.');
  const urls = new Set<string>();
  for (const value of response.lanUrls) {
    if (typeof value !== 'string') continue;
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) continue;
      if (url.protocol === 'https:' && url.origin === window.location.origin) { urls.add(url.href); continue; }
      if (!/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) ||
        url.hostname.startsWith('127.') || url.hostname === '0.0.0.0') continue;
      urls.add(`${url.origin}/`);
    } catch {
      continue;
    }
  }
  return [...urls];
}

export function deleteFile(id: string): Promise<unknown> {
  return request(`/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function uploadFile(file: File, onProgress: (percent: number) => void, signal?: AbortSignal, path = '/files/upload'): Promise<StoredFile> {
  if (signal?.aborted) return Promise.reject(new DOMException('Upload cancelled.', 'AbortError'));
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    function abort(): void {
      xhr.abort();
    }
    function cleanup(): void {
      signal?.removeEventListener('abort', abort);
      xhr.upload.onprogress = null;
      xhr.onload = null;
      xhr.onerror = null;
      xhr.onabort = null;
    }
    function fail(error: Error): void {
      cleanup();
      reject(error);
    }
    xhr.open('POST', apiUrl(path));
    xhr.withCredentials = true;
    xhr.upload.onprogress = (event): void => {
      if (event.lengthComputable && !signal?.aborted) onProgress(Math.min(99, Math.round(event.loaded / event.total * 100)));
    };
    xhr.onerror = (): void => fail(new Error('Upload interrupted. Check your connection and try again.'));
    xhr.onabort = (): void => fail(new DOMException('Upload cancelled.', 'AbortError'));
    xhr.onload = (): void => {
      try {
        const body: { file: StoredFile } & ErrorResponse = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          cleanup();
          resolve(body.file);
        } else fail(responseError(body, xhr.status));
      } catch {
        fail(new Error('The server returned an unreadable response.'));
      }
    };
    const form = new FormData();
    form.append('file', file);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      xhr.send(form);
    } catch (error) {
      fail(error instanceof Error ? error : new Error('Unable to start the upload.'));
    }
  });
}

export async function prepareBundleDownload(ids: readonly string[]): Promise<string> {
  const query = new URLSearchParams({ ids: ids.join(',') });
  const url = apiUrl(`/files/bundle?${query.toString()}`);
  const response = await fetch(url, { method: 'HEAD', credentials: 'same-origin' });
  if (!response.ok) {
    const messages: Record<number, string> = {
      400: 'Select between 2 and 25 distinct files for a ZIP download.',
      401: 'Your session has expired. Sign in again to download these files.',
      404: 'A selected file is no longer available. Clear the selection and refresh the file list.'
    };
    throw responseError({ error: { message: messages[response.status] ?? 'Unable to prepare the ZIP download. Please try again.' } }, response.status);
  }
  return url;
}

export interface TransferEvent {
  readonly id: string;
  readonly kind: 'upload' | 'inbox' | 'download';
  readonly name: string;
  readonly at: string;
}

export function listTransferEvents(): Promise<{ events: TransferEvent[] }> {
  return request('/transfer-events');
}
