import { ArrowRight, KeyRound, LoaderCircle } from 'lucide-react';
import type { FormEvent, ReactElement } from 'react';
import { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Brand } from './Brand';

interface LoginProps {
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLogin: (apiKey: string) => void;
}

export function Login({ loading, error, onLogin }: LoginProps): ReactElement {
  const [apiKey, setApiKey] = useState('');
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    onLogin(apiKey);
  }
  return <main className="login-backdrop flex min-h-dvh flex-col items-center px-5 py-14">
    <div className="mb-16"><Brand /></div>
    <Card className="w-full max-w-md gap-7 p-7 shadow-xl shadow-black/40 sm:p-9">
      <CardHeader className="gap-3 p-0">
        <div className="mb-3 flex size-12 items-center justify-center rounded-xl bg-accent text-primary"><KeyRound className="size-6" aria-hidden="true" /></div>
        <CardTitle className="text-3xl tracking-tight">Shared files</CardTitle>
        <CardDescription>Enter the access key to connect to your file server.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <form className="flex flex-col gap-5" onSubmit={submit}>
          <div className="flex flex-col gap-2.5"><Label htmlFor="access-key">Access key</Label><Input id="access-key" type="password" name="apiKey" required autoComplete="current-password" placeholder="Enter your shared access key" value={apiKey} onChange={(event): void => setApiKey(event.target.value)} autoFocus /></div>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          <Button aria-label="Sign in" type="submit" disabled={loading} className="w-full">{loading && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}Sign in<ArrowRight className="ml-auto size-4" aria-hidden="true" /></Button>
        </form>
        <p className="mt-6 text-center text-xs text-muted-foreground">Ask the server owner for the access key.</p>
      </CardContent>
    </Card>
  </main>;
}
