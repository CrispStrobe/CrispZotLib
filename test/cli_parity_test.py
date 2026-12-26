"""Opt-in Linux process contract. No Zotero installation or network needed."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
HOSTS = [(sys.executable, "scripts/zotero-cli.py"),
         ("node", "scripts/zotero-cli.mjs"), ("dart", "scripts/zotero-cli.dart")]

NATIVE = ((os.environ["CRISPZOT_DART_BIN"],) if os.getenv("CRISPZOT_DART_BIN")
          else ("dart", "scripts/dart/bin/zotero.dart"))

HOSTS.append(NATIVE)

MOCK = '''#!/usr/bin/env python3
import sys, json, os, zipfile
from pathlib import Path
profile = Path(sys.argv[sys.argv.index("-profile")+1])
with zipfile.ZipFile(profile/"extensions/librarysearch@example.com.xpi") as plugin:
    assert plugin.testzip() is None
    assert b"await Zotero.uiReadyPromise" in plugin.read("bootstrap.js")
request = json.loads((profile/"request.json").read_text())
line = next(s for s in (profile/"user.js").read_text().splitlines()
            if s.startswith('user_pref("extensions.zotero.dataDir", '))
data = Path(json.loads(line.split(", ",1)[1][:-2]))
(data/"zotero.sqlite").touch()
if request.get("name") == "timeout-test":
    import time
    time.sleep(30)
saved = data/"mock.json"
if request["command"]=="restore":
    for index, group in enumerate(request["collections"]):
        if group.get("parent"):
            assert group["parent"] in {g["key"] for g in request["collections"][:index]}
    del request["command"]
    saved.write_text(json.dumps(request))
elif request["command"]=="export":
    request=json.loads(saved.read_text())
    if os.getenv("MOCK_MISMATCH"):
        request["notes"]=[]
(profile/"result.json").write_text(json.dumps({"output":json.dumps(request)} if request.get("command")=="csl" else request))
'''


class Contract(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        mock = self.root / "mock zotero"
        mock.write_text(MOCK)
        mock.chmod(0o700)
        plugin = self.root / "mock.xpi"
        with zipfile.ZipFile(plugin, "w") as archive:
            archive.writestr("bootstrap.js", "const ctx = { rootURI };")
        self.opts = ["--zotero", mock, "--xpi", plugin]

    def invoke(self, host, *args, fail=False, mismatch=False):
        result = subprocess.run([*host, *self.opts, *args], cwd=ROOT, timeout=20,
                                env=dict(os.environ, MOCK_MISMATCH="1" if mismatch else ""),
                                capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, not fail, (host, args, result.returncode, result.stderr[:500]))
        if not fail:
            return json.loads(result.stdout)

    def fixture(self, name, content=b"pdf", corrupt=False):
        target = self.root / name
        doc = dict(format="CrispZotLib/2", unresolved=[],
                   collections=[dict(key="CHILD123", name="Child", parent="GROUP123"),
                                dict(key="GROUP123", name="Parent", parent=None)],
                   records=[dict(key="BOOK1234", itemType="book", title="كتاب",
                                 collections=["CHILD123", "GROUP123"])],
                   notes=[dict(key="NOTE1234", itemType="note", parentItem="BOOK1234",
                               note="<p>Text</p>")],
                   attachments=[dict(key="FILE1234", itemType="attachment",
                                     filename="text.pdf", parentItem="BOOK1234",
                                     linkMode="imported_file", contentType="application/pdf")],
                   annotations=[dict(key="MARK1234", itemType="annotation",
                                     parentItem="FILE1234", annotationPosition='{"pageIndex":1}')],
                   sha256={"FILE1234": hashlib.sha256(content).hexdigest()})
        with zipfile.ZipFile(target, "w") as z:
            z.writestr("manifest.json", json.dumps(doc))
            z.writestr("files/FILE1234", b"broken" if corrupt else content)
        return target

    def test_roundtrip(self):
        original = self.fixture("original.zip")
        bad = self.fixture("bad.zip", corrupt=True)
        changed = self.fixture("changed.zip", b"other")
        expected = self.invoke(HOSTS[0], "verify", original)
        for host in HOSTS:
            with self.subTest(host=host):
                self.invoke(host, "verify", bad, fail=True)
                self.assertEqual(self.invoke(host, "verify", original), expected)
                diff = self.invoke(host, "compare", original, changed)
                self.assertEqual(diff["changes"], {"sha256": {
                    "added": [], "removed": [], "changed": {"FILE1234": ["content"]}}})
                library = self.root / f"host-{HOSTS.index(host)}"
                args = ["--library", library]
                self.invoke(host, *args, "restore", original, mismatch=True, fail=True)
                self.assertFalse(library.exists())
                self.assertTrue(self.invoke(host, *args, "restore", original)["verified"])
                self.invoke(host, *args, "restore", original, fail=True)
                self.assertTrue(self.invoke(host, *args, "verify", original)["libraryFilesChecked"])
                output = library.with_suffix(".zip")
                self.invoke(host, *args, "export", output)
                self.invoke(host, *args, "export", output, fail=True)
                self.assertEqual(self.invoke(HOSTS[0], "compare", original, output)["changes"], {})
                (library/"data/storage/FILE1234/text.pdf").write_bytes(b"edited")
                self.invoke(host, *args, "verify", original, fail=True)

    def test_missing_citation_does_not_hide_a_successful_restore(self):
        # The mock stores native records but does not regenerate CSL.
        with zipfile.ZipFile(self.fixture("source.zip")) as bundle:
            doc = json.loads(bundle.read("manifest.json"))
        uri = "http://zotero.org/users/local/abcDEFGH/items/BOOK1234"
        doc["csl"] = {"BOOK1234": {
            "id": uri, "uris": [uri], "type": "book", "title": "كتاب"
        }}
        archive = self.root / "source-csl.zip"
        with zipfile.ZipFile(archive, "w") as bundle:
            bundle.writestr("manifest.json", json.dumps(doc))
            bundle.writestr("files/FILE1234", b"pdf")
        for index, host in enumerate(HOSTS):
            with self.subTest(host=host):
                result = self.invoke(host, "--library", self.root / str(index),
                                     "restore", archive)
                self.assertTrue(result["verified"])
                self.assertEqual(result["citationIdentities"], {
                    "changed": [], "added": [], "missing": ["BOOK1234"]
                })
                self.assertNotIn(uri, json.dumps(result))

    def test_cross_host_restore_chain(self):
        original = current = self.fixture("start.zip", b"\x00PDF\xff")
        for index, host in enumerate(HOSTS):
            library = self.root / f"hop-{index}"
            args = ["--library", library]
            self.assertTrue(self.invoke(host, *args, "restore", current)["verified"])
            current = library.with_suffix(".zip")
            self.invoke(host, *args, "export", current)
            self.assertEqual(self.invoke(NATIVE, "compare", original, current)["changes"], {})
        self.assertTrue(self.invoke(HOSTS[0], "--library", self.root / "last",
                                    "restore", current)["verified"])

    def test_native_rejects_unsafe_restore(self):
        source = self.fixture("source.zip")
        with zipfile.ZipFile(source) as bundle:
            doc = json.loads(bundle.read("manifest.json"))
        for index, name in enumerate(["../outside", "/absolute", "sub\\file", ".."]):
            doc["attachments"][0]["filename"] = name
            bad = self.root / f"bad-{index}.zip"
            with zipfile.ZipFile(bad, "w") as archive:
                archive.writestr("manifest.json", json.dumps(doc))
                archive.writestr("files/FILE1234", b"pdf")
            target = self.root / "invalid"
            self.invoke(NATIVE, "--library", target, "restore", bad, fail=True)
            self.assertFalse(target.exists())
            self.assertFalse(list(self.root.glob(".crispzot-new-*")))

    def test_offline_selection(self):
        full = self.fixture("all.zip")
        for host in HOSTS:
            with self.subTest(host=host):
                target = self.root / f"host-{HOSTS.index(host)}-selection.zip"
                args = ["select", full, "--item", "book1234", "--collection", "child123"]
                self.assertEqual(self.invoke(host, *args, "--csl"), [
                    {"id": "crispzot-BOOK1234", "title": "كتاب", "type": "book"}
                ])
                self.invoke(host, *args, "--item", "MISSING1", "--output", target, fail=True)
                self.assertFalse(target.exists())
                self.invoke(host, *args, "--output", target)
                self.invoke(host, *args, "--output", target, fail=True)
                self.assertEqual(self.invoke(HOSTS[0], "compare", full, target)["changes"], {})

    def test_linked_files(self):
        external = self.root / "external.pdf"
        external.write_bytes(b"linked PDF")
        for host in HOSTS:
            with self.subTest(host=host):
                library = self.root / f"host-{HOSTS.index(host)}"
                args = ["--library", library]
                self.invoke(host, *args, "create-collection", "First")
                snapshot = dict(
                    records=[dict(key="BOOK1234", itemType="book", collections=[])],
                    collections=[], notes=[], annotations=[], csl={},
                    attachments=[dict(key="FILE1234", itemType="attachment",
                                      parentItem="BOOK1234", linkMode="linked_file",
                                      filename=external.name, sourcePath=str(external))],
                )
                (library/"data/mock.json").write_text(json.dumps(snapshot))
                for include in (False, True):
                    path = library.with_suffix(f".{include}.zip")
                    flags = ["--include-linked"] if include else []
                    self.invoke(host, *args, "export", path, *flags)
                    check = self.invoke(HOSTS[0], "verify", path)
                    self.assertEqual(check["format"], "CrispZotLib/1")
                    self.assertEqual(check["files"], int(include))
                    self.assertEqual(len(check["unresolved"]), int(not include))
                    with zipfile.ZipFile(path) as archive:
                        self.assertNotIn(str(external).encode(), archive.read("manifest.json"))
                        if include:
                            self.assertEqual(archive.read("files/FILE1234"), external.read_bytes())

    def test_native_lifecycle(self):
        import fcntl

        library = self.root / "Dart library"
        args = ["--library", library]
        self.invoke(NATIVE, "--timeout", "1", *args, "create-collection",
                    "timeout-test", fail=True)
        self.assertFalse(library.exists())
        self.assertFalse(list(self.root.glob(".crispzot-new-*")))
        self.invoke(NATIVE, *args, "create-collection", "First")
        with (library / ".crispzot-cli").open() as marker:
            fcntl.flock(marker, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.invoke(NATIVE, *args, "list", fail=True)
        self.assertEqual(self.invoke(NATIVE, *args, "list"),
                         self.invoke(HOSTS[0], *args, "list"))
        self.invoke(NATIVE, *args, "attach", "BOOK1234",
                    library/"data/zotero.sqlite", fail=True)

    def test_driver_requests(self):
        library = self.root / "library"
        self.invoke(HOSTS[0], "--library", library, "create-collection", "First")
        for args in [
            ["smoke"], ["resolve", "10.1234/abc", "--format", "ris"],
            ["search", "--endpoint", "dnb", "--title", "Café"],
            ["search", "--protocol", "oai", "--endpoint", "dnb",
             "--prefix", "oai_dc", "--replay", "test/fixtures/dnb-oai-listrecords.xml"],
            ["import", "test/fixtures/parity/records.json"],
            *[["--library", library, *cmd] for cmd in [
                ["create-collection", "研究"], ["collections"], ["list", "--query", "Kafka"],
                ["csl", "--collection", "child123"], ["attachments", "--key", "book1234"],
                ["attach", "book1234", "README.md", "--link"],
                ["import", "test/fixtures/parity/records.json", "--collection",
                 "child123", "--add-existing", "--dry-run"]]]]:
            with self.subTest(args=args):
                expected = self.invoke(HOSTS[0], *args)
                for host in HOSTS[1:]:
                    self.assertEqual(self.invoke(host, *args), expected)


if __name__ == "__main__":
    unittest.main()
