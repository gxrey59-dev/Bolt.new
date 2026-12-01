Deno.serve(async(req:Request)=>{
if(req.method!=="GET")return Response.json({error:"Read only"},{status:405});
const symbols=["BTCUSDT","ETHUSDT"];
function ema(a:number[],n:number){return a.reduce((v,x,i)=>i===0?x:v+(x-v)*2/(n+1),0)}
const results=await Promise.all(symbols.map(async symbol=>{
try{
const r=await fetch("https://api.binance.us/api/v3/klines?symbol="+symbol+"&interval=1h&limit=101",{signal:AbortSignal.timeout(8000)});
if(!r.ok)throw Error("Market feed unavailable");
const raw=await r.json();
if(!Array.isArray(raw))throw Error("Invalid feed");
const rows=raw.filter(x=>Array.isArray(x)&&Number(x[6])<Date.now());
const c=rows.map(x=>Number(x[4])),v=rows.map(x=>Number(x[5]));
if(c.length<60||c.some(x=>!Number.isFinite(x)||x<=0)||v.some(x=>!Number.isFinite(x)||x<0)||Date.now()-Number(rows.at(-1)[6])>7200000)throw Error("Invalid or stale candles");
const last=c.at(-1)!,fast=ema(c,20),slow=ema(c,50);
let gain=0,loss=0;for(let i=c.length-14;i<c.length;i++){const d=c[i]-c[i-1];gain+=Math.max(d,0);loss+=Math.max(-d,0)}
const rsi=gain+loss===0?50:100*gain/(gain+loss);
const avg=v.slice(-21,-1).reduce((a,b)=>a+b,0)/20;
const ratio=avg>0?v.at(-1)!/avg:0;
return {symbol,price:last,ema20:fast,ema50:slow,rsi,volumeRatio:ratio,signal:last>fast&&fast>slow&&rsi>=55&&rsi<=70&&ratio>=1.2?"bullish_watch":"wait",asOf:new Date(Number(rows.at(-1)[6])).toISOString()};
}catch{return {symbol,signal:"unavailable"}}
}));
return Response.json({mode:"read_only",ordersEnabled:false,results});
});