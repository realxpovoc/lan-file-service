import { ArrowLeftRight } from 'lucide-react';
import type { ReactElement } from 'react';

export function Brand(): ReactElement {
  return <div className="flex items-center gap-2 whitespace-nowrap text-sm font-semibold tracking-tight sm:gap-2.5 sm:text-lg">
    <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-lg shadow-primary/25 sm:size-9"><ArrowLeftRight className="size-5" aria-hidden="true" /></span>
    <span>LAN<span className="font-normal"> File Service</span></span>
  </div>;
}
