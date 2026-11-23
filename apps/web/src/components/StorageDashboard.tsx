import { Database, File, History, Upload } from 'lucide-react';
import type { ReactElement } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import type { StorageUsage } from '../types/files';
import { formatBytes } from '../utils/format';

interface StorageDashboardProps {
  readonly usage: StorageUsage;
  readonly reviewing: boolean;
  readonly onReview: () => void;
}

export function StorageDashboard({ usage, reviewing, onReview }: StorageDashboardProps): ReactElement {
  const quota = usage.quotaBytes;
  const percent = quota === null ? null : Math.min(100, Math.floor(usage.usedBytes / quota * 100));
  const notice = percent === 100 ? 'Storage quota reached. Delete files to free space.' : 'Storage is near its quota.';
  const cards = [
    { label: 'Shared files', value: usage.totalFiles.toLocaleString(), icon: File },
    { label: 'Storage used', value: formatBytes(usage.usedBytes), icon: Database, detail: quota === null ? 'Storage quota disabled' : `of ${formatBytes(quota)} quota` },
    { label: 'Upload limit', value: formatBytes(usage.maxUploadBytes), icon: Upload, detail: 'Per file' }
  ];
  return <div className="mb-6 space-y-3"><div className="flex flex-col gap-4 sm:flex-row">{cards.map((card) => <Card className="flex-1 py-5 shadow-none" key={card.label}>
    <CardContent className="relative px-6">
      <card.icon className="absolute right-6 top-0 size-5 text-primary/60" aria-hidden="true" />
      <p className="mb-2 text-xs text-muted-foreground">{card.label}</p>
      <p className="text-3xl font-semibold tracking-tight">{card.value}</p>
      {card.detail && <p className="mt-1 text-xs text-muted-foreground">{card.detail}</p>}
      {card.label === 'Storage used' && percent !== null && <>
        <Progress value={percent} aria-label="Storage quota usage" className="mt-3 h-1.5" />
        {percent >= 80 && <p role="status" className="mt-2 text-xs text-destructive">{notice}</p>}
      </>}
      {card.label === 'Storage used' && usage.capacityBytes !== null && <p className="mt-2 text-xs text-muted-foreground">{formatBytes(usage.capacityBytes)} disk capacity</p>}
    </CardContent>
  </Card>)}</div>
    {usage.retentionDays !== null && <section aria-label="File retention" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
      <p className="text-sm text-muted-foreground"><strong className="text-foreground">{usage.retentionEligibleCount} {usage.retentionEligibleCount === 1 ? 'file' : 'files'} to review</strong> · Age {usage.retentionDays} days or more</p>
      <Button type="button" variant={reviewing ? 'secondary' : 'outline'} size="sm" aria-pressed={reviewing} onClick={onReview}><History aria-hidden="true" />{reviewing ? 'Show all files' : 'Review old files'}</Button>
    </section>}
  </div>;
}
