import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactElement } from 'react';
import { toast } from 'sonner';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Input } from './ui/input';
import { createLink, listLinks, revokeLink, sharedLinkUrl, type SharedLink } from '../services/links';
import { getLanUrls } from '../services/api';
import type { StoredFile } from '../types/files';
import { copyText } from '../utils/clipboard';
import { errorMessage, formatDate } from '../utils/format';

interface Props { readonly file: StoredFile | null; readonly onClearFile: () => void }
export function LinkManager({ file, onClearFile }: Props): ReactElement {
  const client = useQueryClient();
  const links = useQuery({ queryKey: ['links'], queryFn: listLinks, refetchInterval: 30_000 });
  const addresses = useQuery({ queryKey: ['lan-urls'], queryFn: getLanUrls });
  const [label, setLabel] = useState('');
  const [hours, setHours] = useState('24');
  const [selectedOrigin, setSelectedOrigin] = useState('');
  const currentOrigin = window.location.origin;
  const origins = [...new Set([currentOrigin, ...(addresses.data ?? []).map((url) => new URL(url).origin)])];
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const origin = origins.find((value) => value === selectedOrigin) ?? (local ? origins[1] : currentOrigin) ?? currentOrigin;
  useEffect(() => { setLabel(file?.originalName.slice(0, 120) ?? ''); }, [file]);
  const create = useMutation({ mutationFn: createLink, onSuccess: async (): Promise<void> => { await client.invalidateQueries({ queryKey: ['links'] }); toast.success('Link created.'); onClearFile(); setLabel(''); } });
  const revoke = useMutation({ mutationFn: revokeLink, onSuccess: async (): Promise<void> => { await client.invalidateQueries({ queryKey: ['links'] }); toast.success('Link revoked.'); } });
  async function copy(link: SharedLink): Promise<void> {
    try { await copyText(sharedLinkUrl(link, origin)); toast.success('Link copied.'); }
    catch (error) { toast.error('Unable to copy', { description: errorMessage(error) }); }
  }
  let createLabel = file ? 'Create download link' : 'Create inbox';
  if (create.isPending) createLabel = 'Creating…';
  return <section aria-label="Link management" className="space-y-5">
    <Card className="gap-4 p-5"><h2 className="text-xl font-semibold">{file ? 'Share a file' : 'Create a file inbox'}</h2>
      <p className="text-sm text-muted-foreground">{file ? `Anyone with the link can download ${file.originalName} until it expires or is revoked.` : 'Anyone with the link can send files to this server. Recipients only see the upload form.'}</p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event): void => { event.preventDefault(); create.mutate({ kind: file ? 'download' : 'inbox', label: label.trim() || 'File inbox', ...(file ? { fileId: file.id } : {}), expiresInHours: Number(hours) }); }}>
        <label className="flex min-w-48 flex-1 flex-col gap-2 text-sm">Link name<Input value={label} maxLength={120} placeholder="e.g. Project documents" onChange={(event): void => setLabel(event.target.value)} /></label>
        <label className="flex flex-col gap-2 text-sm">Expires in<select aria-label="Link expiry" className="h-10 rounded-md border bg-card px-3" value={hours} onChange={(event): void => setHours(event.target.value)}><option value="1">1 hour</option><option value="24">24 hours</option><option value="168">7 days</option><option value="720">30 days</option></select></label>
        <Button disabled={create.isPending} type="submit">{createLabel}</Button>
        {file && <Button type="button" variant="outline" onClick={onClearFile}>Create inbox instead</Button>}
      </form>
      {create.error && <p role="alert" className="text-sm text-destructive">{errorMessage(create.error)}</p>}
    </Card>
    <Card className="gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">Shared links</h2><Button variant="outline" disabled={links.isFetching} onClick={(): void => { links.refetch().catch(() => {}); }}>Refresh links</Button></div>
      <label className="flex flex-col gap-2 text-sm">Address used when copying links<select className="h-10 min-w-0 rounded-md border bg-card px-3" value={origin} onChange={(event): void => setSelectedOrigin(event.target.value)}>{origins.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      <p className="text-xs text-muted-foreground">Choose an address the recipient can reach. The server must stay online.</p>
      {links.isPending && <p role="status">Loading links…</p>}
      {links.error && <p role="alert" className="text-sm text-destructive">{errorMessage(links.error)}</p>}
      {revoke.error && <p role="alert" className="text-sm text-destructive">{errorMessage(revoke.error)}</p>}
      {links.data?.links.length === 0 && <p className="text-sm text-muted-foreground">No shared links yet.</p>}
      <ul className="divide-y">{links.data?.links.map((link) => {
        const active = link.status === 'active' && Date.parse(link.expiresAt) > Date.now();
        let status = link.status;
        if (link.status === 'active' && !active) status = 'expired';
        return <li className="flex flex-wrap items-center justify-between gap-3 py-4" key={link.id}>
          <div className="min-w-0 flex-1"><p className="break-all font-medium">{link.label}</p><p className="text-xs text-muted-foreground">{link.kind === 'inbox' ? 'File inbox' : 'Download'} · {status} · Expires {formatDate(link.expiresAt)}</p></div>
          <div className="flex gap-2"><Button size="sm" variant="outline" disabled={!active} onClick={(): void => { copy(link).catch(() => {}); }}>Copy link</Button><Button size="sm" variant="destructive" disabled={link.status === 'revoked' || revoke.isPending} onClick={(): void => revoke.mutate(link.id)}>Revoke</Button></div>
        </li>;
      })}</ul>
    </Card>
  </section>;
}
