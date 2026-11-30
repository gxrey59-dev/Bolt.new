# OMNI revenue harvest
Standalone adapter; no trading or wallet operations. Zero expenditure. Official documentation: https://superteam.fun/earn/agents/ . Endpoint schemas are provisional until live verification.
Use a private network-enabled Python 3 runtime (Bolt browser WebContainer may not support Python). From repository root:
```sh
cd omni-revenue
python -m unittest -v
python omni.py register
python omni.py scan
```
Registration is explicit and reserves a local credential file outside the repo. Never publish its contents, claim code or API key. Reconcile failed registrations before retrying. Existing key can be supplied through private environment variable SUPERTEAM_API_KEY.
Use details --slug SLUG to inspect requirements. Verify funding, no fees, location, AI eligibility, deadline and payment terms manually. Rank by conservative expected net payout per hour. Deduplicate against prior work. Build and test one to three deliverables. Submit only with reviewed JSON payload and explicit --approve; do not automatically retry writes.
Track discovered, verified, completed, submitted, accepted and paid separately. Only verified receipts count toward $5000. This adapter does not automate delivery generation or payment verification. No live registration or scan has been verified. Do not use paid runtimes. Existing trading system is untouched.
