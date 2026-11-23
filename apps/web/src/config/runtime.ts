import { parseRuntimeConfig } from '../mappers/runtime';

let apiPrefix = '/api/v1';

export async function loadRuntimeConfig(): Promise<void> {
  const response = await fetch('/app-config.json', { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Unable to connect to the file server. Please refresh to try again.');
  const data: unknown = await response.json();
  apiPrefix = parseRuntimeConfig(data).apiPrefix;
}

export function apiUrl(path: string): string {
  return `${apiPrefix}${path}`;
}
