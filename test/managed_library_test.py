"""Offline checks for CLI library isolation."""

import runpy
import tempfile
import unittest
from pathlib import Path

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


if __name__ == "__main__":
    unittest.main()
