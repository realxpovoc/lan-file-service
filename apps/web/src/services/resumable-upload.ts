import { apiUrl } from '../config/runtime';
import { responseError } from './api';

export const resumableThreshold = 1024 * 1024;

interface UploadState {
  readonly offset: number;
  readonly complete: boolean;
}

class UploadHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function createUploadId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-');
}

function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    function abort(): void {
      clearTimeout(timer);
      reject(new DOMException('Upload cancelled.', 'AbortError'));
    }
    const timer = window.setTimeout((): void => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

async function stateRequest(url: string, init: RequestInit, signal: AbortSignal): Promise<UploadState> {
  const response = await fetch(url, { ...init, credentials: 'same-origin', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
  if (!response.ok) {
    const body: { error?: { message?: string } } = await response.json().catch(() => ({}));
    throw new UploadHttpError(response.status, responseError(body, response.status).message);
  }
  const value: unknown = await response.json();
  if (typeof value !== 'object' || value === null || !('offset' in value) || !('complete' in value) || typeof value.offset !== 'number' || !Number.isSafeInteger(value.offset) || value.offset < 0 || typeof value.complete !== 'boolean') throw new Error('Invalid upload state returned by server.');
  return { offset: value.offset, complete: value.complete };
}

async function waitForServer(signal: AbortSignal): Promise<void> {
  for (const milliseconds of [500, 1000, 2000, 4000, 8000, 8000]) {
    await delay(milliseconds, signal);
    try {
      const health = await fetch('/health', { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]) });
      if (health.ok) return;
    } catch {
      if (signal.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
    }
  }
  throw new Error('Server is unavailable. Keep this tab open and retry when the connection returns.');
}

export async function discardResumableUpload(id: string): Promise<void> {
  try {
    await fetch(apiUrl(`/uploads/resumable/${id}`), { method: 'DELETE', credentials: 'same-origin', keepalive: true, signal: AbortSignal.timeout(5000) });
  } catch {
    return;
  }
}

function validateState(state: UploadState, size: number): void {
  if (state.offset > size || state.complete && state.offset !== size) throw new Error('Server returned an inconsistent upload offset.');
}

export async function resumableUpload(file: File, id: string, signal: AbortSignal, onProgress: (percent: number) => void, onWaiting: (waiting: boolean) => void): Promise<void> {
  const url = apiUrl(`/uploads/resumable/${id}`);
  let recoveries = 0;
  let conflicts = 0;
  while (!signal.aborted) {
    try {
      let state = await stateRequest(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, size: file.size }) }, signal);
      if (recoveries > 0 || conflicts > 0) state = await stateRequest(url, { method: 'GET' }, signal);
      validateState(state, file.size);
      onProgress(Math.min(99, Math.round(state.offset / file.size * 100)));
      onWaiting(false);
      while (!state.complete && state.offset < file.size) {
        const offset = state.offset;
        state = await stateRequest(url, { method: 'PATCH', headers: { 'Content-Type': 'application/octet-stream', 'Upload-Offset': String(offset) }, body: file.slice(offset, Math.min(offset + resumableThreshold, file.size)) }, signal);
        validateState(state, file.size);
        if (state.offset <= offset) throw new Error('Server did not confirm the uploaded chunk.');
        onProgress(Math.min(99, Math.round(state.offset / file.size * 100)));
      }
      if (!state.complete) state = await stateRequest(`${url}/complete`, { method: 'POST' }, signal);
      validateState(state, file.size);
      if (!state.complete) throw new Error('Server did not confirm the completed upload.');
      return;
    } catch (error) {
      if (signal.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
      if (error instanceof UploadHttpError && error.status === 409 && conflicts < 4) {
        conflicts += 1;
        await delay(Math.min(500 * conflicts, 2000), signal);
        continue;
      }
      const transient = error instanceof TypeError || error instanceof DOMException && error.name === 'TimeoutError' || error instanceof UploadHttpError && [408, 429, 502, 503, 504].includes(error.status);
      if (!transient || recoveries >= 4) throw error;
      recoveries += 1;
      onWaiting(true);
      await waitForServer(signal);
    }
  }
  throw new DOMException('Upload cancelled.', 'AbortError');
}
