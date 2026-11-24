import { useQuery } from '@tanstack/react-query';
import { LoaderCircle, QrCode, X } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { Dialog } from 'radix-ui';
import { useState, type ReactElement } from 'react';
import { Button } from '@/components/ui/button';
import { getLanUrls } from '../services/api';
import { errorMessage } from '../utils/format';

export function PhoneAccessDialog(): ReactElement {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState('');
  const addresses = useQuery({ queryKey: ['lan-urls'], queryFn: getLanUrls, enabled: open, staleTime: 0 });
  const urls = addresses.data ?? [];
  const currentUrl = `${window.location.origin}/`;
  const defaultUrl = urls.find((url) => url === currentUrl) ?? urls[0];
  const address = urls.find((url) => url === selection) ?? defaultUrl;

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button variant="outline" className="max-sm:size-8 max-sm:px-0" aria-label="Open on phone">
          <QrCode className="size-4" aria-hidden="true" />
          <span className="hidden sm:inline">Open on phone</span>
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-5 overflow-y-auto rounded-xl border bg-card p-6 shadow-xl">
          <div className="space-y-2 pr-7">
            <Dialog.Title className="text-xl font-semibold tracking-tight">Open on phone</Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">
              Scan with a phone that can reach this address, then enter the access key.
            </Dialog.Description>
          </div>
          <Dialog.Close asChild>
            <Button variant="ghost" size="icon-sm" className="absolute top-4 right-4" aria-label="Close">
              <X aria-hidden="true" />
            </Button>
          </Dialog.Close>
          {addresses.isPending && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Finding server addresses…</p>}
          {addresses.isError && <div className="space-y-3">
            <p role="alert" className="text-sm text-destructive">{errorMessage(addresses.error)}</p>
            <Button variant="outline" size="sm" onClick={(): void => { addresses.refetch().catch(() => {}); }}>Retry</Button>
          </div>}
          {!addresses.isPending && !addresses.isError && !address && <p className="text-sm text-muted-foreground">No LAN address found. Connect the server to Wi-Fi or Ethernet and reopen this dialog.</p>}
          {address && !addresses.isError && <>
            {urls.length > 1 && <label className="flex flex-col gap-2 text-sm font-medium">
              LAN address
              <select className="h-10 min-w-0 rounded-md border border-input bg-card px-3 text-sm" value={address} onChange={(event): void => setSelection(event.target.value)}>
                {urls.map((url) => <option key={url} value={url}>{url}</option>)}
              </select>
            </label>}
            <div className="flex flex-col items-center gap-3">
              <QRCodeCanvas value={address} size={224} marginSize={4} level="M" aria-label="QR code for the LAN web address" className="max-w-full rounded-lg" style={{ width: 'min(100%, 224px)', height: 'auto' }} />
              <a className="break-all text-center text-sm text-primary underline underline-offset-4" href={address} target="_blank" rel="noreferrer">{address}</a>
            </div>
          </>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
