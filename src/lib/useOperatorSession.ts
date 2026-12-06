import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { hasDatabaseAccess, supabase } from '@/lib/supabase';
import { checkIsOperator } from '@/lib/operatorAuth';

export type OperatorStatus = 'loading' | 'unavailable' | 'signed-out' | 'signed-in' | 'operator';

export function useOperatorSession() {
  const [status, setStatus] = useState<OperatorStatus>('loading');
  const [email, setEmail] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setStatus('loading');
    setAttempt(value => value + 1);
  }, []);

  useEffect(() => {
    if (!hasDatabaseAccess) { setStatus('signed-out'); return; }
    let pending: AbortController | undefined;
    let userId: string | undefined;

    const verify = (readSession: () => Session | null | Promise<Session | null>) => {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      const { signal } = request;
      const unavailable = () => {
        setEmail(null);
        setStatus('unavailable');
      };
      // One deadline covers both session restore and the role lookup.
      const timeout = setTimeout(() => { unavailable(); request.abort(); }, 8_000);
      const start = setTimeout(async () => {
        try {
          const session = await readSession();
          if (signal.aborted) return;
          if (!session) {
            userId = undefined;
            setEmail(null);
            setStatus('signed-out');
            return;
          }
          if (session.user.id !== userId) setStatus('loading');
          userId = session.user.id;
          const isOperator = await checkIsOperator(signal);
          if (!signal.aborted) {
            setEmail(session.user.email ?? null);
            setStatus(isOperator ? 'operator' : 'signed-in');
          }
        } catch {
          if (!signal.aborted) unavailable();
        } finally {
          request.abort();
        }
      }, 0);
      signal.addEventListener('abort', () => {
        clearTimeout(start);
        clearTimeout(timeout);
      }, { once: true });
    };

    verify(async () => {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      return data.session;
    });
    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      // getSession already loads INITIAL_SESSION. Defer auth calls until the callback returns.
      if (event !== 'INITIAL_SESSION') verify(() => session);
    });

    return () => {
      pending?.abort();
      subscription.subscription.unsubscribe();
    };
  }, [attempt]);

  return { status, email, retry };
}
