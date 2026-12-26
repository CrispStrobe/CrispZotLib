"""Opt-in integration tests. Run with python3 test/live/zotero_cli_test.py."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def cli(*args):
    return subprocess.check_output(
        [sys.executable, "scripts/zotero-cli.py", *args], cwd=ROOT, text=True
    )


class RealZotero(unittest.TestCase):
    def test_write_and_read_items(self):
        data = json.loads(cli("smoke"))
        self.assertEqual(data["saved"], 15)
        self.assertEqual(data["buttons"], [1])
        self.assertEqual(data["records"][0]["numPages"], "73")
        self.assertEqual(data["records"][2]["DOI"], "10.1000/xyz123")

    def test_managed_library_reopens_and_skips_duplicates(self):
        with tempfile.TemporaryDirectory() as work:
            records = json.loads(
                (ROOT / "test/fixtures/parity/records.json").read_text()
            )
            source = Path(work) / "input.json"
            source.write_text(json.dumps([records[0], records[2], records[2]]))
            args = ["--library", str(Path(work) / "library")]
            first = json.loads(cli(*args, "import", str(source)))
            self.assertEqual(first["saved"], 2)
            self.assertEqual(len(first["skipped"]), 1)
            again = json.loads(cli(*args, "import", str(source)))
            self.assertEqual(again["saved"], 0)
            self.assertEqual(len(again["skipped"]), 3)
            found = json.loads(cli(*args, "list", "--query", "Kafka"))
            self.assertEqual(found["total"], 1)
            self.assertEqual(found["records"][0]["key"], first["records"][0]["key"])

    def test_collection_preview_and_readback(self):
        with tempfile.TemporaryDirectory() as work:
            args = ["--library", str(Path(work) / "library")]
            collection = json.loads(cli(*args, "create-collection", "Sermons"))[
                "collection"
            ]
            self.assertIn(
                collection, json.loads(cli(*args, "collections"))["collections"]
            )
            target = ["--collection", collection["key"]]
            source = Path(work) / "input.json"
            source.write_text(
                json.dumps(
                    [
                        {"title": "Selected sermons", "doi": "10.1234/sermon"},
                        {"title": "Selected sermons", "doi": "10.1234/other"},
                        {"title": "Duplicate", "doi": "10.1234/SERMON"},
                    ]
                )
            )
            batch = [*args, "import", str(source), *target]
            preview = json.loads(cli(*batch, "--dry-run"))
            self.assertEqual(preview["wouldImport"], 2)
            self.assertEqual(preview["review"][0]["row"], 2)
            self.assertEqual(len(preview["skipped"]), 1)
            saved = json.loads(cli(*batch))
            self.assertEqual(saved["saved"], 2)
            self.assertEqual(saved["review"], preview["review"])
            found = json.loads(cli(*args, "list", *target))
            self.assertEqual(found["total"], 2)
            for record in found["records"]:
                self.assertIn(collection["key"], record["collections"])

    def test_marc_to_bibtex(self):
        bib = cli(
            "search",
            "--endpoint",
            "dnb",
            "--isbn",
            "9783658310844",
            "--format",
            "bibtex",
            "--replay",
            "test/fixtures/dnb-marcxml-response.xml",
        )
        self.assertIn("Augsbach", bib)
        self.assertIn("Tourismus und Nachhaltigkeit", bib)

    def test_oai_page(self):
        page = json.loads(
            cli(
                "search",
                "--protocol",
                "oai",
                "--endpoint",
                "dnb",
                "--replay",
                "test/fixtures/dnb-oai-listrecords.xml",
            )
        )
        self.assertEqual(len(page["records"]), 50)
        self.assertTrue(page["next"])

    @unittest.skipUnless(
        os.environ.get("LIVE_PROBE") == "1", "needs direct DNB connectivity"
    )
    def test_dnb_network(self):
        page = json.loads(
            cli("search", "--endpoint", "dnb", "--title", "Kafka", "--limit", "2")
        )
        self.assertGreater(page["total"], 0)
        self.assertTrue(page["records"][0]["title"])


if __name__ == "__main__":
    unittest.main()
