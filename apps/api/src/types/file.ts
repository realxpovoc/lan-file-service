export interface StoredFile {
  id: string;
  originalName: string;
  extension: string;
  mimeType: string;
  size: number;
  checksum: string;
  uploadedAt: string;
}
