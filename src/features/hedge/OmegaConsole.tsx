import { useState } from "react";
import { operatorFetch } from "@/lib/operatorAuth";
import type { ExchangeReadback } from "./useExchangeBalances";
import "./omega.css";
type Props = { exchanges: ExchangeReadback[]; status: string; fetchedAt?: string; refresh: () => void };
const names = ["Quantum reactor", "Global intelligence", "Legion neural hive", "Styx capital vault"] as const;
export default function OmegaConsole({exchanges,status,fetchedAt,refresh}: Props) {
 const [tab,setTab]=useState(0);
 const [selected,setSelected]=useState(0);
 const [motion,setMotion]=useState(true);
 const [scout,setScout]=useState<{listings:{slug:string;title:string;deadline:string}[];source:string;latency:number;observedAt:string}|null>(null);
 const [scoutBusy,setScoutBusy]=useState(false);
 const [scoutError,setScoutError]=useState("");
 async function scan(){
  setScoutBusy(true);setScout(null);setScoutError("");
  const started=performance.now();
  try{
   const response=await operatorFetch("omni-superteam?action=scan",{signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw Error("Unavailable");
   const raw=await response.json();
   if(!Array.isArray(raw.listings)||!["agent","public"].includes(raw.source)||!raw.listings.every((r:{slug?:unknown;title?:unknown;deadline?:unknown})=>typeof r.slug==="string"&&typeof r.title==="string"&&typeof r.deadline==="string"&&Number.isFinite(Date.parse(r.deadline))))throw Error("Invalid feed");
   setScout({listings:raw.listings,source:raw.source,latency:Math.round(performance.now()-started),observedAt:new Date().toISOString()});
  }catch{setScoutError("Live opportunity source unavailable.");}finally{setScoutBusy(false);}
 }
 const [settlement,setSettlement]=useState<{receipts:{paymentIntent:string;currency:string;netMinor:number}[];scope:string}|null>(null);
 const [base,setBase]=useState<{confirmedCount:string;grossAtomic:string;observedAt:string}|null>(null);
 const [baseBusy,setBaseBusy]=useState(false);
 const [baseError,setBaseError]=useState("");
 async function readBase(){
  setBaseBusy(true);setBase(null);setBaseError("");
  try{
   const response=await operatorFetch("rise-public-status",{headers:{Accept:"application/json"},signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw Error("Unavailable");
   const raw=await response.json();
   const integer=(v:unknown)=>typeof v==="string"&&/^(0|[1-9][0-9]{0,39})$/.test(v);
   if(!integer(raw.confirmedCount)||!integer(raw.grossAtomic)||typeof raw.observedAt!=="string"||!Number.isFinite(Date.parse(raw.observedAt)))throw Error("Invalid receipt snapshot");
   setBase(raw);
  }catch{setBaseError("Base merchant receipts unavailable.");}finally{setBaseBusy(false);}
 }
 const [settlementBusy,setSettlementBusy]=useState(false);
 const [settlementError,setSettlementError]=useState("");
 async function reconcile(){
  setSettlementBusy(true);setSettlement(null);setSettlementError("");
  try {
   const response=await operatorFetch("omni-earnings-reconcile",{signal:AbortSignal.timeout(60000)});
   if(!response.ok)throw Error("Reconciliation unavailable");
   const raw=await response.json();
   if(!Array.isArray(raw.receipts)||typeof raw.scope!=="string"||raw.payoutEnabled!==false||!raw.receipts.every((r: {paymentIntent?:unknown;currency?:unknown;netMinor?:unknown})=>typeof r.paymentIntent==="string"&&typeof r.currency==="string"&&typeof r.netMinor==="number"&&Number.isSafeInteger(r.netMinor)&&r.netMinor>=0))throw Error("Invalid receipt readback");
   setSettlement(raw);
  }catch{setSettlementError("Verified settlement readback unavailable.");}finally{setSettlementBusy(false);}
 }
 const ready=status==="ready" && !!fetchedAt && Date.now()-Date.parse(fetchedAt)<120000;
 const feeds=ready?exchanges:[];
 return <section className="omega-console" aria-label="Omega command console">
 <header><div><small>RISE / GOD-MUTANT</small><h3>OMEGA OS</h3></div><button onClick={()=>setMotion(v=>!v)} aria-pressed={motion}>Motion {motion?"on":"off"}</button><button onClick={refresh} disabled={status==="loading"}>Refresh live feeds</button></header>
 <nav aria-label="Omega modules">{names.map((name,i)=><button key={name} aria-pressed={tab===i} onClick={()=>setTab(i)}>{name}</button>)}</nav>
 <div className="omega-stage">
 {tab===0&&<><div className={"omega-reactor "+(motion?"omega-motion":"")} aria-hidden="true"><i/><i/><i/><b>Ω</b></div><h4>Quantum reactor</h4><p>Exchange telemetry: {ready?"Current":status==="loading"?"Loading":"Unavailable or stale"}</p><p>{feeds.filter(e=>e.status==="ready").length} / 2 exchange feeds responding</p></>}
 {tab===1&&<><svg viewBox="0 0 320 180" role="img" aria-label="Abstract network topology, not geographic locations"><ellipse cx="160" cy="90" rx="130" ry="72"/><ellipse cx="160" cy="90" rx="65" ry="72"/><path d="M30 90H290 M50 48H270 M50 132H270 M160 18V162"/><path d="M80 65L160 90L240 115" className="omega-link"/><circle cx="80" cy="65" r="5"/><circle cx="240" cy="115" r="5"/><circle cx="160" cy="90" r="8"/></svg><h4>Global intelligence</h4><p>Logical exchange network · geographic activity not available</p><button disabled={scoutBusy} onClick={()=>void scan()}>Refresh opportunity source</button>{scoutError&&<p role="alert">{scoutError}</p>}{scout&&<p>Superteam {scout.source} feed · {scout.latency} ms request latency · {scout.observedAt} · region unreported</p>}{["binance_us","coinbase"].map(id=><p key={id}>{id}: {feeds.find(e=>e.exchange===id)?.status??"unverified"}</p>)}</>}
 {tab===2&&<><h4>Legion neural hive</h4><div className="omega-hive">{Array.from({length:16},(_,i)=><button key={i} aria-pressed={selected===i} onClick={()=>setSelected(i)}>{String(i+1).padStart(2,"0")}</button>)}</div><p>Planner slot {selected+1} · live worker status unavailable</p><p>16 planning slots; no active worker count inferred.</p><button disabled={scoutBusy} onClick={()=>void scan()}>{scoutBusy?"Scanning…":"Run live opportunity scout"}</button>{scoutError&&<p role="alert">{scoutError}</p>}{scout&&<><p>{scout.listings.length} listings for terms review · {scout.observedAt}</p>{scout.listings.map((r,i)=><p key={r.slug+"-"+i}>{r.title} · deadline {r.deadline}</p>)}</>}</>}
 {tab===3&&<><div className="omega-vault" aria-hidden="true">◎</div><h4>Styx capital vault</h4>{feeds.length?feeds.map(e=><div key={e.exchange}><strong>{e.exchange} · {e.status}</strong>{e.status==="ready"&&e.balances.map(b=><p key={b.asset}>{b.asset}: {b.total} total / {b.free} free</p>)}</div>):<p>No current verified balance readback.</p>}<p>Balances are not revenue.</p><button disabled={settlementBusy} onClick={()=>void reconcile()}>{settlementBusy?"Reconciling…":"Reconcile verified Stripe receipts"}</button>{settlementError&&<p role="alert">{settlementError}</p>}{settlement&&<><p>{settlement.receipts.length} verified historical receipts</p><p>{settlement.scope}</p>{settlement.receipts.map(r=><p key={r.paymentIntent}>{r.paymentIntent} · {r.netMinor} {r.currency.toUpperCase()} minor units</p>)}</>}<button disabled={baseBusy} onClick={()=>void readBase()}>{baseBusy?"Reading…":"Read verified Base USDC receipts"}</button>{baseError&&<p role="alert">{baseError}</p>}{base&&<><p>Confirmed merchant payments: {base.confirmedCount}</p><p>Gross received: {base.grossAtomic.padStart(7,"0").slice(0,-6)}.{base.grossAtomic.padStart(7,"0").slice(-6)} USDC</p><p>Observed: {base.observedAt} · gross, not profit</p></>}<p>Payouts disabled; current withdrawable balance not established.</p></>}
 </div><footer>{fetchedAt?"Last readback: "+fetchedAt:"No readback timestamp"} · Read-only controls</footer></section>;
}
