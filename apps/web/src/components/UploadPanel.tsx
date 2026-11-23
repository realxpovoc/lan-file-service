import { Check, CloudUpload, File, LoaderCircle, RotateCcw, X } from 'lucide-react';
import type { ChangeEvent, DragEvent, ReactElement } from 'react';
import { useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useUploadQueue } from '../hooks/useUploadQueue';
import { formatBytes } from '../utils/format';

interface UploadPanelProps {
  readonly maxBytes: number;
  readonly extensions: readonly string[];
  readonly suspended: boolean;
  readonly onUploaded: () => Promise<void>;
}

const statusLabels = { queued: 'Queued', uploading: 'Uploading', success: 'Upload complete', failed: 'Upload failed', invalid: 'Invalid file', cancelled: 'Cancelled', waiting: 'Waiting for server' } as const;

export function UploadPanel({ maxBytes, extensions, suspended, onUploaded }: UploadPanelProps): ReactElement {
  const { items, refreshError, enqueue, retry, cancel, clearFinished } = useUploadQueue({ maxBytes, extensions, suspended, onUploaded });
  const [dragging, setDragging] = useState(false);
  function selectFiles(event: ChangeEvent<HTMLInputElement>): void {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    enqueue(selected);
  }
  function drop(event: DragEvent<HTMLLabelElement>): void {
    event.preventDefault();
    setDragging(false);
    enqueue(Array.from(event.dataTransfer.files));
  }
  const finished = items.some((item) => item.status !== 'queued' && item.status !== 'uploading');
  return <section aria-label="Upload files" className="mb-8">
    <label className={`relative flex cursor-pointer flex-col items-center rounded-xl border border-dashed px-5 py-7 text-center transition-colors focus-within:ring-2 focus-within:ring-ring ${dragging ? 'border-primary bg-accent' : 'border-primary/30 bg-accent/50'} hover:bg-accent`} onDragOver={(event): void => { event.preventDefault(); setDragging(true); }} onDragLeave={(): void => setDragging(false)} onDrop={drop}>
      <input className="sr-only" type="file" name="file" aria-label="Choose file to upload" multiple disabled={suspended} accept={extensions.map((value) => `.${value}`).join(',')} onChange={selectFiles} />
      <CloudUpload className="mb-3 size-8 text-primary/80" aria-hidden="true" />
      <span className="mb-2 text-sm font-medium">Drop files here, or <span className="text-primary underline underline-offset-4">browse files</span></span>
      <span className="text-xs leading-5 text-muted-foreground">{extensions.map((value) => value.toUpperCase()).join(', ')} · Up to {formatBytes(maxBytes)} per file</span>
    </label>
    {items.length > 0 && <div className="mt-4 rounded-xl border bg-card">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3"><h2 className="text-sm font-medium">Upload queue</h2><Button variant="ghost" size="sm" disabled={!finished} onClick={clearFinished}>Clear finished</Button></div>
      <ul aria-label="Upload queue" className="divide-y">
        {items.map((item) => <li key={item.id} aria-label={`Upload ${item.name}`} className="p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1"><div className="flex items-start gap-2 text-sm"><File className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="break-all font-medium">{item.name}</span></div><p className="mt-1 pl-6 text-xs text-muted-foreground">{formatBytes(item.size)}</p></div>
            {item.status === 'failed' && <Button variant="outline" size="sm" aria-label={`Retry upload ${item.name}`} onClick={(): void => retry(item.id)}><RotateCcw className="size-3" aria-hidden="true" />Retry</Button>}
            {(item.status === 'queued' || item.status === 'uploading' || item.status === 'waiting') && <Button variant="outline" size="sm" aria-label={`Cancel upload ${item.name}`} onClick={(): void => cancel(item.id)}><X className="size-3" aria-hidden="true" />Cancel</Button>}
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 text-xs" role="status" aria-live="polite"><span className="flex items-center gap-1.5 text-muted-foreground">{(item.status === 'uploading' || item.status === 'waiting') && <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />}{item.status === 'success' && <Check className="size-3 text-primary" aria-hidden="true" />}{statusLabels[item.status]}</span>{item.status !== 'invalid' && <span className="tabular-nums text-muted-foreground">{item.percent}%</span>}</div>
          {item.status !== 'invalid' && item.status !== 'cancelled' && <Progress value={item.percent} aria-label={`Upload progress ${item.name}`} className="mt-2 h-1.5" />}
          {item.error && <Alert variant="destructive" className="mt-3"><AlertTitle>{item.status === 'failed' ? 'Upload failed' : 'Unable to upload'}</AlertTitle><AlertDescription>{item.error}{item.status === 'failed' && <p className="mt-1 text-xs">Check the file list before retrying an interrupted upload.</p>}</AlertDescription></Alert>}
        </li>)}
      </ul>
    </div>}
    {refreshError && <Alert className="mt-3"><AlertTitle>File list could not refresh</AlertTitle><AlertDescription>{refreshError} Use Refresh to update the file list.</AlertDescription></Alert>}
  </section>;
}
