import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { toast } from 'sonner';
import { Brand } from './Brand';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Input } from './ui/input';
import { Progress } from './ui/progress';
import { getInbox, sendToInbox } from '../services/links';
import { errorMessage, formatBytes, formatDate } from '../utils/format';

export function PublicInbox(): ReactElement {
  const token = window.location.hash.slice(1);
  const inbox = useQuery({ queryKey: ['public-inbox', token], queryFn: () => getInbox(token), retry: false });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [messages, setMessages] = useState<string[]>([]);
  const controller = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => (): void => controller.current?.abort(), []);
  async function upload(): Promise<void> {
    if (busy || !inbox.data || files.length === 0) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setMessages([]);
    const results: string[] = [];
    try {
      for (const file of files) {
        if (abort.signal.aborted) break;
        setProgress(0);
        try {
          if (file.size > inbox.data.maxUploadBytes) throw new Error(`Maximum file size is ${formatBytes(inbox.data.maxUploadBytes)}.`);
          await sendToInbox(token, file, setProgress, abort.signal);
          results.push(`${file.name} — received successfully`);
          toast.success(`${file.name} received successfully`);
        } catch (error) { results.push(`${file.name} — ${errorMessage(error)}`); }
        setMessages([...results]);
      }
    } finally {
      controller.current = null;
      setBusy(false);
      setProgress(0);
      setFiles([]);
      if (input.current) input.current.value = '';
    }
  }
  return <div className="min-h-dvh"><header className="border-b bg-card p-5"><div className="mx-auto max-w-2xl"><Brand /></div></header>
    <main className="mx-auto max-w-2xl px-4 py-10"><Card className="gap-5 p-6">
      <h1 className="text-2xl font-semibold">{inbox.data?.label || 'File inbox'}</h1>
      {inbox.isPending && <p role="status">Opening inbox…</p>}
      {inbox.error && <div role="alert"><p className="text-destructive">{errorMessage(inbox.error)}</p><Button variant="outline" onClick={(): void => { inbox.refetch().catch(() => {}); }}>Retry</Button></div>}
      {inbox.data && <><p className="text-sm text-muted-foreground">Send files to this inbox. Up to {formatBytes(inbox.data.maxUploadBytes)} per file. Expires {formatDate(inbox.data.expiresAt)}.</p>
        <label className="space-y-2 text-sm">Choose files<Input ref={input} type="file" multiple disabled={busy} accept={inbox.data.extensions.map((extension) => `.${extension}`).join(',')} onChange={(event): void => setFiles(Array.from(event.target.files ?? []))} /></label>
        <p className="text-xs text-muted-foreground">Allowed types · {inbox.data.extensions.join(', ')}</p>
        {busy && <Progress value={progress} aria-label="Upload progress" />}
        <div className="flex gap-3"><Button disabled={busy || files.length === 0} onClick={(): void => { upload().catch(() => {}); }}>{busy ? 'Sending…' : `Send ${files.length || ''} files`}</Button>{busy && <Button variant="outline" onClick={(): void => controller.current?.abort()}>Cancel</Button>}</div>
      </>}
      <div aria-live="polite" className="space-y-2 text-sm">{messages.map((message, index) => <p className="break-all" key={index}>{message}</p>)}</div>
    </Card></main></div>;
}
