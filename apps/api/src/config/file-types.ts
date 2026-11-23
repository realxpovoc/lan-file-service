export const fileTypes = {
  zip: { mimeType: 'application/zip', kind: 'zip' },
  pdf: { mimeType: 'application/pdf', kind: 'pdf' },
  docx: { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'docx' },
  xlsx: { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'xlsx' },
  txt: { mimeType: 'text/plain', kind: 'text' },
  csv: { mimeType: 'text/csv', kind: 'text' },
  png: { mimeType: 'image/png', kind: 'png' },
  jpg: { mimeType: 'image/jpeg', kind: 'jpeg' },
  jpeg: { mimeType: 'image/jpeg', kind: 'jpeg' },
} as const;

export function getFileType(extension: string): (typeof fileTypes)[keyof typeof fileTypes] | undefined {
  return Object.entries(fileTypes).find(([key]) => key === extension)?.[1];
}
