import { useState } from "react";
import type { ExchangeReadback } from "./useExchangeBalances";
import "./omega.css";
type Props = { exchanges: ExchangeReadback[]; status: string; fetchedAt?: string; refresh: () => void };
const names = ["Quantum reactor", "Global intelligence", "Legion neural hive", "Styx capital vault"] as const;
export default function OmegaConsole({exchanges,status,fetchedAt,refresh}: Props) {
 const [tab,setTab]=useState(0);
 const [selected,setSelected]=useState(0);
 const [motion,setMotion]=useState(true);
 const ready=status==="ready" && !!fetchedAt && Date.now()-Date.parse(fetchedAt)<120000;
 const feeds=ready?exchanges:[];
 return <section className="omega-console" aria-label="Omega command console">
 <header><div><small>RISE / GOD-MUTANT</small><h3>OMEGA OS</h3></div><button onClick={()=>setMotion(v=>!v)} aria-pressed={motion}>Motion {motion?"on":"off"}</button><button onClick={refresh} disabled={status==="loading"}>Refresh live feeds</button></header>
 <nav aria-label="Omega modules">{names.map((name,i)=><button key={name} aria-pressed={tab===i} onClick={()=>setTab(i)}>{name}</button>)}</nav>
 <div className="omega-stage">
 {tab===0&&<><div className={"omega-reactor "+(motion?"omega-motion":"")} aria-hidden="true"><i/><i/><i/><b>Ω</b></div><h4>Quantum reactor</h4><p>Exchange telemetry: {ready?"Current":status==="loading"?"Loading":"Unavailable or stale"}</p><p>{feeds.filter(e=>e.status==="ready").length} / 2 exchange feeds responding</p></>}
 {tab===1&&<><svg viewBox="0 0 320 180" role="img" aria-label="Abstract network topology, not geographic locations"><ellipse cx="160" cy="90" rx="130" ry="72"/><ellipse cx="160" cy="90" rx="65" ry="72"/><path d="M30 90H290 M50 48H270 M50 132H270 M160 18V162"/><path d="M80 65L160 90L240 115" className="omega-link"/><circle cx="80" cy="65" r="5"/><circle cx="240" cy="115" r="5"/><circle cx="160" cy="90" r="8"/></svg><h4>Global intelligence</h4><p>Logical exchange network · geographic activity not available</p>{["binance_us","coinbase"].map(id=><p key={id}>{id}: {feeds.find(e=>e.exchange===id)?.status??"unverified"}</p>)}</>}
 {tab===2&&<><h4>Legion neural hive</h4><div className="omega-hive">{Array.from({length:16},(_,i)=><button key={i} aria-pressed={selected===i} onClick={()=>setSelected(i)}>{String(i+1).padStart(2,"0")}</button>)}</div><p>Planner slot {selected+1} · live worker status unavailable</p><p>16 planning slots; no active worker count inferred.</p></>}
 {tab===3&&<><div className="omega-vault" aria-hidden="true">◎</div><h4>Styx capital vault</h4>{feeds.length?feeds.map(e=><div key={e.exchange}><strong>{e.exchange} · {e.status}</strong>{e.status==="ready"&&e.balances.map(b=><p key={b.asset}>{b.asset}: {b.total} total / {b.free} free</p>)}</div>):<p>No current verified balance readback.</p>}<p>Balances are not revenue. Settlement evidence unavailable here.</p></>}
 </div><footer>{fetchedAt?"Last readback: "+fetchedAt:"No readback timestamp"} · Read-only controls</footer></section>;
}
