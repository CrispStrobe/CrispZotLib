"""Offline checks for CLI library isolation."""

import copy
import json
import runpy
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import portable_library as portable

cli = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/zotero-cli.py"))
managed = cli["managed_library"]


class LibraryGuard(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.library = self.root / "library"

    def test_existing_directory_untouched(self):
        self.library.mkdir()
        database = self.library / "zotero.sqlite"
        database.write_bytes(b"untouched")
        with self.assertRaises(ValueError), managed(self.library, True):
            self.fail()
        self.assertEqual(list(self.library.iterdir()), [database])
        self.assertEqual(database.read_bytes(), b"untouched")

    def test_lock_and_reopen(self):
        with (
            managed(self.library, True) as data,
            self.assertRaisesRegex(ValueError, "in use"),
            managed(self.library, False),
        ):
            self.fail()
        with managed(self.library, False) as reopened:
            self.assertEqual(reopened, data)

    def test_missing_library_not_created_by_list(self):
        with self.assertRaises(ValueError), managed(self.library, False):
            self.fail()
        self.assertFalse(self.library.exists())

    def test_symlink_refused(self):
        with managed(self.library, True) as data:
            (data / "zotero.sqlite").symlink_to(self.root / "elsewhere")
        with self.assertRaises(ValueError), managed(self.library, True):
            self.fail()


class CatalogInput(unittest.TestCase):
    def test_resolver(self):
        (record,) = cli["import_records"](
            {
                "source": "crossref",
                "title": "Test",
                "type": "journal-article",
                "journal": "J",
                "url": "https://example.org",
            }
        )
        self.assertEqual(record["journal_title"], "J")
        self.assertEqual(record["urls"], ["https://example.org"])

    def test_bad_batch(self):
        for bad in [
            {"title": "T", "authors": "one"},
            {"title": "T", "itemType": "book"},
            {"title": "T", "isbn": 123},
        ]:
            with self.assertRaises(ValueError):
                cli["import_records"]([{"title": "good"}, bad])


class PortableLibrary(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.archive = self.root / "library.zip"
        self.target = self.root / "new"
        with managed(self.root / "source", True) as data:
            self.data = data
            self.file = data / "storage" / "BBBBBBBB" / "Text.txt"
            self.file.parent.mkdir(parents=True)
            self.file.write_bytes(b"abc")
        self.snapshot = {
            "collections": [
                {"key": "DDDDDDDD", "parent": "CCCCCCCC", "name": "Child"},
                {"key": "CCCCCCCC", "parent": None, "name": "Parent"},
            ],
            "records": [
                {"key": "AAAAAAAA", "itemType": "book", "collections": ["DDDDDDDD"]}
            ],
            "attachments": [
                {
                    "key": "BBBBBBBB",
                    "parentItem": "AAAAAAAA",
                    "itemType": "attachment",
                    "linkMode": "imported_file",
                    "filename": "Text.txt",
                }
            ],
        }

    def pack(self):
        return portable.pack(self.data, self.archive, self.snapshot)

    def test_verify_without_zotero_or_extraction(self):
        self.pack()
        command = [
            sys.executable,
            str(Path(portable.__file__).with_name("zotero-cli.py")),
            "--zotero",
            str(self.root / "missing"),
            "--xpi",
            str(self.root / "absent.xpi"),
        ]
        initial = set(self.root.iterdir())
        for library in ([], ["--library", str(self.data.parent)]):
            result = json.loads(
                subprocess.check_output(
                    [*command, *library, "verify", str(self.archive)], cwd=self.root
                )
            )
            self.assertTrue(result["archiveVerified"])
            self.assertEqual(result["libraryFilesChecked"], bool(library))
            self.assertEqual(result["files"], 1)
        self.assertEqual(set(self.root.iterdir()), initial)
        self.file.write_bytes(b"xyz")
        with self.assertRaisesRegex(ValueError, "changed: BBBBBBBB"):
            portable.inspect_archive(self.archive, self.data)
        self.file.unlink()
        with self.assertRaisesRegex(ValueError, "Missing stored"):
            portable.inspect_archive(self.archive, self.data)
        self.assertTrue(portable.inspect_archive(self.archive)["archiveVerified"])

    def test_duplicate_manifest_fields(self):
        with zipfile.ZipFile(self.archive, "w") as archive:
            archive.writestr(
                "manifest.json", '{"format":"wrong","format":"CrispZotLib/1"}'
            )
        with self.assertRaisesRegex(ValueError, "Duplicate JSON"):
            portable.inspect_archive(self.archive)

    def test_citation_identity_matches_dart(self):
        uri = "http://zotero.org/users/local/abcDEFGH/items/AAAAAAAA"
        ref = {"id": uri, "uris": [uri], "type": "book", "title": "Test"}
        self.snapshot["csl"] = {"AAAAAAAA": ref}
        for change in (
            {"uris": [uri + "x"]},
            {"uri": uri},
            {"id": uri[:-1] + "B"},
            {"id": "https://example.org/items/AAAAAAAA"},
        ):
            self.snapshot["csl"]["AAAAAAAA"] = {**ref, **change}
            with self.assertRaisesRegex(ValueError, "Invalid citation"):
                self.pack()
        self.snapshot["csl"]["AAAAAAAA"] = ref
        self.pack()
        self.assertEqual(portable.inspect_archive(self.archive)["citations"], 1)

    def test_deep_reverse_order_collections(self):
        self.snapshot["collections"] = [
            {"key": f"{n:08d}", "name": str(n), "parent": f"{n - 1:08d}" if n else None}
            for n in reversed(range(5000))
        ]
        self.snapshot["records"][0]["collections"] = ["00004999"]
        self.pack()
        rows = portable.unpack(self.archive)["collections"]
        self.assertEqual(
            [row["key"] for row in rows], [f"{n:08d}" for n in range(5000)]
        )

    def test_compare_verifies_and_reports_only_keys_and_fields(self):
        row = self.snapshot["records"][0]
        row["collections"] = ["CCCCCCCC", "DDDDDDDD"]
        self.pack()
        second = self.root / "second.zip"
        row["collections"].reverse()
        portable.pack(self.data, second, self.snapshot)
        self.assertEqual(portable.compare_archives(self.archive, second)["changes"], {})
        self.file.write_bytes(b"def")
        row.update(title="Private title", collections=[])
        third = self.root / "third.zip"
        portable.pack(self.data, third, self.snapshot)
        changes = portable.compare_archives(self.archive, third)["changes"]
        self.assertEqual(
            changes["records"]["changed"], {"AAAAAAAA": ["collections", "title"]}
        )
        self.assertEqual(changes["sha256"]["changed"], {"BBBBBBBB": ["content"]})
        self.assertNotIn("Private title", json.dumps(changes))
        third.write_bytes(b"truncated")
        with self.assertRaises(zipfile.BadZipFile):
            portable.compare_archives(self.archive, third)

    def test_roundtrip(self):
        self.pack()

        def invoke(data, request):
            if request["command"] == "restore":
                self.assertEqual(request["collections"][0]["name"], "Parent")
                self.assertEqual(
                    (data / "storage/BBBBBBBB/Text.txt").read_bytes(), b"abc"
                )
            else:
                return self.snapshot

        self.assertTrue(
            portable.restore(self.archive, self.target, managed, invoke)["verified"]
        )
        with managed(self.target, False) as data:
            self.assertEqual((data / "storage/BBBBBBBB/Text.txt").read_bytes(), b"abc")
        with self.assertRaises(ValueError):
            portable.restore(self.archive, self.target, managed, self.fail)
        with self.assertRaises(FileExistsError):
            self.pack()

    def test_external_path_omitted(self):
        row = self.snapshot["attachments"][0]
        row.update(linkMode="linked_file", sourcePath=str(self.file))
        summary = self.pack()
        self.assertEqual(summary["files"], 0)
        self.assertEqual(summary["unresolved"][0]["reason"], "external")
        self.assertNotIn(str(self.root).encode(), self.archive.read_bytes())

    def test_missing_or_symlinked_storage(self):
        self.file.unlink()
        with self.assertRaisesRegex(ValueError, "Missing stored"):
            self.pack()
        self.file.symlink_to(__file__)
        with self.assertRaisesRegex(ValueError, "symlink"):
            self.pack()
        self.assertFalse(self.archive.exists())

    def test_tampering_rejected_before_launch(self):
        self.pack()
        with zipfile.ZipFile(self.archive) as source:
            original = json.loads(source.read("manifest.json"))
        for case in (
            "checksum",
            "filename",
            "key",
            "cycle",
            "reference",
            "extra",
            "version",
        ):
            with self.subTest(case=case):
                doc = copy.deepcopy(original)
                attachment = doc["attachments"][0]
                if case == "filename":
                    attachment["filename"] = "../overwrite"
                elif case == "key":
                    attachment["key"] = "../file1"
                elif case == "reference":
                    attachment["parentItem"] = "EEEEEEEE"
                elif case == "cycle":
                    doc["collections"][0]["parent"] = "DDDDDDDD"
                elif case == "version":
                    doc["format"] = "future"
                with zipfile.ZipFile(self.archive, "w") as archive:
                    archive.writestr("manifest.json", json.dumps(doc))
                    archive.writestr(
                        "files/BBBBBBBB", b"xyz" if case == "checksum" else b"abc"
                    )
                    if case == "extra":
                        archive.writestr("../overwrite", b"x")
                with self.assertRaises(ValueError):
                    portable.restore(self.archive, self.target, managed, self.fail)
                self.assertFalse(self.target.exists())

    def test_annotation_requires_packaged_pdf(self):
        row = self.snapshot["attachments"][0]
        row.update(
            linkMode="linked_file",
            sourcePath=str(self.file),
            contentType="application/pdf",
        )
        self.snapshot["annotations"] = [
            {
                "key": "EEEEEEEE",
                "parentItem": row["key"],
                "itemType": "annotation",
                "annotationPosition": '{"pageIndex":1}',
            }
        ]
        with self.assertRaisesRegex(ValueError, "linked PDFs"):
            self.pack()
        self.assertFalse(self.archive.exists())
        result = portable.pack(self.data, self.archive, self.snapshot, True)
        self.assertEqual(result["annotations"], 1)
        with zipfile.ZipFile(self.archive) as source:
            manifest = json.loads(source.read("manifest.json"))
        self.assertEqual(manifest["format"], "CrispZotLib/2")
        manifest["notes"] = [
            {
                "key": "FFFFFFFF",
                "parentItem": row["key"],
                "itemType": "note",
                "note": "wrong parent",
            }
        ]
        with self.assertRaisesRegex(ValueError, "note parent"):
            portable.validate(manifest)

    def test_failed_readback_leaves_no_library(self):
        self.pack()

        def wrong(data, request):
            return dict(self.snapshot, records=[])

        with self.assertRaisesRegex(ValueError, "readback"):
            portable.restore(self.archive, self.target, managed, wrong)
        self.assertFalse(self.target.exists())


if __name__ == "__main__":
    unittest.main()
