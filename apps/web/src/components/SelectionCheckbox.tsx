import type { ReactElement } from 'react';

interface SelectionCheckboxProps {
  readonly label: string;
  readonly checked: boolean;
  readonly indeterminate?: boolean;
  readonly disabled?: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}

export function SelectionCheckbox({ label, checked, indeterminate = false, disabled = false, onCheckedChange }: SelectionCheckboxProps): ReactElement {
  return <input type="checkbox" aria-label={label} checked={checked} disabled={disabled} ref={(element): void => { if (element) element.indeterminate = indeterminate; }} onChange={(event): void => onCheckedChange(event.target.checked)} className="size-4 cursor-pointer rounded border-input accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-50" />;
}
