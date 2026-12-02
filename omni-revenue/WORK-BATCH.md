# OMNI paid-work batch

The existing hourly workflow checks the public Superteam listing feed and can build
one completed CSV cleanup package per run. Discovery is not funding verification.
The official listing detail is rechecked immediately before a reviewed work order
can run. The worker uses Python's standard library and does not run client code,
register agents, submit work, call paid APIs, sign transactions, or move funds.

## Run

```sh
python3 -m unittest discover -s omni-revenue -p test_work_batch.py -v
python3 omni-revenue/work_batch.py
```

The queue starts empty. Add work only when a real offer specifically calls for
the supported CSV transformations and you have independently confirmed funding,
explicit AI permission, U.S. eligibility, no fees or deposits, no wallet action
for the work, payout, and settlement timing. A live listing showing a prize
is not proof of funding or an award. Include evidence URLs. Do not paste secrets,
client-owned datasets, private contracts, or PII into GitHub. Both this repository
and workflow outputs must be treated as public. Use an untracked local queue for
private work, with the same verification checks.

Obtain the listing identity and fingerprint using
`python3 omni-revenue/work_batch.py --fingerprint LISTING_SLUG`.
A changed fingerprint needs fresh terms review.

Queue entry fields (no example is enabled in production):

| Field | Value |
| --- | --- |
| stage, worker | `verified`, `csv_cleanup_v1` |
| listing_id, slug, listing_fingerprint | Exact verified Superteam listing identity |
| ai_permitted, funding_verified, us_eligible | True only after checking each condition |
| approved_public_output, no_deposit, no_wallet_action | True only if confirmed |
| funding_evidence_url, terms_evidence_url | HTTPS references |
| upfront_fee_minor | Integer 0 |
| currency, payout_minor | USD cents or USDC millionths, positive integer |
| exclusive, settlement_hours | Boolean and positive integer |
| csv, columns, expected_rows | Approved source text, output header list and expected number of data rows |

The worker trims cells, removes blank and duplicate rows, validates the requested
schema and row count, rejects spreadsheet formulas, and produces a verified ZIP
with cleaned CSV, QA results and delivery metadata. It prioritizes exclusive work,
then faster settlement, then larger nominal payout. It does not convert tokens or
estimate acceptance probability. GitHub checks for an existing unexpired artifact
for the same reviewed order. Move the queue entry out of `verified` when delivered
or abandoned for deduplication beyond the seven-day artifact window.

The delivery metadata says `completed_not_submitted`. Open the listing URL, check
the scope again, and attach or link the ZIP through the sponsor's authorized
submission process. This batch does not read or modify the separate earnings
ledger. Do not count a completed package, listed reward, or accepted submission
as received money.
