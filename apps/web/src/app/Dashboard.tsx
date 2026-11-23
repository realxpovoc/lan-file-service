import { Download, LoaderCircle, LogOut, RefreshCw, Search } from 'lucide-react';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { LinkManager } from '../components/LinkManager';
import { Brand } from '../components/Brand';
import { FileTable } from '../components/FileTable';
import { NotificationsDialog } from '../components/NotificationsDialog';
import { PhoneAccessDialog } from '../components/PhoneAccessDialog';
import { StorageDashboard } from '../components/StorageDashboard';
import { TransferHistoryDialog } from '../components/TransferHistoryDialog';
import { UploadPanel } from '../components/UploadPanel';
import { initialFilters, parseSort, sortOptions } from '../config/files';
import type { FileActionHandler } from '../config/table';
import { useFiles } from '../hooks/useFiles';
import type { FileFilters, StoredFile } from '../types/files';
import { prepareBundleDownload } from '../services/api';
import { recordTransfer } from '../services/transfer-history';
import { copyText } from '../utils/clipboard';
import { errorMessage } from '../utils/format';

interface DashboardProps {
  readonly onLogout: () => void;
  readonly loggingOut: boolean;
}

export function Dashboard({ onLogout, loggingOut }: DashboardProps): ReactElement {
  const [page, setPage] = useState<'files' | 'links'>('files');
  const [sharingFile, setSharingFile] = useState<StoredFile | null>(null);
  const [filters, setFilters] = useState<FileFilters>(initialFilters);
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [preparingBundle, setPreparingBundle] = useState(false);
  const bundlePending = useRef(false);
  const [deleting, setDeleting] = useState<StoredFile | null>(null);
  const { files, storage, remove, refresh } = useFiles(filters);
  useEffect(() => {
    const timer = window.setTimeout((): void => setFilters((current) => ({ ...current, search, page: 1 })), 300);
    return (): void => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const totalPages = files.data?.pagination.totalPages;
    if (totalPages !== undefined && filters.page > Math.max(1, totalPages)) setFilters((current) => ({ ...current, page: Math.max(1, totalPages) }));
  }, [files.data?.pagination.totalPages, filters.page]);
  async function copyValue(value: string, label: string): Promise<void> {
    try {
      await copyText(value);
      toast.success(`${label} copied.`);
    } catch (error) {
      toast.error('Unable to copy', { description: errorMessage(error) });
    }
  }
  async function confirmDelete(): Promise<void> {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      setSelectedIds((current) => current.filter((id) => id !== deleting.id));
      setSelectionError(null);
      setDeleting(null);
      toast.success('File deleted.');
    } catch (error) {
      toast.error('Unable to delete', { description: errorMessage(error) });
    }
  }
  const onAction: FileActionHandler = (action, file): void => {
    if (action === 'share') { setSharingFile(file); setPage('links'); }
    if (action === 'delete') { remove.reset(); setDeleting(file); }
    if (action === 'copyId') copyValue(file.id, 'File ID').catch(() => {});
    if (action === 'copyUrl') copyValue(new URL(file.downloadUrl, window.location.origin).href, 'Download URL').catch(() => {});
  };
  function retry(): void {
    refresh().catch((error: unknown): void => { toast.error('Unable to refresh', { description: errorMessage(error) }); });
  }
  function selectFiles(ids: readonly string[], checked: boolean): void {
    const next = checked ? [...new Set([...selectedIds, ...ids])] : selectedIds.filter((id) => !ids.includes(id));
    if (next.length > 25) {
      setSelectionError('Select up to 25 files at a time. Clear some selections before adding more.');
      return;
    }
    setSelectedIds(next);
    setSelectionError(null);
  }
  async function downloadBundle(): Promise<void> {
    if (bundlePending.current || selectedIds.length < 2 || selectedIds.length > 25) return;
    bundlePending.current = true;
    setPreparingBundle(true);
    setSelectionError(null);
    try {
      const url = await prepareBundleDownload(selectedIds);
      const link = document.createElement('a');
      link.href = url;
      link.download = '';
      document.body.append(link);
      link.click();
      link.remove();
      recordTransfer(`lan-files.zip (${selectedIds.length} files)`, null, 'download-requested');
    } catch (error) {
      setSelectionError(errorMessage(error));
    } finally {
      bundlePending.current = false;
      setPreparingBundle(false);
    }
  }
  const refreshing = files.isFetching || storage.isFetching;
  return <div className="min-h-dvh">
    <header className="sticky top-0 z-30 border-b bg-card"><div className="mx-auto flex min-h-20 max-w-7xl items-center justify-between gap-2 px-3 py-4 sm:gap-4 sm:px-8">
      <Brand />
      <div className="flex items-center gap-1 sm:gap-4">
        <span className="hidden items-center gap-2 text-xs text-muted-foreground lg:inline-flex"><span className="size-1.5 rounded-full bg-primary shadow-sm shadow-primary/50" />Connected to your server</span>
        <NotificationsDialog />
        <TransferHistoryDialog />
        <PhoneAccessDialog />
        <Button variant="outline" className="max-sm:size-8 max-sm:px-0" aria-label="Sign out" disabled={loggingOut} onClick={onLogout}><LogOut className="size-4" aria-hidden="true" /><span className="hidden sm:inline">Sign out</span></Button>
      </div>
    </div></header>
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-8 sm:py-11">
      <nav className="mb-6 flex gap-2" aria-label="Management pages"><Button variant={page === 'files' ? 'default' : 'outline'} aria-pressed={page === 'files'} onClick={(): void => setPage('files')}>Files</Button><Button variant={page === 'links' ? 'default' : 'outline'} aria-pressed={page === 'links'} onClick={(): void => setPage('links')}>Inboxes &amp; links</Button></nav>
      {page === 'links' && <LinkManager file={sharingFile} onClearFile={(): void => setSharingFile(null)} />}
      <div hidden={page !== 'files'}>
      <div className="mb-7 flex items-center justify-between gap-4"><h1 className="text-3xl font-semibold tracking-tight">Shared files</h1><Button variant="outline" aria-label="Refresh" onClick={retry} disabled={refreshing}><RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />Refresh</Button></div>
      {storage.error && <Alert variant="destructive" className="mb-5"><AlertTitle>Storage information unavailable</AlertTitle><AlertDescription>{errorMessage(storage.error)}<Button variant="outline" size="sm" onClick={retry}>Retry</Button></AlertDescription></Alert>}
      {storage.data && <><StorageDashboard usage={storage.data} reviewing={filters.retention === 'expired'} onReview={(): void => setFilters((current) => ({ ...current, retention: current.retention === 'expired' ? '' : 'expired', page: 1 }))} /><UploadPanel maxBytes={storage.data.maxUploadBytes} extensions={storage.data.extensions} suspended={loggingOut} onUploaded={refresh} /></>}
      <Card className="gap-0 overflow-hidden py-0 shadow-none" aria-label="File management">
        <div className="flex flex-wrap gap-3 border-b p-4 sm:p-5">
          <div className="relative w-full md:min-w-52 md:flex-1"><Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" aria-hidden="true" /><Input className="pl-9" placeholder="Search files" aria-label="Search files" value={search} onChange={(event): void => setSearch(event.target.value)} /></div>
          <select aria-label="Filter by file type" className="h-10 min-w-0 flex-1 rounded-md border bg-card px-3 text-sm md:max-w-44" value={filters.extension} onChange={(event): void => setFilters((current) => ({ ...current, extension: event.target.value, page: 1 }))}>
            <option value="">All file types</option>{(storage.data?.extensions ?? []).map((extension) => <option value={extension} key={extension}>{extension.toUpperCase()}</option>)}
          </select>
          <select aria-label="Sort files" className="h-10 min-w-0 flex-1 rounded-md border bg-card px-3 text-sm md:max-w-44" value={`${filters.sortBy}:${filters.sortOrder}`} onChange={(event): void => setFilters((current) => ({ ...current, ...parseSort(event.target.value), page: 1 }))}>{sortOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-accent/30 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-3"><span className="text-xs font-medium" role="status">{selectedIds.length} selected</span><Button variant="ghost" size="sm" disabled={selectedIds.length === 0} onClick={(): void => { setSelectedIds([]); setSelectionError(null); }}>Clear selection</Button></div>
          <div className="flex flex-wrap items-center gap-3"><span className="text-xs text-muted-foreground">Select 2–25 files for a ZIP.</span><Button size="sm" aria-label="Download ZIP" disabled={selectedIds.length < 2 || selectedIds.length > 25 || preparingBundle} onClick={(): void => { downloadBundle().catch(() => {}); }}>{preparingBundle ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}Download ZIP</Button></div>
        </div>
        {selectionError && <Alert variant="destructive" className="m-4 w-auto"><AlertTitle>ZIP selection</AlertTitle><AlertDescription>{selectionError}</AlertDescription></Alert>}
        {files.error && <Alert variant="destructive" className="m-4 w-auto"><AlertTitle>Unable to load files</AlertTitle><AlertDescription>{errorMessage(files.error)}<Button variant="outline" size="sm" onClick={retry}>Retry</Button></AlertDescription></Alert>}
        <FileTable selection={{ ids: selectedIds, pageFiles: files.data?.files ?? [], onSelect: (id, checked): void => selectFiles([id], checked), onSelectPage: (checked): void => selectFiles((files.data?.files ?? []).map((file) => file.id), checked) }} data={files.data} filters={filters} loading={files.isLoading} onAction={onAction} onPageChange={(page, pageSize): void => setFilters((current) => ({ ...current, page, pageSize }))} />
      </Card>
      </div>
      <footer className="mt-5 flex flex-col justify-between gap-2 text-[11px] text-muted-foreground sm:flex-row"><span>Files are stored on the server computer.</span><span>Shared links grant access until expiry or revocation.</span></footer>
    </main>
    <AlertDialog open={deleting !== null} onOpenChange={(open): void => { if (!open && !remove.isPending) setDeleting(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Delete file?</AlertDialogTitle><AlertDialogDescription className="break-all">“{deleting?.originalName}” will be permanently removed from this server.</AlertDialogDescription></AlertDialogHeader>
        {remove.error && <Alert variant="destructive"><AlertDescription>{errorMessage(remove.error)}</AlertDescription></Alert>}
        <AlertDialogFooter><AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={remove.isPending} onClick={(): void => { confirmDelete().catch(() => {}); }}>{remove.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}Delete file</Button></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
