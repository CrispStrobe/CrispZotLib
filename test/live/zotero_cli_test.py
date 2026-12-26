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

    def test_existing_doi_membership_and_attachment_relocation(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            library = root / "library"

            def invoke(*args):
                return json.loads(cli("--library", str(library), *args))

            source = root / "records.json"
            source.write_text(
                json.dumps([{"title": "Sermon", "doi": "10.1234/sermon"}])
            )
            first = invoke("create-collection", "First")["collection"]["key"]
            item = invoke("import", str(source), "--collection", first)["records"][0][
                "key"
            ]
            second = invoke("create-collection", "Second")["collection"]["key"]
            args = ("import", str(source), "--collection", second, "--add-existing")
            self.assertEqual(invoke(*args, "--dry-run")["wouldAdd"], [item])
            self.assertEqual(invoke(*args)["addedToCollection"], [item])
            self.assertEqual(invoke(*args)["addedToCollection"], [])
            file = root / "notes.txt"
            file.write_text("Portability check")
            invoke("attach", item, str(file))
            invoke("attach", item, str(file), "--link")
            library = library.rename(root / "moved")
            file.rename(root / "moved.txt")
            audit = invoke("attachments", "--key", item)
            self.assertEqual(audit["missing"], 1)
            self.assertEqual(
                {a["mode"]: a["available"] for a in audit["attachments"]},
                {"linked": False, "stored": True},
            )
            records = invoke("list", "--collection", second)["records"]
            self.assertEqual([r["key"] for r in records], [item])
            self.assertEqual(set(records[0]["collections"]), {first, second})

    def test_portable_library(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            library = root / "source"
            archive = root / "portable.zip"

            def invoke(*args):
                return json.loads(cli("--library", str(library), *map(str, args)))

            collection = invoke("create-collection", "Quellen")["collection"]["key"]
            records = invoke(
                "import",
                ROOT / "test/fixtures/parity/records.json",
                "--collection",
                collection,
            )["records"]
            item = records[0]["key"]
            file = root / "Überlieferung.txt"
            payload = "Ein Test – δοκιμή".encode()
            file.write_bytes(payload)
            stored = invoke("attach", item, file)["attachment"]["key"]
            linked = invoke("attach", item, file, "--link")["attachment"]["key"]
            summary = invoke("export", archive, "--include-linked")
            self.assertEqual(summary["files"], 2)
            self.assertEqual(summary["unresolved"], [])
            file.unlink()
            library.rename(root / "offline")
            library = root / "restored"
            restored = invoke("restore", archive)
            self.assertTrue(restored["verified"])
            readback = invoke("list", "--collection", collection)["records"]
            self.assertEqual(
                {r["key"]: r for r in readback}, {r["key"]: r for r in records}
            )
            audit = invoke("attachments", "--key", item)
            self.assertEqual(audit["missing"], 0)
            self.assertEqual(
                {a["key"]: a["mode"] for a in audit["attachments"]},
                {stored: "stored", linked: "stored"},
            )
            for attachment in audit["attachments"]:
                self.assertEqual(
                    (
                        library
                        / "data"
                        / "storage"
                        / attachment["key"]
                        / attachment["name"]
                    ).read_bytes(),
                    payload,
                )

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
