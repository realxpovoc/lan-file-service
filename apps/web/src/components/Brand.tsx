import { ArrowLeftRight } from 'lucide-react';
import type { ReactElement } from 'react';

export function Brand(): ReactElement {
  return <div className="flex items-center gap-2.5 whitespace-nowrap text-lg font-semibold tracking-tight">
    <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-lg shadow-primary/25"><ArrowLeftRight className="size-5" aria-hidden="true" /></span>
    <span>LAN<span className="font-normal"> File Service</span></span>
  </div>;
}
