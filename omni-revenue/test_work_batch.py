import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import work_batch as w

NOW = datetime(2026, 12, 2, tzinfo=timezone.utc)
DETAIL = dict(id="id-1", slug="test-csv-project", status="OPEN", agentAccess="AGENT_ALLOWED",
              deadline="2026-12-03T19:00:00Z", isWinnersAnnounced=False, description="Fixture.")
JOB = dict(stage="verified", worker="csv_cleanup_v1", ai_permitted=True, funding_verified=True,
           no_wallet_action=True, no_deposit=True, us_eligible=True, approved_public_output=True,
           payout_minor=2000, currency="USD", exclusive=True, settlement_hours=24, upfront_fee_minor=0,
           funding_evidence_url="https://example.org/funding", terms_evidence_url="https://example.org/terms",
           listing_fingerprint=w.listing_fingerprint(DETAIL), listing_id=DETAIL["id"], slug=DETAIL["slug"],
           csv="name,qty\n one , 2\none,2\n,\ntwo,3\n", columns=["name", "qty"], expected_rows=2)


def get(url):
    return [DETAIL] if "take=" in url else DETAIL


class WorkBatchTests(unittest.TestCase):
    def test_filters_expired_closed_human_and_unknown_listings(self):
        self.assertEqual(len(w.discover([DETAIL, DETAIL, {}, None, dict(DETAIL, agentAccess="HUMAN_ONLY"),
                                        dict(DETAIL, deadline="2026-12-01T00:00:00Z"),
                                        dict(DETAIL, deadline="2026-12-03T00:00:00"),
                                        dict(DETAIL, status="REVIEW"),
                                        dict(DETAIL, isWinnersAnnounced=True)], NOW)), 1)

    def test_terms_and_fee_checks(self):
        self.assertTrue(w.qualify(JOB, DETAIL, NOW))
        self.assertFalse(w.qualify(JOB, dict(DETAIL, description="Terms changed"), NOW))
        for change in (dict(upfront_fee_minor=1), dict(funding_verified=False),
                       dict(no_wallet_action=False), dict(approved_public_output=False),
                       dict(funding_evidence_url="http://example.org/funding"), dict(stage="submitted")):
            self.assertFalse(w.qualify(dict(JOB, **change), DETAIL, NOW))

    def test_csv_acceptance(self):
        data, report = w.prepare_csv(JOB["csv"], 2, JOB["columns"])
        self.assertEqual(report["removed_rows"], 2)
        self.assertEqual(data.splitlines(), ["name,qty", "one,2", "two,3"])
        with self.assertRaises(ValueError):
            w.prepare_csv(JOB["csv"], 3, JOB["columns"])
        with self.assertRaises(ValueError):
            w.prepare_csv("name,qty\none\n", 1, JOB["columns"])
        with self.assertRaisesRegex(ValueError, "unsafe"):
            w.prepare_csv("name,qty\n=1+1,2\n", 1, JOB["columns"])

    def test_cycle_builds_reproducible_bundle_but_does_not_submit(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory)
            summary = w.run([JOB], out, NOW, get, lambda _: False)
            self.assertEqual((summary["completed"], summary["submitted"]), (1, 0))
            file = out / summary["artifact"]
            original = file.read_bytes()
            with ZipFile(file) as archive:
                self.assertEqual(json.loads(archive.read("qa.json"))["output_rows"], 2)
                self.assertFalse(json.loads(archive.read("delivery.json"))["receipt_verified"])
            w.package(JOB, out)
            self.assertEqual(file.read_bytes(), original)

    def test_no_unreviewed_work_and_no_duplicate(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory)
            self.assertEqual(w.run([], out, NOW, get)["completed"], 0)
            self.assertEqual(w.run([JOB], out, NOW, get, lambda _: True)["completed"], 0)
            self.assertFalse(list(out.iterdir()))

    def test_artifact_name_matches_uploaded_name(self):
        name = w.work_name(JOB)
        with patch.dict(os.environ, {"GH_TOKEN": "fixture", "GITHUB_REPOSITORY": "test/test"}):
            def history(url, token):
                self.assertIn("name=" + name, url)
                self.assertEqual(token, "fixture")
                return {"artifacts": [{"name": name, "expired": False}]}
            self.assertTrue(w.already_packaged(JOB, history))
            self.assertFalse(w.already_packaged(JOB, lambda *a: {"artifacts": [{"name": name, "expired": True}]}))

    def test_scheduler_reports_feed_failure_separately(self):
        def offline(_):
            raise OSError
        result = w.run([], Path("."), NOW, offline)
        self.assertIn("discovery_error", result)
        self.assertEqual(result["verified_receipts"], "not_queried")

    def test_exclusive_then_faster_then_higher_payout(self):
        self.assertLess(w.rank(JOB), w.rank(dict(JOB, exclusive=False, settlement_hours=1)))
        self.assertLess(w.rank(JOB), w.rank(dict(JOB, settlement_hours=48)))
        self.assertLess(w.rank(JOB), w.rank(dict(JOB, currency="USDC", payout_minor=10_000_000)))


if __name__ == "__main__":
    unittest.main()
