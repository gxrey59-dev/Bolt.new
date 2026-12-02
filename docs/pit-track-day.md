# Pit Lane track day

Run `node --experimental-strip-types scripts/pit-track-day.mjs` from the repository root with Node 24 and dependencies installed. Use `--merchant-only` to skip the negotiated queue stage. Any assertion failure exits nonzero. The script creates an isolated local Postgres database, sends no traffic to external endpoints, and does not modify the live journal, wallet, Stripe, or marketplace.

## Merchant and router

| Check | Observed in one local run |
| --- | ---: |
| Synthetic jobs | 1,000 |
| Simulated paid reports with a durable receipt | 900 |
| Duplicate settlement calls for the 900 paid reports | 0 |
| Rejected submissions or changed-content replays | 120 |
| QUBO fixed bits retained | 2,000 / 2,000 (100%) |
| CPU exact / simulated annealing | 900 / 100 |
| Logical job p99, including intentionally injected retries | 54.022 ms |
| CPU solver p99 | 4.058 ms |
| Real spend or real revenue | 0 |

A paid job can also produce a rejected tampered retry, so the denial and paid counts do not sum to 1,000. The harness injects overlapping retries, a lost response after simulated transfer, missing chain confirmation, wallet-budget denial, verification denial, wrong payee, invalid input, and a database read outage. The real receipt function authorized one settlement invocation per successful logical call. An independent local calculation checked the output energy and fixed bits of each production QUBO solver result.

Three simulated Stripe fulfillment calls granted one 100-credit pack. Replay after reversal and reversal before fulfillment both left no spendable credits. This checks the real ledger RPC after provider event validation, not Stripe’s external signature or transport.

## Negotiated radio jobs

| Check | Observed in the same isolated run |
| --- | ---: |
| Synthetic negotiated jobs | 1,000 |
| Reports passed by the independent SQL verifier | 975 |
| Deliberately changed reports rejected | 25 / 25 |
| Agreed checks retained, including the injected invalid reports | 2,950 / 3,000 (98.333%) |
| Injected disputes | 5 (0.5%, not the dispute rate of paying customers) |
| Expired seller leases recovered / stale tokens denied | 25 / 25 |
| Repeated proposals that kept the original job ID | 75 |
| Negotiated queue job p99 | 32.299 ms |

The role-scoped SQL workflow rejected an unassigned seller, verification before delivery, mismatched terms on duplicate proposals, and a proposal over its queue limit. The harness checked that acceptance references the original terms hash, that job events link to the prior provenance hash, and that an over-limit quote opened an acknowledgeable inbox alert. Reopening a local database snapshot preserved the queued work. That is a local durability check, not a hosted disaster recovery SLA.

## Boundaries

These are two separate isolated flows. The negotiated queue does not charge the public x402 merchant or release escrow. Mock wallets have no keys, real balances, or wallet-enforced caps. PayAI and Base confirmations are fixtures, not transfers. External costs in this run were zero, with production cost per verified job and production p99 still unmeasured.

The public merchant can recover a lost response once a transfer is visible on-chain. If a worker dies after reserving an authorization and before broadcasting, a retry remains pending without issuing a second settlement call. No money moved in the simulation. Escalate a persistent real pending authorization rather than signing a second payment.
