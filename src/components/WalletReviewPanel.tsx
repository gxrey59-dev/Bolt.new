import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {operatorFetch} from '@/lib/operatorAuth';

type Intent={id:string;digest:string;action:string;mode:string;state:string;target:string;amountMinor:string;assetCode:string;payload:Record<string,unknown>;expiresAt:string};
type Account={id:string;kind:'base_wallet'|'binance_us_spot';locator:string;ownershipVerified:boolean};
type Snapshot={executors:Record<string,boolean>;intents:Intent[];accounts:Account[]};
const shell='rounded border border-zinc-800 bg-black px-3 py-2';
const button=`${shell} font-semibold text-zinc-100 hover:border-zinc-400 disabled:opacity-40`;
const status=(value:string)=>value.replace(/_/g,' ');
const label=(intent:Intent)=>{
  if (intent.assetCode==='NONE') return 'No asset movement';
  if (!/^\d{1,15}$/.test(intent.amountMinor)) return 'Amount unavailable';
  const n=BigInt(intent.amountMinor), tail=(n%1_000_000n).toString().padStart(6,'0').replace(/0+$/,'');
  return `${n/1_000_000n}${tail?'.'+tail:''} ${intent.assetCode}`;
};

async function review<T>(operation:string,input:Record<string,unknown>={}):Promise<T>{
  const response=await operatorFetch('rise-wallet-actions',{method:'POST',cache:'no-store',headers:{'content-type':'application/json'},body:JSON.stringify({operation,input})});
  const value=await response.json();
  if(!response.ok||value?.error)throw new Error(typeof value?.error==='string'?value.error:'Wallet review unavailable.');
  return value as T;
}

export default function WalletReviewPanel(){
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [selected,setSelected]=useState<string|null>(null);
  const [rail,setRail]=useState<Account['kind']>('base_wallet');
  const [accountId,setAccountId]=useState('');
  const requestKey=useRef<{draft:string;key:string}|null>(null);
  const refresh=useCallback(async()=>{
    try {setSnapshot(await review<Snapshot>('snapshot'));setMessage('');}
    catch(e){setMessage(e instanceof Error?e.message:'Could not load the journal.');}
  },[]);
  useEffect(()=>{void refresh();},[refresh]);
  async function decide(intent:Intent,op:'approve'|'reject'){
    if(busy)return;
    setBusy(true);
    try{await review(op,{intentId:intent.id,digest:intent.digest});await refresh();}
    catch(e){setMessage(e instanceof Error?e.message:'Could not record the decision.');}
    finally{setBusy(false);}
  }
  async function setup(event:FormEvent<HTMLFormElement>,op:'register_account'|'configure'){
    event.preventDefault(); if(busy)return;
    const data=new FormData(event.currentTarget);
    const id=op==='register_account'?crypto.randomUUID():String(data.get('accountId')??'');
    const input=op==='register_account'?{accountId:id,kind:rail,locator:String(data.get('locator')??'').trim()}:
      {accountId:id,action:data.get('action'),mode:data.get('mode'),capMinor:null,
        allowedTargets:String(data.get('targets')??'').split(/[\s,]+/).filter(Boolean)};
    setBusy(true);
    try {await review(op,input);setAccountId(id);await refresh();}
    catch(e){setMessage(e instanceof Error?e.message:'Could not save the wallet review setup.');}
    finally{setBusy(false);}
  }
  async function draftTransfer(event:FormEvent<HTMLFormElement>){
    event.preventDefault(); if(busy||!accountId)return;
    const form=new FormData(event.currentTarget), amount=String(form.get('amount')??'').trim();
    if(!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(amount)){setMessage('Enter a USDC amount with up to six decimals.');return;}
    const [whole,fraction='']=amount.split('.');
    const units=BigInt(whole)*1_000_000n+BigInt(fraction.padEnd(6,'0'));
    if(units===0n){setMessage('Enter a positive USDC amount.');return;}
    const to=String(form.get('to')??'').trim().toLowerCase();
    if(!/^0x[0-9a-f]{40}$/.test(to)){setMessage('Enter the exact Base receiving address.');return;}
    const fingerprint=JSON.stringify([accountId,to,units.toString()]);
    if(requestKey.current?.draft!==fingerprint)requestKey.current={draft:fingerprint,key:crypto.randomUUID()};
    setBusy(true);
    try{
      const result=await review<Intent>('request',{accountId,intent:{key:requestKey.current.key,action:'transfer_base_usdc',amountMinor:units.toString(),payload:{to}}});
      requestKey.current=null; setSelected(result.id); await refresh();
    } catch(e){setMessage(e instanceof Error?e.message:'Could not record the transfer request.');}
    finally{setBusy(false);}
  }
  const live=Object.values(snapshot?.executors??{}).some(Boolean);
  const account=snapshot?.accounts.find(a=>a.id===accountId);
  return <section className="w-full border-t border-zinc-800 pt-4" aria-label="Wallet action review">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-bold text-zinc-100">Wallet action review</h3>
      <button type="button" className={button} disabled={busy} onClick={()=>void refresh()}>Refresh requests</button>
    </div>
    <p className="my-2">{!snapshot?'Executor status unavailable.':live?'At least one executor is active.':'Live execution off. Recording approval does not sign, trade, or send.'}</p>
    {message&&<p role="alert" className="text-amber-200">{message}</p>}
    {snapshot&&<details className={shell}>
      <summary className="cursor-pointer font-semibold text-zinc-100">Set up a review-only account and policy</summary>
      <form onSubmit={e=>void setup(e,'register_account')} className="my-3 flex flex-wrap gap-2">
        <label>Rail <select className={shell} value={rail} onChange={e=>setRail(e.target.value as Account['kind'])}>
          <option value="base_wallet">Base wallet</option><option value="binance_us_spot">Binance.US spot account</option></select></label>
        <label>Account locator <input className={shell} name="locator" maxLength={48} required placeholder={rail==='base_wallet'?'0x wallet address':'binance-us:account-my-label'} /></label>
        <button className={button} type="submit" disabled={busy}>Register draft account</button>
      </form>
      <form onSubmit={e=>void setup(e,'configure')} className="my-3 flex flex-wrap gap-2">
        <label>Account <select className={shell} name="accountId" value={accountId} onChange={e=>setAccountId(e.target.value)} required>
          <option value="">Select an account</option>{snapshot.accounts.map(a=><option key={a.id} value={a.id}>{a.locator}</option>)}</select></label>
        <label>Action <select className={shell} key={accountId} name="action" disabled={!account}>
          {account?.kind==='binance_us_spot'?<option value="trade_spot">Spot limit trade</option>:<>
            <option value="transfer_base_usdc">Base USDC transfer</option><option value="prepare_sign_exact_x402">Exact x402</option><option value="sign_wallet_signin">Wallet sign-in</option></>}</select></label>
        <label>Mode <select className={shell} name="mode"><option value="approval">Owner review</option><option value="manual">Manual</option></select></label>
        <label>Allowed targets <input className={shell} name="targets" maxLength={1550} placeholder="Comma-separated addresses, pairs or origins"/></label>
        <button className={button} type="submit" disabled={busy||!account}>Save review policy</button>
      </form>
      {account?.kind==='base_wallet'&&<form onSubmit={e=>void draftTransfer(e)} className="my-3 flex flex-wrap gap-2">
        <label>Base recipient <input className={shell} name="to" maxLength={42} placeholder="0x receiver address" required /></label>
        <label>USDC amount <input className={shell} name="amount" maxLength={16} inputMode="decimal" required /></label>
        <button className={button} type="submit" disabled={busy}>Record transfer request</button>
      </form>}
      <p>Registration is for drafts only. It does not verify wallet ownership or connect a signer.</p>
    </details>}
    {snapshot?.intents.length===0&&<p>No wallet requests recorded.</p>}
    <ul className="space-y-2">{snapshot?.intents.map(intent=><li key={intent.id} className={shell}>
      <button type="button" className="flex w-full flex-wrap justify-between gap-2 text-left" aria-expanded={selected===intent.id} onClick={()=>setSelected(selected===intent.id?null:intent.id)}>
        <span className="text-zinc-100">{status(intent.action)} · {label(intent)}</span><span>{status(intent.state)}</span>
      </button>
      {selected===intent.id&&<div className="mt-2 space-y-2 border-t border-zinc-800 pt-2">
        <p className="break-all">Target {intent.target}</p><p className="break-all font-mono">Digest {intent.digest}</p>
        <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(intent.payload,null,2)}</pre>
        <div className="flex flex-wrap gap-2">
          {intent.state==='pending_approval'&&<button type="button" className={button} disabled={busy} onClick={()=>void decide(intent,'approve')}>Record approval</button>}
          {['manual_required','pending_approval','approved','auto_ready'].includes(intent.state)&&<button type="button" className={button} disabled={busy} onClick={()=>void decide(intent,'reject')}>Reject request</button>}
          {intent.action==='transfer_base_usdc'&&(intent.state==='manual_required'||intent.state==='approved')&&<a className={button} href="https://wallet.paysponge.com/dashboard" target="_blank" rel="noreferrer noopener">Open Sponge for manual transfer</a>}
        </div>
      </div>}
    </li>)}</ul>
  </section>;
}
