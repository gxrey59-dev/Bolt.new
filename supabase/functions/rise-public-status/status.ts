type Receipt = { id: string; amountAtomic: string };
type Snapshot = { confirmedCount: string; grossAtomic: string; publicCount: string; receipts: Receipt[] };
const integer = (value: unknown): value is string => typeof value === 'string' && /^(0|[1-9][0-9]{0,39})$/.test(value);
function project(raw: Snapshot): Snapshot {
  if (!raw || !integer(raw.confirmedCount) || !integer(raw.grossAtomic) || !integer(raw.publicCount) ||
    !Array.isArray(raw.receipts) || raw.receipts.length > 50 || BigInt(raw.publicCount) > BigInt(raw.confirmedCount) ||
    BigInt(raw.receipts.length) > BigInt(raw.publicCount)) throw Error('Invalid settlement snapshot');
  const receipts = raw.receipts.map(r => {
    if (!r || !integer(r.id) || !integer(r.amountAtomic)) throw Error('Invalid receipt');
    return { id:r.id, amountAtomic:r.amountAtomic };
  });
  return {confirmedCount:raw.confirmedCount,grossAtomic:raw.grossAtomic,publicCount:raw.publicCount,receipts};
}
export function usdc(value: string) {
  const atomic = value.padStart(7,'0');
  return atomic.slice(0,-6) + '.' + atomic.slice(-6);
}
export function publicStatus(read: () => Promise<Snapshot>, interval = 5000, cycles = 10) {
  return async (req: Request) => {
    const headers = {'access-control-allow-origin':'*','cache-control':'no-store', 'x-content-type-options':'nosniff',vary:'Accept'};
    if (req.method !== 'GET') return new Response(null,{status:405,headers:{...headers,allow:'GET'}});
    const url = new URL(req.url);
    const route = url.pathname.replace(/\/$/, '').split('/').at(-1);
    if (!['rise-public-status','events'].includes(route ?? '')) return new Response(null,{status:404,headers});
    const snapshot = async () => ({...project(await read()),observedAt:new Date().toISOString()});
    if (route === 'events') {
      let cancelled = false;
      let iteration = 0;
      let timer: ReturnType<typeof setTimeout>;
      let wake: (() => void) | undefined;
      const stop = () => { cancelled = true; clearTimeout(timer); wake?.(); };
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (!iteration) req.signal.addEventListener('abort',stop,{once:true});
          if (iteration) await new Promise<void>(resolve => {
            wake = resolve;
            if (cancelled || req.signal.aborted) resolve(); else timer=setTimeout(resolve,interval);
          });
          if (cancelled || req.signal.aborted) { req.signal.removeEventListener('abort',stop);controller.close();return; }
          try {
            const data = await snapshot();
            if (!cancelled) controller.enqueue(new TextEncoder().encode('retry: 5000\nevent: snapshot\ndata: '+JSON.stringify(data)+'\n\n'));
          } catch {
            if (!cancelled) controller.enqueue(new TextEncoder().encode('event: unavailable\ndata: {}\n\n'));
            iteration=cycles;
          }
          if (++iteration >= cycles || cancelled) {
            req.signal.removeEventListener('abort',stop);
            if (!cancelled) controller.close();
          }
        },
        cancel() { req.signal.removeEventListener('abort',stop);stop(); },
      });
      return new Response(body,{headers:{...headers,'content-type':'text/event-stream','x-accel-buffering':'no'}});
    }
    try {
      const data=await snapshot();
      if (req.headers.get('accept')?.includes('application/json')) return Response.json(data,{headers});
      const lines = ['RISE  /  PIT LANE','BASE  /  USDC','--------------------------------------',
        'Confirmed merchant payments   '+data.confirmedCount,'Gross received (USDC)         '+usdc(data.grossAtomic),
        'Public transaction receipts   '+data.publicCount,'Observed (UTC)                '+data.observedAt,
        ...data.receipts.map(r=>'  #'+r.id.padEnd(10)+'  '+usdc(r.amountAtomic)+' USDC')];
      return new Response(lines.join('\n')+'\n',{headers:{...headers,'content-type':'text/plain; charset=utf-8'}});
    } catch { return new Response('Settlement feed unavailable.\n',{status:503,headers}); }
  };
}
