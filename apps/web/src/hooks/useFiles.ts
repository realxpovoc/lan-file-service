import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import { deleteFile, listFiles, storageUsage } from '../services/api';
import type { FileFilters, FileList, StorageUsage } from '../types/files';

interface FilesState {
  readonly files: UseQueryResult<FileList, Error>;
  readonly storage: UseQueryResult<StorageUsage, Error>;
  readonly remove: UseMutationResult<unknown, Error, string>;
  readonly refresh: () => Promise<void>;
}

export function useFiles(filters: FileFilters): FilesState {
  const client = useQueryClient();
  async function refresh(): Promise<void> {
    await Promise.all([client.invalidateQueries({ queryKey: ['files'] }), client.invalidateQueries({ queryKey: ['storage'] })]);
  }
  const files = useQuery({ queryKey: ['files', filters], queryFn: () => listFiles(filters), retry: false });
  const storage = useQuery({ queryKey: ['storage'], queryFn: storageUsage, retry: false });
  const remove = useMutation({ mutationFn: deleteFile, onSuccess: refresh });
  return { files, storage, remove, refresh };
}
