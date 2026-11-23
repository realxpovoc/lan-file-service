import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import { getSession, login, logout } from '../services/api';

interface SessionState {
  readonly session: UseQueryResult<{ authenticated: boolean }, Error>;
  readonly signIn: UseMutationResult<{ authenticated: boolean }, Error, string>;
  readonly signOut: UseMutationResult<unknown, Error, void>;
}

export function useSession(): SessionState {
  const client = useQueryClient();
  const session = useQuery({ queryKey: ['session'], queryFn: getSession, retry: false });
  useEffect(() => {
    function expire(): void {
      client.setQueryData(['session'], { authenticated: false });
      client.removeQueries({ queryKey: ['files'] });
      client.removeQueries({ queryKey: ['storage'] });
      client.removeQueries({ queryKey: ['links'] });
      client.removeQueries({ queryKey: ['transfer-events'] });
    }
    window.addEventListener('session-expired', expire);
    return (): void => window.removeEventListener('session-expired', expire);
  }, [client]);
  const signIn = useMutation({ mutationFn: login, onSuccess: (): void => { client.setQueryData(['session'], { authenticated: true }); } });
  const signOut = useMutation({ mutationFn: logout, onSuccess: (): void => { client.clear(); client.setQueryData(['session'], { authenticated: false }); } });
  return { session, signIn, signOut };
}
