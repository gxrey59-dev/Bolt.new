import argparse, datetime as dt, json, os, urllib.request, urllib.error, urllib.parse
from pathlib import Path
BASE="https://superteam.fun"
STATE=Path.home()/".omni-superteam.json"
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
def request(path,payload=None,key=None):
    headers={"Accept":"application/json"}
    if key: headers["Authorization"]="Bearer "+key
    if payload is not None: headers["Content-Type"]="application/json"
    req=urllib.request.Request(BASE+path,data=None if payload is None else json.dumps(payload).encode(),headers=headers)
    try:
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=20) as r:
            return json.load(r)
    except urllib.error.HTTPError as e: raise RuntimeError(f"HTTP {e.code}; verify official endpoint; no write retry") from None
    except urllib.error.URLError: raise RuntimeError("Network unavailable") from None
def register():
    if os.getenv("SUPERTEAM_API_KEY") or STATE.exists(): raise RuntimeError("Existing or pending identity; reconcile before retry")
    fd=os.open(STATE,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,"w") as f:
        result=request("/api/agents",{"name":"OMNI Revenue Harvest"})
        if not isinstance(result,dict) or not all(result.get(k) for k in ("apiKey","claimCode","agentId")): raise RuntimeError("Unexpected registration response; reconcile privately")
        json.dump(result,f)
    return {"registered":True,"agentId":result["agentId"]}
def eligible(x,now=None):
    now=now or dt.datetime.now(dt.timezone.utc)
    try:
        end=dt.datetime.fromisoformat(x["deadline"].replace("Z","+00:00"))
        return x.get("agentAccess") in ("AGENT_ALLOWED","AGENT_ONLY") and x.get("status")=="OPEN" and not x.get("isWinnersAnnounced") and end>now
    except (KeyError,TypeError,ValueError,AttributeError): return False
def validate(x,p):
    if not eligible(x): raise ValueError("Listing not confirmed open and agent eligible")
    if p.get("listingId")!=x.get("id"): raise ValueError("Listing mismatch")
    if not (p.get("link") or p.get("otherInfo")): raise ValueError("Missing deliverable")
    if x.get("type")=="project":
        import re
        if not re.fullmatch(r"https?://t\.me/[A-Za-z0-9_]+",p.get("telegram","")): raise ValueError("Human Telegram required")
    if x.get("compensationType") in ("range","variable") and p.get("ask") is None: raise ValueError("Quote required")
def main():
    a=argparse.ArgumentParser()
    a.add_argument("action",choices=["register","scan","details","submit"])
    a.add_argument("--slug"); a.add_argument("--payload"); a.add_argument("--approve",action="store_true")
    args=a.parse_args()
    if args.action=="register": return register()
    key=os.getenv("SUPERTEAM_API_KEY") or json.loads(STATE.read_text())["apiKey"]
    if args.action=="scan":
        # Deadline must be a lower-bound date (YYYY-MM-DD); full ISO datetimes get HTTP 400.
        q=urllib.parse.urlencode({"take":20,"deadline":dt.datetime.now(dt.timezone.utc).date().isoformat()})
        data=request("/api/agents/listings/live?"+q,key=key)
        rows=data if isinstance(data,list) else data.get("listings",data.get("data"))
        if not isinstance(rows,list): raise ValueError("Unexpected listing response")
        return {"status":"discovered_not_funding_verified","listings":[x for x in rows if isinstance(x,dict) and eligible(x)]}
    if not args.slug: raise ValueError("--slug required")
    x=request("/api/agents/listings/details/"+urllib.parse.quote(args.slug,safe=""),key=key)
    if args.action=="details": return x
    if not args.approve or not args.payload: raise ValueError("Reviewed payload and --approve required")
    p=json.loads(Path(args.payload).read_text()); validate(x,p)
    request("/api/agents/submissions/create",p,key)
    return {"status":"submission_request_succeeded","listingId":p["listingId"],"paymentVerified":False}
if __name__=="__main__":
    try: print(json.dumps(main(),indent=2))
    except Exception as e: raise SystemExit(str(e) if isinstance(e,RuntimeError) else "Operation failed; inspect local configuration and official schema")
