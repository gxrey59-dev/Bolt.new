import { operatorFetch } from '@/lib/operatorAuth';

export async function vaultCall<T>(
  action: string, params: Record<string, unknown> = {}, signal?: AbortSignal,
): Promise<T> {
  const response = await operatorFetch('vault-finance', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...params, action }),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Revenue Vault service unavailable.');
  return result as T;
}
