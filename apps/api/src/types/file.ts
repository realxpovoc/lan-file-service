export interface StoredFile {
  id: string;
  shortId: string;
  originalName: string;
  extension: string;
  mimeType: string;
  size: number;
  checksum: string;
  uploadedAt: string;
}
