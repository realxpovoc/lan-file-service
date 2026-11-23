import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/sonner';
import { Application } from './app/Application';
import { loadRuntimeConfig } from './config/runtime';
import './styles.css';

async function bootstrap(): Promise<void> {
  const element = document.getElementById('root');
  if (!element) throw new Error('Application root is missing.');
  try {
    await loadRuntimeConfig();
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15000, retry: false }, mutations: { retry: false } } });
    createRoot(element).render(<StrictMode><QueryClientProvider client={client}><Application /><Toaster richColors position="top-right" /></QueryClientProvider></StrictMode>);
  } catch (error) {
    element.textContent = error instanceof Error ? error.message : 'Unable to connect to the server.';
    element.className = 'flex min-h-dvh items-center justify-center p-6 text-center';
  }
}

bootstrap().catch((error: unknown): void => console.error(error));
