import { ArrowDownToLine, ArrowUpFromLine, History, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '@/components/ui/button';
import { clearHistory, historyChanged, historyKey, readHistory, type TransferOutcome } from '../services/transfer-history';
import { formatBytes, formatDate } from '../utils/format';

const labels: Record<TransferOutcome, string> = {
  uploaded: 'Uploaded',
  failed: 'Failed',
  cancelled: 'Cancelled',
  'download-requested': 'Download requested',
};

export function TransferHistoryDialog(): ReactElement {
  const [open, setOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [history, setHistory] = useState(readHistory);
  useEffect(() => {
    function update(): void { setHistory(readHistory()); }
    function onStorage(event: StorageEvent): void {
      if (event.key === historyKey || event.key === null) update();
    }
    window.addEventListener(historyChanged, update);
    window.addEventListener('storage', onStorage);
    return (): void => {
      window.removeEventListener(historyChanged, update);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  function changeOpen(next: boolean): void {
    if (next) setHistory(readHistory());
    setConfirmClear(false);
    setOpen(next);
  }

  return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger asChild>
      <Button variant="outline" className="max-sm:size-8 max-sm:px-0" aria-label="Transfer history" title="Transfer history">
        <History className="size-4" aria-hidden="true" /><span className="hidden lg:inline">History</span>
      </Button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
      <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl border bg-card p-4 shadow-xl sm:p-6">
        <div className="space-y-1 pr-8">
          <Dialog.Title className="text-xl font-semibold">Transfer history</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">Recent transfers from this browser.</Dialog.Description>
        </div>
        <Dialog.Close asChild><Button variant="ghost" size="icon-sm" className="absolute top-4 right-4" aria-label="Close history"><X aria-hidden="true" /></Button></Dialog.Close>
        {!history.persistent && <p role="status" className="text-sm text-muted-foreground">Browser storage is unavailable. History lasts until you reload this page.</p>}
        {!history.records.length && <p className="rounded-lg border p-5 text-sm text-muted-foreground">No transfers yet.</p>}
        {history.records.length > 0 && <ol aria-label="Recent transfers" className="divide-y rounded-lg border">
          {history.records.map((record, index) => {
            const Icon = record.outcome === 'download-requested' ? ArrowDownToLine : ArrowUpFromLine;
            return <li key={`${record.at}-${index}`} className="flex min-w-0 items-start gap-3 px-3 py-3">
              <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm break-all">{record.name}</p>
                <p className="mt-1 text-xs text-muted-foreground"><time dateTime={record.at}>{formatDate(record.at)}</time>{record.size !== null && ` · ${formatBytes(record.size)}`}</p>
              </div>
              <span className={`max-w-28 text-right text-xs ${record.outcome === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}>{labels[record.outcome]}</span>
            </li>;
          })}
        </ol>}
        {confirmClear ? <div className="flex flex-wrap items-center justify-end gap-2">
          <p className="mr-auto text-xs text-muted-foreground">Clear history on this browser?</p>
          <Button size="sm" variant="outline" onClick={(): void => setConfirmClear(false)}>Cancel</Button>
          <Button size="sm" variant="destructive" onClick={(): void => { clearHistory(); setConfirmClear(false); }}>Confirm clear</Button>
        </div> : <div className="flex justify-end">
          <Button size="sm" variant="outline" disabled={!history.records.length} onClick={(): void => setConfirmClear(true)}>Clear history</Button>
        </div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
