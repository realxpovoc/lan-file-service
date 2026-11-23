import type { FileFilters } from '../types/files';

export const initialFilters: FileFilters = { page: 1, pageSize: 10, search: '', extension: '', retention: '', sortBy: 'uploadedAt', sortOrder: 'desc' };
export const sortOptions = [
  { label: 'Newest first', value: 'uploadedAt:desc' },
  { label: 'Oldest first', value: 'uploadedAt:asc' },
  { label: 'Largest first', value: 'size:desc' },
  { label: 'Smallest first', value: 'size:asc' }
] as const;

export function parseSort(value: string): Pick<FileFilters, 'sortBy' | 'sortOrder'> {
  const [field, order] = value.split(':');
  return { sortBy: field === 'size' ? 'size' : 'uploadedAt', sortOrder: order === 'asc' ? 'asc' : 'desc' };
}

export function validateUpload(file: File, maxBytes: number, extensions: readonly string[]): string | null {
  if (file.size > maxBytes) return 'This file exceeds the upload size limit.';
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!extensions.includes(extension)) return 'This file type is not supported.';
  return null;
}
