const source = new EventSource('https://bydbweyercozwdxcbase.supabase.co/functions/v1/rise-public-status/events');
const el = id => document.getElementById(id);
function format(value) {
  const n = value.padStart(7,'0');
  return n.slice(0,-6)+'.'+n.slice(-6);
}
let lastRead, timeout;
function stale() {
  el('link').dataset.live = 'false';
  el('link').textContent = lastRead ? 'Reconnecting · last ledger read shown' : 'Receipt service unavailable · retrying';
}
source.addEventListener('snapshot', event => {
  try {
    const data=JSON.parse(event.data);
    const rows=data.receipts.map(receipt=>{
      const row=document.createElement('tr');
      row.insertCell().textContent='#'+receipt.id;
      row.insertCell().textContent=format(receipt.amountAtomic);
      return row;
    });
    el('count').textContent=data.confirmedCount;
    el('gross').textContent=format(data.grossAtomic);
    el('public').textContent=data.publicCount;
    el('rows').replaceChildren(...rows);
    el('empty').textContent=rows.length ? '' : '0 public receipts.';
    lastRead=data.observedAt;el('observed').textContent=lastRead;
    el('link').textContent='Connected · receiving ledger snapshots';
    el('link').dataset.live='true';
    clearTimeout(timeout);timeout=setTimeout(stale,15000);
  } catch { stale(); }
});
source.addEventListener('unavailable',stale);
source.onerror=stale;
window.addEventListener('pagehide',()=>{clearTimeout(timeout);source.close();},{once:true});
window.addEventListener('pageshow',event=>{if(event.persisted) window.location.reload();});
