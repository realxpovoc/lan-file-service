import { Copy, Download, File, Link, Trash2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { SelectionCheckbox } from '../components/SelectionCheckbox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { previewKind } from '../services/preview';
import { recordTransfer } from '../services/transfer-history';
import type { StoredFile } from '../types/files';
import { formatBytes, formatDate } from '../utils/format';

interface FileAction {
  readonly key: 'download' | 'copyUrl' | 'copyId' | 'share' | 'delete';
  readonly label: string;
  readonly icon: LucideIcon;
  readonly danger?: boolean;
}

const fileActions: readonly FileAction[] = [
  { key: 'download', label: 'Download', icon: Download },
  { key: 'share', label: 'Share file', icon: Link },
  { key: 'copyUrl', label: 'Copy download URL', icon: Link },
  { key: 'copyId', label: 'Copy File ID', icon: Copy },
  { key: 'delete', label: 'Delete', icon: Trash2, danger: true }
];

export type FileActionHandler = (action: FileAction['key'], file: StoredFile) => void;

interface FileColumn {
  readonly key: string;
  readonly title: ReactNode;
  readonly className: string;
  readonly render: (file: StoredFile) => ReactNode;
}

type PreviewHandler = (file: StoredFile, trigger: HTMLButtonElement) => void;

function renderFileName(file: StoredFile, onPreview: PreviewHandler): ReactElement {
  return <div className="flex min-w-0 items-center gap-3">
    <span className="hidden h-9 w-8 shrink-0 items-center justify-center rounded-md bg-accent text-primary/60 md:flex"><File className="size-4" aria-hidden="true" /></span>
    <div className="min-w-0">
      {previewKind(file.mimeType) ? (
        <button type="button" aria-label={`Preview ${file.originalName}`} title={file.originalName}
          className="block max-w-full rounded-sm text-left break-all font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring md:max-w-64 md:truncate"
          onClick={(event): void => onPreview(file, event.currentTarget)}>{file.originalName}</button>
      ) : (
        <span className="block break-all font-medium text-foreground md:max-w-64 md:truncate" title={file.originalName}>{file.originalName}</span>
      )}
      <div className="mt-2 flex flex-col gap-1 text-[10px] text-muted-foreground md:hidden"><span>{file.extension.toUpperCase()} · {formatBytes(file.size)}</span><span>{formatDate(file.uploadedAt)}</span></div>
    </div>
  </div>;
}

function renderActions(file: StoredFile, onAction: FileActionHandler): ReactElement {
  return <div className="ml-auto flex w-[68px] flex-wrap justify-end gap-0.5 md:w-auto md:flex-nowrap">{fileActions.map((action) => {
    const icon = <action.icon className="size-4" aria-hidden="true" />;
    const label = `${action.label} ${file.originalName}`;
    const className = 'size-8 text-muted-foreground';
    if (action.key === 'download') return <Button asChild variant="ghost" size="icon" className={className} key={action.key}><a aria-label={label} title={action.label} href={file.downloadUrl} download={file.originalName} onClick={(): void => recordTransfer(file.originalName, file.size, 'download-requested')}>{icon}</a></Button>;
    return <Button variant="ghost" size="icon" className={`${className} ${action.danger ? 'hover:bg-destructive/10 hover:text-destructive' : ''}`} aria-label={label} title={action.label} onClick={(): void => onAction(action.key, file)} key={action.key}>{icon}</Button>;
  })}</div>;
}

export interface FileSelection {
  readonly ids: readonly string[];
  readonly pageFiles: readonly StoredFile[];
  readonly onSelect: (id: string, checked: boolean) => void;
  readonly onSelectPage: (checked: boolean) => void;
}

export function fileColumns(onAction: FileActionHandler, selection: FileSelection, onPreview: PreviewHandler): readonly FileColumn[] {
  const selectedOnPage = selection.pageFiles.filter((file) => selection.ids.includes(file.id)).length;
  const allSelected = selection.pageFiles.length > 0 && selectedOnPage === selection.pageFiles.length;
  return [
    {
      key: 'selection',
      title: <SelectionCheckbox label="Select current page" checked={allSelected} indeterminate={selectedOnPage > 0 && !allSelected} disabled={selection.pageFiles.length === 0} onCheckedChange={selection.onSelectPage} />,
      className: 'w-9 px-2 md:w-12',
      render: (file): ReactElement => <SelectionCheckbox label={`Select ${file.originalName}`} checked={selection.ids.includes(file.id)} onCheckedChange={(checked): void => selection.onSelect(file.id, checked)} />
    },
    { key: 'name', title: 'File name', className: 'w-auto whitespace-normal md:whitespace-nowrap', render: (file): ReactElement => renderFileName(file, onPreview) },
    { key: 'type', title: 'Type', className: 'hidden w-24 md:table-cell', render: (file): ReactElement => <Badge variant="secondary" className="rounded-md text-[10px] font-medium">{file.extension.toUpperCase()}</Badge> },
    { key: 'size', title: 'Size', className: 'hidden w-28 md:table-cell', render: (file): string => formatBytes(file.size) },
    { key: 'uploaded', title: 'Uploaded', className: 'hidden w-48 md:table-cell', render: (file): string => formatDate(file.uploadedAt) },
    { key: 'actions', title: 'Actions', className: 'w-[92px] text-right md:w-40', render: (file): ReactElement => renderActions(file, onAction) }
  ];
}
