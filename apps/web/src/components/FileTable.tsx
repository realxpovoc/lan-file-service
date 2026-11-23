import { ChevronLeft, ChevronRight, FolderOpen, LoaderCircle } from 'lucide-react';
import { useRef, useState, type ReactElement } from 'react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fileColumns } from '../config/table';
import { FilePreviewDialog } from './FilePreviewDialog';
import type { FileActionHandler, FileSelection } from '../config/table';
import type { FileFilters, FileList, StoredFile } from '../types/files';

interface FileTableProps {
  readonly data?: FileList;
  readonly filters: FileFilters;
  readonly loading: boolean;
  readonly onPageChange: (page: number, pageSize: number) => void;
  readonly onAction: FileActionHandler;
  readonly selection: FileSelection;
}

export function FileTable({ data, filters, loading, onPageChange, onAction, selection }: FileTableProps): ReactElement {
  const [preview, setPreview] = useState<StoredFile | null>(null);
  const previewTrigger = useRef<HTMLButtonElement | null>(null);
  const columns = fileColumns(onAction, selection, (file, trigger): void => {
    previewTrigger.current = trigger;
    setPreview(file);
  });
  const total = data?.pagination.total ?? 0;
  const totalPages = Math.max(1, data?.pagination.totalPages ?? 1);
  const first = total ? (filters.page - 1) * filters.pageSize + 1 : 0;
  const last = Math.min(filters.page * filters.pageSize, total);
  const pages = Array.from({ length: Math.min(5, totalPages) }, (_, index) => Math.max(1, Math.min(filters.page - 2, totalPages - 4)) + index);
  let emptyLabel = filters.retention ? 'No old files to review' : 'No files yet';
  if (filters.search || filters.extension) emptyLabel = 'No matching files';
  return <div>
    <Table className="w-full table-fixed text-xs md:table-auto" aria-label="Shared files" aria-busy={loading}>
      <TableHeader className="bg-muted/45"><TableRow>{columns.map((column) => <TableHead className={`h-11 px-3 text-xs font-medium text-muted-foreground md:px-5 ${column.className}`} key={column.key}>{column.title}</TableHead>)}</TableRow></TableHeader>
      <TableBody>
        {(data?.files ?? []).map((file) => <TableRow key={file.id} data-row-key={file.id}>{columns.map((column) => <TableCell key={column.key} className={`px-3 py-5 text-muted-foreground md:px-5 ${column.className}`}>{column.render(file)}</TableCell>)}</TableRow>)}
        {!data?.files.length && <TableRow><TableCell colSpan={columns.length} className="py-16 text-center">
          {loading ? <div role="status" className="flex flex-col items-center gap-3 text-muted-foreground"><LoaderCircle className="size-6 animate-spin" aria-hidden="true" /><span>Loading files…</span></div> : <div className="flex flex-col items-center gap-3 text-muted-foreground"><FolderOpen className="size-9 stroke-1 text-primary/40" aria-hidden="true" /><span>{emptyLabel}</span></div>}
        </TableCell></TableRow>}
      </TableBody>
    </Table>
    <div className="flex flex-col items-start justify-between gap-4 border-t px-4 py-4 text-xs text-muted-foreground sm:flex-row sm:items-center md:px-5">
      <span>{first}–{last} of {total} files</span>
      <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
        <select aria-label="Files per page" className="h-8 rounded-md border bg-card px-2 text-xs text-foreground" value={filters.pageSize} onChange={(event): void => onPageChange(1, Number(event.target.value))}>{[10, 20, 50].map((size) => <option value={size} key={size}>{size} / page</option>)}</select>
        <nav className="flex items-center gap-1" aria-label="File pagination">
          <Button variant="ghost" size="icon" className="size-8" aria-label="Previous page" disabled={filters.page <= 1 || loading} onClick={(): void => onPageChange(filters.page - 1, filters.pageSize)}><ChevronLeft className="size-4" aria-hidden="true" /></Button>
          {pages.map((page) => <Button variant={page === filters.page ? 'secondary' : 'ghost'} size="icon" className="size-8" aria-label={`Page ${page}`} aria-current={page === filters.page ? 'page' : undefined} onClick={(): void => onPageChange(page, filters.pageSize)} key={page}>{page}</Button>)}
          <Button variant="ghost" size="icon" className="size-8" aria-label="Next page" disabled={filters.page >= totalPages || loading} onClick={(): void => onPageChange(filters.page + 1, filters.pageSize)}><ChevronRight className="size-4" aria-hidden="true" /></Button>
        </nav>
      </div>
    </div>
    {preview && <FilePreviewDialog key={preview.id} file={preview} onClose={(): void => setPreview(null)} restoreFocus={(): void => { previewTrigger.current?.focus(); }} />}
  </div>;
}
