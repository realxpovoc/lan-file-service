export type TransferOutcome = 'uploaded' | 'failed' | 'cancelled' | 'download-requested';

export interface TransferRecord {
  readonly name: string;
  readonly size: number | null;
  readonly outcome: TransferOutcome;
  readonly at: string;
}

export const historyKey = 'lan-file-service.transfer-history.v1';
export const historyChanged = 'transfer-history-changed';
const limit = 100;
const outcomes = ['uploaded', 'failed', 'cancelled', 'download-requested'];
let fallback: readonly TransferRecord[] = [];
let storageFailed = false;

function isRecord(value: unknown): value is TransferRecord {
  if (typeof value !== 'object' || value === null) return false;
  if (!('name' in value) || typeof value.name !== 'string' || value.name.length > 255) return false;
  if (!('size' in value) || (value.size !== null && (typeof value.size !== 'number' || !Number.isSafeInteger(value.size) || value.size < 0))) return false;
  return 'outcome' in value && typeof value.outcome === 'string' && outcomes.includes(value.outcome) &&
    'at' in value && typeof value.at === 'string' && Number.isFinite(Date.parse(value.at));
}

export function readHistory(): { records: readonly TransferRecord[]; persistent: boolean } {
  if (!storageFailed) {
    try {
      const raw = window.localStorage.getItem(historyKey);
      let data: unknown;
      try { data = raw ? JSON.parse(raw) : []; } catch { data = []; }
      return { records: Array.isArray(data) ? data.slice(0, limit).filter(isRecord) : [], persistent: true };
    } catch {
      storageFailed = true;
    }
  }
  return { records: fallback, persistent: false };
}

function saveHistory(records: readonly TransferRecord[]): void {
  fallback = records;
  if (!storageFailed) {
    try {
      if (records.length) window.localStorage.setItem(historyKey, JSON.stringify(records));
      else window.localStorage.removeItem(historyKey);
    } catch {
      storageFailed = true;
    }
  }
  window.dispatchEvent(new Event(historyChanged));
}

export function recordTransfer(name: string, size: number | null, outcome: TransferOutcome): void {
  const { records } = readHistory();
  saveHistory([{ name: name.slice(0, 255), size, outcome, at: new Date().toISOString() }, ...records].slice(0, limit));
}

export function clearHistory(): void {
  saveHistory([]);
}
