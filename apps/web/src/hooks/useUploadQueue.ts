import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { validateUpload } from '../config/files';
import { uploadFile } from '../services/api';
import { createUploadId, discardResumableUpload, resumableThreshold, resumableUpload } from '../services/resumable-upload';
import { recordTransfer } from '../services/transfer-history';
import { errorMessage } from '../utils/format';

export interface UploadQueueItem {
  readonly id: number;
  readonly uploadId: string;
  readonly name: string;
  readonly size: number;
  readonly percent: number;
  readonly status: 'queued' | 'uploading' | 'success' | 'failed' | 'invalid' | 'cancelled' | 'waiting';
  readonly error: string | null;
  readonly file: File | null;
}

interface UploadQueueOptions {
  readonly maxBytes: number;
  readonly extensions: readonly string[];
  readonly suspended: boolean;
  readonly onUploaded: () => Promise<void>;
}

interface UploadQueueState {
  readonly items: readonly UploadQueueItem[];
  readonly refreshError: string | null;
  readonly enqueue: (files: readonly File[]) => void;
  readonly retry: (id: number) => void;
  readonly cancel: (id: number) => void;
  readonly clearFinished: () => void;
}

export function useUploadQueue({ maxBytes, extensions, suspended, onUploaded }: UploadQueueOptions): UploadQueueState {
  const [items, setItems] = useState<readonly UploadQueueItem[]>([]);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const queue = useRef<readonly UploadQueueItem[]>([]);
  const active = useRef<{ id: number; controller: AbortController } | null>(null);
  const nextId = useRef(0);
  const running = useRef(false);
  const mounted = useRef(true);
  const paused = useRef(suspended);
  const cancellationNeedsRefresh = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return (): void => {
      mounted.current = false;
      for (const item of queue.current) {
        if (item.file && item.size >= resumableThreshold) discardResumableUpload(item.uploadId).catch(() => {});
      }
      queue.current = [];
      active.current?.controller.abort();
      active.current = null;
    };
  }, []);
  useEffect(() => {
    paused.current = suspended;
    if (!suspended) return;
    queue.current = queue.current.map((item) => {
      if (item.status !== 'queued' && item.status !== 'uploading' && item.status !== 'waiting') return item;
      if (item.size >= resumableThreshold) discardResumableUpload(item.uploadId).catch(() => {});
      recordTransfer(item.name, item.size, 'cancelled');
      return { ...item, status: 'cancelled', file: null, error: null };
    });
    setItems(queue.current);
    active.current?.controller.abort();
  }, [suspended]);

  function update(id: number, changes: Partial<UploadQueueItem>): void {
    queue.current = queue.current.map((item) => item.id === id ? { ...item, ...changes } : item);
    if (mounted.current) setItems(queue.current);
  }

  async function transfer(item: UploadQueueItem): Promise<boolean> {
    const file = item.file;
    if (!file) {
      update(item.id, { status: 'invalid', error: 'Choose this file again to upload it.' });
      recordTransfer(item.name, item.size, 'failed');
      return false;
    }
    const controller = new AbortController();
    active.current = { id: item.id, controller };
    update(item.id, { status: 'uploading', percent: 0, error: null });
    try {
      function progress(percent: number): void {
        if (!controller.signal.aborted) update(item.id, { percent });
      }
      if (file.size >= resumableThreshold) {
        await resumableUpload(file, item.uploadId, controller.signal, progress, (waiting): void => {
          if (!controller.signal.aborted) update(item.id, { status: waiting ? 'waiting' : 'uploading' });
        });
      } else await uploadFile(file, progress, controller.signal);
      if (controller.signal.aborted) return false;
      update(item.id, { status: 'success', percent: 100, file: null });
      recordTransfer(item.name, item.size, 'uploaded');
      return true;
    } catch (error) {
      if (!controller.signal.aborted) {
        update(item.id, { status: 'failed', error: errorMessage(error) });
        recordTransfer(item.name, item.size, 'failed');
      }
      return false;
    } finally {
      if (active.current?.id === item.id) active.current = null;
    }
  }

  async function drain(): Promise<void> {
    if (running.current || !mounted.current || paused.current) return;
    running.current = true;
    try {
      while (mounted.current && !paused.current) {
        let successes = 0;
        let item = queue.current.find((entry) => entry.status === 'queued');
        while (item && mounted.current && !paused.current) {
          if (await transfer(item)) successes += 1;
          item = queue.current.find((entry) => entry.status === 'queued');
        }
        if (!mounted.current || paused.current) return;
        if (successes > 0) toast.success(`${successes} ${successes === 1 ? 'file uploaded' : 'files uploaded'} successfully.`);
        if (successes > 0 || cancellationNeedsRefresh.current) {
          cancellationNeedsRefresh.current = false;
          setRefreshError(null);
          try {
            await onUploaded();
          } catch (error) {
            if (mounted.current) setRefreshError(errorMessage(error));
          }
        }
        if (!queue.current.some((entry) => entry.status === 'queued') && !cancellationNeedsRefresh.current) break;
      }
    } finally {
      running.current = false;
    }
  }

  function start(): void {
    drain().catch((error: unknown): void => {
      if (mounted.current) setRefreshError(errorMessage(error));
    });
  }

  function enqueue(files: readonly File[]): void {
    if (!files.length || paused.current) return;
    const additions = files.map((file): UploadQueueItem => {
      const error = validateUpload(file, maxBytes, extensions);
      if (error) recordTransfer(file.name, file.size, 'failed');
      nextId.current += 1;
      return { id: nextId.current, uploadId: createUploadId(), name: file.name, size: file.size, percent: 0, status: error ? 'invalid' : 'queued', error, file: error ? null : file };
    });
    queue.current = [...queue.current, ...additions];
    setItems(queue.current);
    start();
  }

  function retry(id: number): void {
    const item = queue.current.find((entry) => entry.id === id);
    if (paused.current || item?.status !== 'failed' || !item.file) return;
    update(id, { status: 'queued', percent: 0, error: null });
    start();
  }

  function cancel(id: number): void {
    const item = queue.current.find((entry) => entry.id === id);
    if (item?.status !== 'queued' && item?.status !== 'uploading' && item?.status !== 'waiting') return;
    update(id, { status: 'cancelled', file: null, error: null });
    recordTransfer(item.name, item.size, 'cancelled');
    if (item.size >= resumableThreshold) discardResumableUpload(item.uploadId).catch(() => {});
    if (active.current?.id === id) {
      cancellationNeedsRefresh.current = true;
      active.current.controller.abort();
    }
    start();
  }

  function clearFinished(): void {
    for (const item of queue.current) {
      if (item.status === 'failed' && item.size >= resumableThreshold) {
        discardResumableUpload(item.uploadId).catch(() => {});
      }
    }
    queue.current = queue.current.filter((item) => item.status === 'queued' || item.status === 'uploading' || item.status === 'waiting');
    setItems(queue.current);
    setRefreshError(null);
  }

  return { items, refreshError, enqueue, retry, cancel, clearFinished };
}
