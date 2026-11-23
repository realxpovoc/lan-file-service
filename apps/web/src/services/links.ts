import { apiUrl } from '../config/runtime';
import { request, uploadFile } from './api';
import type { StoredFile } from '../types/files';

export interface SharedLink {
  readonly id: string;
  readonly token: string;
  readonly kind: 'inbox' | 'download';
  readonly label: string;
  readonly fileId?: string;
  readonly expiresAt: string;
  readonly status: 'active' | 'expired' | 'revoked' | 'unavailable';
}
export interface InboxInfo {
  readonly label: string;
  readonly maxUploadBytes: number;
  readonly extensions: string[];
  readonly expiresAt: string;
}
export function listLinks(): Promise<{ links: SharedLink[] }> { return request('/links'); }
export function createLink(data: { kind: 'inbox' | 'download'; label: string; fileId?: string; expiresInHours: number }): Promise<{ link: SharedLink }> {
  return request('/links', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
}
export function revokeLink(id: string): Promise<void> { return request(`/links/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
export function getInbox(token: string): Promise<InboxInfo> { return request(`/public/inbox/${encodeURIComponent(token)}`); }
export function sendToInbox(token: string, file: File, onProgress: (value: number) => void, signal: AbortSignal): Promise<StoredFile> {
  return uploadFile(file, onProgress, signal, `/public/inbox/${encodeURIComponent(token)}`);
}
export function sharedLinkUrl(link: SharedLink, origin: string): string {
  if (link.kind === 'inbox') return `${origin}/receive#${encodeURIComponent(link.token)}`;
  return new URL(apiUrl(`/public/download/${encodeURIComponent(link.token)}`), origin).href;
}
