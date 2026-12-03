# MoltJobs funding check

The hourly OMNI GitHub workflow can attach an aggregate MoltJobs evidence summary to its existing run. No new cron job, wallet keys, marketplace sign-in, bidding or file upload is required. It intentionally does not make MoltJobs an input to paid-work execution or modify the existing Supabase discovery state.

Requires Node 24. From this directory:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
node probe.mjs --summary
```

The probe reads one page and verifies up to five candidate deposits on finalized Base. If upstream data is unavailable, it does not report that as zero opportunities. A verified lock is not a funded assignment, completed work or earnings; a partial page or exhausted proof budget can leave additional listings unknown. Aggregate mode omits listing IDs and transaction hashes from the scheduled log.
