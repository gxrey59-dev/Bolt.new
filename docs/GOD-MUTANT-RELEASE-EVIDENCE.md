# God-Mutant — release evidence (Dec 10, 2026)

Read this before re-raising a release gate. Each item below was executed against
production project `bydbweyercozwdxcbase` on Dec 10, 2026; the method is given
so any agent can repeat it. Times are UTC.

| Gate | Status | Evidence |
| --- | --- | --- |
| Durable server state | Passed | Migration `20261210140000`; jobs, history and checkpoint in Postgres |
| Duplicate execution | Passed | 3 simultaneous signed `/tick` calls at 14:19:48.944 → 1 `done`, 2 `skipped`, `attempts: 1` |
| Scheduled execution | Passed | 15-minute cron; 30/30 runs succeeded by 21:54; one scan per hour, first attempt |
| Crash recovery + stale-write fencing | Passed | Drill below (rolled back) |
| Critical table exposure | Fixed | PR #21; anon read and write refused live (42501) |
| SECURITY DEFINER warnings (12) | Reviewed, intended | Live non-operator probe below |
| Mutable search_path | Fixed | PR #22 (`ai_gateway_touch_updated_at`) |
| Leaked-password protection | Accepted plan limit | Supabase docs: available on Pro plan and above; project is on Free |
| Live frontend smoke test | Passed | Headless browser at 390 px: current bundle loads, operator sign-in renders |
| Rollback drill | Passed | `gh-pages` 16:23 → build `415325d` served live; 16:25 → restored, tree identical to `bdad9ae` |
| Backup restoration | Not available | Free plan; no restorable backups to test |
| Zero cost | Holds | Public feed, no paid APIs; Supabase Free; GitHub Pages and Actions on a public repo |
| Branch protection | Owner action | GitHub proxy refuses the write; set in Settings → Branches |

## Recovery drill (crash, recovery, fencing)

Run as one `DO` block that ends with `RAISE EXCEPTION`, so nothing persists:

1. `god_mutant_claim('drill-1')` → attempt 1.
2. Second claim while the lease is live → 0 rows.
3. `UPDATE … SET lease_until = now() - 1s` (runner A "crashes").
4. Claim → recovered, attempt 2.
5. `god_mutant_finish('drill-1', 1, …)` with the stale attempt → `false`; job unchanged.
6. `god_mutant_finish('drill-1', 2, …)` → `true`.
7. Claim on the finished job → 0 rows; no stale value in history.

Afterwards: `drill-1` rows 0, real job count unchanged.

## SECURITY DEFINER review (non-operator probe)

Each call executed as `authenticated` with a random non-operator `sub`, inside a
transaction that always rolls back:

| Function | Result |
| --- | --- |
| rise_console_control, rise_console_snapshot, rise_engine_status, rise_forge_create, rise_god_mode, rise_omni_control, rise_scanner_heartbeat, rise_taskmarket_opportunities | Refused, 42501 |
| rise_forge_download | NULL, even for a real stored arrangement |
| rise_forge_recent | 0 rows |
| is_app_operator | false (caller's own status; RLS depends on it) |
| has_active_signal_subscription | false (caller's own status; Signals Pro paywall) |

None is executable by `anon`; all pin `search_path`. The linter warning reports
that signed-in users *can call* them; the probe shows they *refuse* non-operators.
Revoking `authenticated` would break the operator cockpit and the paywall.

## Regression gates in CI

- `tests/migrations-rls.test.mjs` — every migrated table enables RLS.
- `tests/edge-function-security.test.mjs` — every Edge Function is auth-gated or
  a reviewed public endpoint; only reviewed operator-gated code can move funds;
  retired money paths stay retired; browser code never references the service role.
- `supabase/functions/god-mutant/core.test.ts` — skip, live, outage, lost lease,
  opportunity write failure.

## Still owner actions

1. Branch protection on `main` requiring the `check` status.
2. Leaked-password protection, if the project moves to Pro.
3. Decision on `swarm-wallet` (operator-only, cron paused, can sign Polygon transactions).
