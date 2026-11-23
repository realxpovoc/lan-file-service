export interface StoredFile {
  readonly id: string;
  readonly originalName: string;
  readonly extension: string;
  readonly mimeType: string;
  readonly size: number;
  readonly checksum: string;
  readonly uploadedAt: string;
  readonly downloadUrl: string;
}

export interface FileFilters {
  readonly page: number;
  readonly pageSize: number;
  readonly search: string;
  readonly extension: string;
  readonly retention: '' | 'expired';
  readonly sortBy: 'uploadedAt' | 'size' | 'originalName';
  readonly sortOrder: 'asc' | 'desc';
}

export interface FileList {
  readonly files: StoredFile[];
  readonly pagination: { readonly page: number; readonly pageSize: number; readonly total: number; readonly totalPages: number };
}

export interface StorageUsage {
  readonly totalFiles: number;
  readonly usedBytes: number;
  readonly capacityBytes: number | null;
  readonly maxUploadBytes: number;
  readonly extensions: string[];
  readonly quotaBytes: number | null;
  readonly retentionDays: number | null;
  readonly retentionEligibleCount: number;
}
