import { LoaderCircle } from 'lucide-react';
import type { ReactElement } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Login } from '../components/Login';
import { useSession } from '../hooks/useSession';
import { errorMessage } from '../utils/format';
import { PublicInbox } from '../components/PublicInbox';
import { Dashboard } from './Dashboard';

export function Application(): ReactElement {
  if (window.location.pathname === '/receive') return <PublicInbox />;
  return <AuthenticatedApplication />;
}

function AuthenticatedApplication(): ReactElement {
  const { session, signIn, signOut } = useSession();
  if (session.isPending) return <div className="flex min-h-dvh items-center justify-center gap-3 text-sm text-muted-foreground" role="status"><LoaderCircle className="size-5 animate-spin" aria-hidden="true" />Connecting to your file server…</div>;
  if (session.error) return <div className="flex min-h-dvh items-center justify-center p-6"><Alert variant="destructive" className="max-w-md"><AlertTitle>Unable to connect</AlertTitle><AlertDescription>{errorMessage(session.error)}<Button variant="outline" onClick={(): void => { session.refetch().catch(() => {}); }}>Retry</Button></AlertDescription></Alert></div>;
  if (!session.data.authenticated) return <Login loading={signIn.isPending} error={signIn.error ? errorMessage(signIn.error) : null} onLogin={(apiKey): void => signIn.mutate(apiKey)} />;
  return <Dashboard loggingOut={signOut.isPending} onLogout={(): void => signOut.mutate(undefined, { onError: (error): void => { toast.error('Unable to sign out', { description: errorMessage(error) }); } })} />;
}
