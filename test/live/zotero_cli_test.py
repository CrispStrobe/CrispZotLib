"""Opt-in integration tests. Run with python3 test/live/zotero_cli_test.py."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def cli(*args):
    return subprocess.check_output(
        [sys.executable, "scripts/zotero-cli.py", *args], cwd=ROOT, text=True
    )


def sample_pdf():
    """One page with selectable text, independent of external PDF tools."""
    stream = b"BT /F1 12 Tf 10 22 Td (Selected text) Tj ET"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 80] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
    ]
    pdf = b"%PDF-1.4\n"
    xref = b"xref\n0 6\n0000000000 65535 f \n"
    for number, obj in enumerate(objects, 1):
        xref += b"%010d 00000 n \n" % len(pdf)
        pdf += b"%d 0 obj\n" % number + obj + b"\nendobj\n"
    return (
        pdf
        + xref
        + b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % len(pdf)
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

    @unittest.skipUnless(
        shutil.which("node") and shutil.which("flock"), "Node and flock required"
    )
    def test_office_csl_in_both_launchers(self):
        with tempfile.TemporaryDirectory() as work:
            args = ["--library", str(Path(work) / "library")]
            collection = json.loads(cli(*args, "create-collection", "Office"))[
                "collection"
            ]["key"]
            imported = json.loads(
                cli(
                    *args,
                    "import",
                    str(ROOT / "test/fixtures/parity/records.json"),
                    "--collection",
                    collection,
                )
            )
            args.extend(["csl", "--collection", collection])
            python_refs = json.loads(cli(*args))
            node_refs = json.loads(
                subprocess.check_output(
                    ["node", "scripts/zotero-cli.mjs", *args], cwd=ROOT, text=True
                )
            )
            self.assertEqual(python_refs, node_refs)
            self.assertEqual(
                {r["id"].split("/")[-1] for r in node_refs},
                {r["key"] for r in imported["records"]},
            )
            for ref in node_refs:
                self.assertEqual(ref["uris"], [ref["id"]])
                self.assertTrue(ref["type"] and ref["title"])

    def _seed_research_archive(self, root):
        import runpy

        cli_api = runpy.run_path(str(ROOT / "scripts/zotero-cli.py"))
        source = root / "source"
        archive = root / "research.zip"
        timestamp = "2025-01-02T03:04:05Z"
        base = {
            "version": 0,
            "dateAdded": timestamp,
            "dateModified": timestamp,
            "tags": [],
            "relations": {},
        }
        record = {
            **base,
            "key": "BBBBBBBB",
            "itemType": "book",
            "title": "Sermons",
            "collections": [],
            "creators": [],
        }
        attachment = {
            **base,
            "key": "CCCCCCCC",
            "itemType": "attachment",
            "parentItem": record["key"],
            "title": "Page",
            "linkMode": "imported_file",
            "contentType": "application/pdf",
            "charset": "",
            "filename": "page.pdf",
        }
        note = {
            **base,
            "key": "DDDDDDDD",
            "itemType": "note",
            "parentItem": record["key"],
            "note": "<p>Text <em>and</em> interpretation</p>",
        }
        annotation = {
            **base,
            "key": "EEEEEEEE",
            "itemType": "annotation",
            "parentItem": attachment["key"],
            "annotationType": "highlight",
            "annotationText": "Selected text",
            "annotationComment": "Compare the other witness",
            "annotationAuthorName": "",
            "annotationColor": "#ffd400",
            "annotationPageLabel": "1",
            "annotationSortIndex": "00000|000000|00000",
            "annotationPosition": '{"pageIndex":0,"rects":[[10,20,90,35]]}',
        }
        with cli_api["managed_library"](source, True) as data:
            folder = data / "storage" / attachment["key"]
            folder.mkdir(parents=True)
            (folder / "page.pdf").write_bytes(sample_pdf())
            cli_api["launch"](
                os.environ.get("ZOTERO_BIN", "zotero"),
                ROOT / ".scaffold/build/library-search.xpi",
                {
                    "command": "restore",
                    "records": [record],
                    "collections": [],
                    "attachments": [attachment],
                    "notes": [note],
                    "annotations": [annotation],
                },
                90,
                False,
                data,
            )
        cli("--library", str(source), "export", str(archive))
        return archive, note, annotation

    @unittest.skipUnless(os.environ.get("CRISPZOT_DART_BIN"), "Native Dart host required")
    def test_cross_host_restore_identities(self):
        sys.path.insert(0, str(ROOT / "scripts"))
        self.addCleanup(sys.path.pop, 0)
        import portable_library

        hosts = [
            [os.environ["CRISPZOT_DART_BIN"]],
            [sys.executable, "scripts/zotero-cli.py"],
            ["node", "scripts/zotero-cli.mjs"],
        ]
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            previous, _, _ = self._seed_research_archive(root)
            shutil.rmtree(root / "source")
            seen = set()
            for index, host in enumerate(hosts):
                library = root / f"library-{index}"
                target = root / f"export-{index}.zip"

                def run(*args):
                    return json.loads(subprocess.check_output(
                        [*host, "--library", library, *args], cwd=ROOT, text=True
                    ))

                before = portable_library.unpack(previous)
                seen.add(before["csl"]["BBBBBBBB"]["id"])
                summary = run("restore", previous)
                self.assertTrue(summary["verified"])
                self.assertEqual(summary["citationIdentities"],
                                 {"added": [], "missing": [], "changed": ["BBBBBBBB"]})
                run("export", target)
                self.assertTrue(run("verify", target)["libraryFilesChecked"])
                after = portable_library.unpack(target)
                ref = after["csl"]["BBBBBBBB"]
                self.assertNotIn(ref["id"], seen)
                self.assertEqual(ref["uris"], [ref["id"]])
                self.assertEqual(portable_library.compare_archives(previous, target)["changes"],
                                 {"csl": {"added": [], "removed": [],
                                          "changed": {"BBBBBBBB": ["id", "uris"]}}})
                previous = target
                shutil.rmtree(library)

    def test_child_notes_and_annotations(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            archive, note, annotation = self._seed_research_archive(root)
            restored = root / "new"
            summary = json.loads(
                cli("--library", str(restored), "restore", str(archive))
            )
            self.assertTrue(summary["verified"])
            self.assertEqual((summary["notes"], summary["annotations"]), (1, 1))
            second = root / "again.zip"
            cli("--library", str(restored), "export", str(second))
            with zipfile.ZipFile(second) as bundle:
                manifest = json.loads(bundle.read("manifest.json"))
                self.assertEqual(manifest["notes"][0]["note"], note["note"])
                for field in (
                    "parentItem",
                    "key",
                    "annotationPosition",
                    "annotationText",
                    "annotationComment",
                ):
                    self.assertEqual(
                        manifest["annotations"][0][field], annotation[field]
                    )

    @unittest.skipUnless(shutil.which("node"), "Node required")
    def test_node_replays_match_python(self):
        for protocol, fixture in [
            ("sru", "dnb-marcxml-response.xml"),
            ("oai", "dnb-oai-listrecords.xml"),
        ]:
            args = [
                "search",
                "--protocol",
                protocol,
                "--endpoint",
                "dnb",
                "--replay",
                "test/fixtures/" + fixture,
            ]
            if protocol == "sru":
                args.extend(["--isbn", "9783658310844", "--format", "bibtex"])
            result = subprocess.check_output(
                ["node", "scripts/zotero-cli.mjs", *args], cwd=ROOT, text=True
            )
            if protocol == "sru":
                self.assertIn("Augsbach", result)
                self.assertEqual(result, cli(*args).rstrip("\n"))
            else:
                page = json.loads(result)
                self.assertEqual(len(page["records"]), 50)
                self.assertTrue(page["next"])
                self.assertEqual(page, json.loads(cli(*args)))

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
