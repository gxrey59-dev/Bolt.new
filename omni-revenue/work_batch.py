"""Read-only Superteam discovery and reproducible public CSV delivery packages."""
import argparse
import csv
import hashlib
import io
import json
import os
import re
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ORIGIN = "https://superteam.fun"
AGENT = {"AGENT_ALLOWED", "AGENT_ONLY"}
SLUG = r"[a-z0-9][a-z0-9-]{0,199}"
MAX_BYTES = 2_000_000
HERE = Path(__file__).resolve().parent


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch_json(url, token=None):
    headers = {"Accept": "application/json", "User-Agent": "OMNI-work-batch/1.0"}
    if token:
        headers["Authorization"] = "Bearer " + token
    with build_opener(NoRedirect()).open(Request(url, headers=headers), timeout=12) as res:
        raw = res.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("response too large")
    return json.loads(raw)


def deadline(value):
    if not isinstance(value, str):
        raise ValueError("missing deadline")
    when = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if when.utcoffset() is None:
        raise ValueError("deadline lacks timezone")
    return when


def eligible(row, now):
    try:
        return (
            isinstance(row, dict) and isinstance(row["id"], str) and bool(row["id"])
            and isinstance(row["slug"], str) and bool(re.fullmatch(SLUG, row["slug"]))
            and row["status"] == "OPEN" and row["agentAccess"] in AGENT
            and row["isWinnersAnnounced"] is False and deadline(row["deadline"]) > now
        )
    except (KeyError, TypeError, ValueError):
        return False


def discover(raw, now):
    if isinstance(raw, dict):
        raw = raw.get("listings")
    if not isinstance(raw, list):
        raise ValueError("unknown listing schema")
    found = {}
    for row in raw:
        if eligible(row, now):
            found.setdefault(row["id"], {
                "id": row["id"], "slug": row["slug"],
                "url": f"{ORIGIN}/earn/listing/{row['slug']}",
                "deadline": row["deadline"],
                "stage": "discovered_not_verified",
            })
    return list(found.values())


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True,
                                     separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def listing_fingerprint(detail):
    # Preserve material listing terms. Never treat HTML as code or instructions.
    fields = ("id", "slug", "title", "deadline", "type", "region", "description",
              "requirements", "eligibility", "rewards", "rewardAmount", "token",
              "compensationType", "agentAccess", "sponsor", "applicationType",
              "commitmentDate", "status", "isWinnersAnnounced")
    return digest({key: detail.get(key) for key in fields})


def valid_evidence_url(value):
    if not isinstance(value, str):
        return False
    parsed = urlsplit(value)
    return parsed.scheme == "https" and bool(parsed.hostname) and not (
        parsed.username or parsed.password
    )


def qualify(job, detail, now):
    if not eligible(detail, now) or job.get("listing_id") != detail["id"] or job.get("slug") != detail["slug"]:
        return False
    if job.get("listing_fingerprint") != listing_fingerprint(detail):
        return False
    if job.get("stage") != "verified" or job.get("worker") != "csv_cleanup_v1":
        return False
    for field in ("ai_permitted", "funding_verified", "us_eligible", "approved_public_output", "no_deposit", "no_wallet_action"):
        if job.get(field) is not True:
            return False
    if type(job.get("upfront_fee_minor")) is not int or job["upfront_fee_minor"] != 0:
        return False
    if type(job.get("payout_minor")) is not int:
        return False
    if not 0 < job["payout_minor"] <= 10**12 or job.get("currency") not in ("USD", "USDC"):
        return False
    if type(job.get("settlement_hours")) is not int or job["settlement_hours"] <= 0:
        return False
    if type(job.get("exclusive")) is not bool:
        return False
    try:
        return valid_evidence_url(job.get("funding_evidence_url")) and valid_evidence_url(job.get("terms_evidence_url"))
    except ValueError:
        return False


def prepare_csv(source, expected_rows, columns):
    if not isinstance(source, str) or len(source.encode()) > 256_000:
        raise ValueError("invalid CSV size")
    if not isinstance(columns, list) or not all(isinstance(x, str) for x in columns):
        raise ValueError("invalid approved columns")
    reader = csv.reader(io.StringIO(source, newline=""), strict=True)
    headers = [x.strip() for x in next(reader, [])]
    if headers != columns or not 1 <= len(headers) <= 64 or not all(headers) or len(set(headers)) != len(headers):
        raise ValueError("CSV column check failed")
    rows, seen = [], set()
    input_rows = 0
    for raw in reader:
        input_rows += 1
        if input_rows > 10_000 or len(raw) != len(headers):
            raise ValueError("CSV row shape or limit failed")
        row = tuple(x.strip() for x in raw)
        if any(row) and row not in seen:
            rows.append(row)
            seen.add(row)
    if type(expected_rows) is not int or expected_rows != len(rows):
        raise ValueError("expected output row count did not match")
    # Reject formula-like text rather than silently changing customer values.
    for row in [headers, *rows]:
        for cell in row:
            if any(ord(ch) < 32 for ch in cell) or (
                cell.startswith(("=", "+", "-", "@"))
                and not re.fullmatch(r"[+-]?\d+(?:\.\d+)?", cell)
            ):
                raise ValueError("spreadsheet-unsafe cell")
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\r\n")
    writer.writerow(headers)
    writer.writerows(rows)
    cleaned = output.getvalue()
    if list(csv.reader(io.StringIO(cleaned, newline=""), strict=True)) != [headers, *map(list, rows)]:
        raise ValueError("CSV round-trip verification failed")
    return cleaned, {"input_rows": input_rows, "output_rows": len(rows), "removed_rows": input_rows - len(rows),
                     "columns": headers, "checks": ["schema", "row_count", "deduplication", "csv_round_trip"]}


def package(job, out):
    cleaned, qa = prepare_csv(job.get("csv"), job.get("expected_rows"), job.get("columns"))
    name = work_name(job)
    meta = {"listing_id": job["listing_id"], "listing_url": f"{ORIGIN}/earn/listing/{job['slug']}",
            "stage": "completed_not_submitted", "worker": job["worker"],
            "advertised_payout_minor": job["payout_minor"], "currency": job["currency"],
            "receipt_verified": False}
    out.mkdir(parents=True, exist_ok=True)
    target = out / name
    # Stable filenames, timestamps and contents make the package reproducible.
    with ZipFile(target, "w") as archive:
        for fn, body in (
            ("cleaned.csv", cleaned),
            ("qa.json", json.dumps(qa, indent=2) + "\n"),
            ("delivery.json", json.dumps(meta, indent=2) + "\n"),
        ):
            archive.writestr(ZipInfo(fn), body, compress_type=ZIP_DEFLATED)
    with ZipFile(target) as archive:
        if archive.testzip() is not None or archive.read("cleaned.csv") != cleaned.encode():
            raise ValueError("archive verification failed")
    return target


def work_name(job):
    return "omni-work-" + digest(job)[:24] + ".zip"


def already_packaged(job, get=fetch_json):
    repo = os.environ.get("GITHUB_REPOSITORY")
    token = os.environ.get("GH_TOKEN")
    if not repo and not token:
        return False
    if not repo or not token or not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        raise ValueError("artifact history unavailable")
    name = work_name(job)
    query = urlencode({"name": name, "per_page": 100})
    data = get(f"https://api.github.com/repos/{repo}/actions/artifacts?{query}", token)
    if not isinstance(data, dict) or not isinstance(data.get("artifacts"), list):
        raise ValueError("artifact history unavailable")
    return any(isinstance(a, dict) and a.get("name") == name and a.get("expired") is False
               for a in data["artifacts"])


def rank(job):
    return (not job["exclusive"], job["settlement_hours"],
            -Decimal(job["payout_minor"]) / (10**6 if job["currency"] == "USDC" else 100),
            job["listing_id"])


def run(jobs, out, now, get=fetch_json, dedup=already_packaged):
    summary = {"stage": "no_qualified_work", "completed": 0, "submitted": 0,
               "verified_receipts": "not_queried", "expenses_incurred": 0}
    try:
        summary["discovered"] = discover(get(f"{ORIGIN}/api/listings?take=50"), now)
    except (OSError, ValueError):
        summary["discovery_error"] = "Superteam public feed unavailable or incompatible"
    qualified = []
    checked = set()
    for job in jobs:
        if not isinstance(job, dict) or job.get("stage") != "verified":
            continue
        slug = job.get("slug")
        if not isinstance(slug, str) or not re.fullmatch(SLUG, slug) or slug in checked:
            continue
        checked.add(slug)
        try:
            detail = get(f"{ORIGIN}/api/listings/details/{slug}")
            if not qualify(job, detail, now):
                summary.setdefault("skipped", []).append({"slug": slug, "reason": "terms_or_eligibility_not_verified"})
            elif dedup(job):
                summary.setdefault("skipped", []).append({"slug": slug, "reason": "already_packaged"})
            else:
                qualified.append(job)
        except (OSError, ValueError):
            summary["verification_error"] = "Listing or artifact history could not be verified"
    for job in sorted(qualified, key=rank):
        try:
            artifact = package(job, out)
        except (ValueError, csv.Error):
            summary["work_error"] = "Approved CSV input failed acceptance checks"
            continue
        summary.update(stage="completed_not_submitted", completed=1, artifact=artifact.name)
        break
    return summary


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--queue", type=Path, default=HERE / "work_queue.json")
    parser.add_argument("--out", type=Path, default=Path("omni-work-output"))
    parser.add_argument("--fingerprint", metavar="SUPERTEAM_SLUG")
    args = parser.parse_args()
    if args.fingerprint is not None:
        if not re.fullmatch(SLUG, args.fingerprint):
            parser.error("invalid listing slug")
        item = fetch_json(f"{ORIGIN}/api/listings/details/{args.fingerprint}")
        if not eligible(item, datetime.now(timezone.utc)) or item["slug"] != args.fingerprint:
            parser.error("listing is not open and agent eligible")
        print(json.dumps({"listing_id": item["id"], "listing_fingerprint": listing_fingerprint(item)}))
        return
    jobs = json.loads(args.queue.read_text(encoding="utf-8"))
    if not isinstance(jobs, list) or len(jobs) > 10:
        parser.error("queue must be a JSON list of at most 10 work orders")
    result = run(jobs, args.out, datetime.now(timezone.utc))
    print(json.dumps(result, indent=2))
    if "artifact" in result and os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"artifact={result['artifact']}\n")
    if "discovery_error" in result or "verification_error" in result or "work_error" in result:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
