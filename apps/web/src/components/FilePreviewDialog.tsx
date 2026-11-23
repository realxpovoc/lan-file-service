import { useQuery } from '@tanstack/react-query';
import { Download, ExternalLink, LoaderCircle, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useState, type ReactElement } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { loadPreview } from '../services/preview';
import { recordTransfer } from '../services/transfer-history';
import type { StoredFile } from '../types/files';
import { errorMessage, formatBytes } from '../utils/format';

interface FilePreviewDialogProps {
  readonly file: StoredFile;
  readonly onClose: () => void;
  readonly restoreFocus: () => void;
}

export function FilePreviewDialog({ file, onClose, restoreFocus }: FilePreviewDialogProps): ReactElement {
  const [imageFailed, setImageFailed] = useState(false);
  const query = useQuery({
    queryKey: ['preview', file.id],
    queryFn: ({ signal }) => loadPreview(file, signal),
    staleTime: 0,
    gcTime: 0,
  });
  const preview = query.data;

  return (
    <Dialog.Root open onOpenChange={(open): void => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-4xl -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl border bg-card p-4 shadow-xl sm:p-6"
          onCloseAutoFocus={(event): void => { event.preventDefault(); restoreFocus(); }}
        >
          <div className="space-y-1 pr-8">
            <Dialog.Title className="text-lg font-semibold break-all">{file.originalName}</Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">
              {file.extension.toUpperCase()} · {formatBytes(file.size)}
            </Dialog.Description>
          </div>
          <Dialog.Close asChild>
            <Button variant="ghost" size="icon-sm" className="absolute top-4 right-4" aria-label="Close preview">
              <X aria-hidden="true" />
            </Button>
          </Dialog.Close>
          {query.isPending && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Loading preview…</p>}
          {(query.isError || imageFailed) && <Alert variant="destructive">
            <AlertDescription>{query.error ? errorMessage(query.error) : 'This image could not be displayed.'}</AlertDescription>
          </Alert>}
          {preview?.kind === 'text' && <div className="space-y-2">
            {preview.truncated && <p className="text-sm text-muted-foreground">Showing the first 64 KiB. Download the file to view the rest.</p>}
            <pre tabIndex={0} aria-label="Text preview" className="max-h-[65dvh] overflow-auto rounded-lg border bg-background p-4 font-mono text-sm break-words whitespace-pre-wrap">{preview.text || 'This file is empty.'}</pre>
          </div>}
          {preview?.kind === 'image' && !imageFailed && <div className="flex justify-center rounded-lg border bg-background p-2">
            <img src={preview.url} alt={file.originalName} onError={(): void => setImageFailed(true)} className="max-h-[65dvh] max-w-full object-contain" />
          </div>}
          {preview?.kind === 'pdf' && <iframe src={preview.url} title="PDF preview" className="h-[60dvh] min-h-56 w-full shrink-0 rounded-lg border bg-background" />}
          <div className="flex flex-wrap justify-end gap-2">
            {preview?.kind === 'pdf' && <Button variant="outline" asChild><a href={preview.url} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" />Open PDF</a></Button>}
            <Button asChild><a href={file.downloadUrl} download={file.originalName} onClick={(): void => recordTransfer(file.originalName, file.size, 'download-requested')}><Download aria-hidden="true" />Download file</a></Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
