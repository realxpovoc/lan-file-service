import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { listTransferEvents, type TransferEvent } from '../services/api';
import { errorMessage, formatDate } from '../utils/format';

const readKey = 'lan-file-service:transfer-events-read';
const labels: Record<TransferEvent['kind'], string> = {
  upload: 'Upload complete',
  inbox: 'File received',
  download: 'Download sent by server',
};

function readMarker(): string | null {
  try { return window.localStorage.getItem(readKey); } catch { return null; }
}

export function NotificationsDialog(): ReactElement {
  const client = useQueryClient();
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ['transfer-events'],
    queryFn: listTransferEvents,
    refetchInterval: 5_000,
  });
  const [open, setOpen] = useState(false);
  const [readThrough, setReadThrough] = useState(readMarker);
  const previous = useRef<string | null>(null);
  const events = data?.events ?? [];
  const latest = events[0]?.id;
  const readIndex = events.findIndex((event) => event.id === readThrough);
  const unread = readIndex < 0 ? events.length : readIndex;

  useEffect(() => {
    if (!data) return;
    const before = previous.current;
    previous.current = latest ?? '';
    if (!latest || before === latest) return;
    if (before === null) {
      if (data.events.some((event) => event.kind === 'inbox')) {
        client.invalidateQueries({ queryKey: ['files'] }).catch(() => {});
        client.invalidateQueries({ queryKey: ['storage'] }).catch(() => {});
      }
      return;
    }
    const seenIndex = data.events.findIndex((event) => event.id === before);
    const fresh = data.events.slice(0, seenIndex < 0 ? undefined : seenIndex);
    const inbox = fresh.filter((event) => event.kind === 'inbox');
    if (inbox.length === 1) toast.success('File received', { description: inbox[0]?.name });
    if (inbox.length > 1) toast.success(`${inbox.length} files received`);
    const downloads = fresh.filter((event) => event.kind === 'download');
    if (downloads.length === 1) toast.success('Download sent by server', { description: downloads[0]?.name });
    if (downloads.length > 1) toast.success(`${downloads.length} downloads sent by server`);
    if (fresh.some((event) => event.kind !== 'download')) {
      client.invalidateQueries({ queryKey: ['files'] }).catch(() => {});
      client.invalidateQueries({ queryKey: ['storage'] }).catch(() => {});
    }
  }, [client, data, latest]);

  useEffect(() => {
    if (!open || !latest) return;
    setReadThrough(latest);
    try { window.localStorage.setItem(readKey, latest); } catch { /* Keep read state for this page. */ }
  }, [open, latest]);

  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild>
      <Button variant="outline" size="icon" className="relative max-sm:size-8" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} title="Notifications">
        <Bell className="size-4" aria-hidden="true" />
        {unread > 0 && <span aria-hidden="true" className="absolute -top-1 -right-1 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] text-primary-foreground">{unread}</span>}
      </Button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
      <Dialog.Content className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-xl border bg-card p-4 shadow-xl sm:p-6">
        <Dialog.Title className="pr-8 text-xl font-semibold">Notifications</Dialog.Title>
        <Dialog.Description className="text-sm text-muted-foreground">Completed transfers reported by this server.</Dialog.Description>
        <Dialog.Close asChild><Button variant="ghost" size="icon-sm" className="absolute top-4 right-4" aria-label="Close notifications"><X aria-hidden="true" /></Button></Dialog.Close>
        {isPending && <p role="status" className="text-sm text-muted-foreground">Loading notifications…</p>}
        {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm"><span>{errorMessage(error)}</span><Button size="sm" variant="outline" onClick={(): void => { refetch().catch(() => {}); }}>Retry</Button></div>}
        {!isPending && !error && events.length === 0 && <p className="text-sm text-muted-foreground">No completed transfers yet.</p>}
        {events.length > 0 && <ol className="divide-y rounded-lg border" aria-label="Completed transfers">
          {events.map((event) => <li key={event.id} className="space-y-1 px-3 py-3">
            <p className="text-sm font-medium">{labels[event.kind]}</p>
            <p className="text-sm break-all">{event.name}</p>
            <time className="text-xs text-muted-foreground" dateTime={event.at}>{formatDate(event.at)}</time>
          </li>)}
        </ol>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
