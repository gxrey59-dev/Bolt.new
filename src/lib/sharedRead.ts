/**
 * Coalesce concurrent reads. A widget cancelling its own wait must not cancel
 * another widget's request. The caller supplies an identity-scoped key.
 */
export function createSharedRead<T>() {
  const pending = new Map<string, Promise<T>>();

  return (key: string, start: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
    if (signal?.aborted) return Promise.reject(signal.reason);
    let task = pending.get(key);
    if (!task) {
      task = Promise.resolve().then(start);
      pending.set(key, task);
      const cleanup = () => { if (pending.get(key) === task) pending.delete(key); };
      void task.then(cleanup, cleanup);
    }
    if (!signal) return task;
    return new Promise<T>((resolve, reject) => {
      const cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      const deliver = (fn: () => void) => {
        signal.removeEventListener('abort', cancel);
        if (!signal.aborted) fn();
      };
      void task.then(value => deliver(() => resolve(value)), error => deliver(() => reject(error)));
    });
  };
}
