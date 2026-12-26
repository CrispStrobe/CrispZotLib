#!/usr/bin/env python3
"""Run the built plugin in a fresh headless Zotero 11 instance."""

import argparse
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import zipfile
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def managed_library(directory, create):
    """Lock a CLI-owned library. Never adopt a pre-existing user directory."""
    if directory is None:
        yield None
        return
    if os.name != "posix":
        raise ValueError("Managed libraries require POSIX file locking")
    import fcntl

    path = directory.expanduser().absolute()
    marker = path / ".crispzot-cli"
    data = path / "data"
    if create and not path.exists():
        path.mkdir(mode=0o700, parents=True)
        data.mkdir(mode=0o700)
        with marker.open("x") as handle:
            handle.write("CrispZotLib v1\n")
    if (
        path.is_symlink()
        or marker.is_symlink()
        or not marker.is_file()
        or data.is_symlink()
        or not data.is_dir()
        or (data / "zotero.sqlite").is_symlink()
    ):
        raise ValueError(
            "Expected a CLI-managed library. Use a new directory for the first import."
        )
    with marker.open() as handle:
        if handle.read() != "CrispZotLib v1\n":
            raise ValueError("Unsupported library marker")
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise ValueError("Library is in use") from exc
        yield data


def launch(binary, xpi, request, timeout, verbose, data_dir=None):
    with tempfile.TemporaryDirectory(prefix="crispzot-") as work:
        root = Path(work)
        profile = root / "profile"
        extensions = profile / "extensions"
        extensions.mkdir(parents=True)
        for folder in ("home", "data"):
            (root / folder).mkdir()
        # Add only the fixed CLI driver to a disposable copy. The compiled
        # plugin and the production XPI remain unchanged.
        replay = request.pop("replay", None)
        if replay:
            (profile / "reply.xml").write_bytes(Path(replay).read_bytes())
        driver = (ROOT / "scripts/cli-bootstrap.js").read_bytes()
        with (
            zipfile.ZipFile(xpi) as source,
            zipfile.ZipFile(
                extensions / "librarysearch@example.com.xpi", "w", zipfile.ZIP_DEFLATED
            ) as archive,
        ):
            for name in source.namelist():
                content = source.read(name)
                if name == "bootstrap.js":
                    if replay:
                        marker = b"const ctx = { rootURI };"
                        if content.count(marker) != 1:
                            raise ValueError("Incompatible bootstrap for XML replay")
                        content = content.replace(
                            marker,
                            marker
                            + b"\nawait "
                            + (ROOT / "scripts/cli-replay.js").read_bytes(),
                        )
                    content += b"\n" + driver
                archive.writestr(name, content)
        prefs = json.loads((ROOT / "scripts/cli-prefs.json").read_text())
        prefs["extensions.zotero.dataDir"] = str(data_dir or root / "data")
        (profile / "user.js").write_text(
            "".join(
                f"user_pref({json.dumps(k)}, {json.dumps(v)});\n"
                for k, v in prefs.items()
            )
        )
        (profile / "request.json").write_text(json.dumps(request))
        env = dict(
            os.environ, HOME=str(root / "home"), TMPDIR=str(root), MOZ_HEADLESS="1"
        )
        cmd = [
            binary,
            "-no-remote",
            "-profile",
            str(profile),
            "-headless",
            "-debug-text",
        ]
        with (root / "log").open("wb") as log:
            process = subprocess.Popen(
                cmd,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            try:
                status = process.wait(timeout)
            except BaseException:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
                raise
            finally:
                if verbose:
                    sys.stderr.write((root / "log").read_text(errors="replace"))
        result = profile / "result.json"
        if status or not result.exists():
            raise RuntimeError(
                f"Zotero exited ({status}) without completing. Retry with --verbose."
            )
        data = json.loads(result.read_text(encoding="utf-8"))
        if "error" in data:
            raise RuntimeError(data["error"] + "\n" + data.get("stack", ""))
        return data


def import_records(raw):
    """Accept normalized search results and CrispLibCat resolver output."""
    if isinstance(raw, dict) and raw.get("source") in (
        "crossref",
        "ncbi",
        "openlibrary",
        "citoid",
    ):
        raw = [
            dict(
                raw,
                publisher_name=raw.get("publisher"),
                journal_title=raw.get("journal"),
                document_type=raw.get("type"),
                urls=[raw["url"]] if raw.get("url") else [],
            )
        ]
    records = raw.get("records") if isinstance(raw, dict) else raw
    if not isinstance(records, list) or not records:
        raise ValueError("Expected a non-empty list of catalog records")
    for index, record in enumerate(records, 1):
        if (
            not isinstance(record, dict)
            or not isinstance(record.get("title"), str)
            or not record["title"].strip()
        ):
            raise ValueError(f"Missing title in record {index}")
        if "itemType" in record:
            raise ValueError("Use catalog JSON, not exported Zotero items")
        for field in ("isbn", "doi", "document_type"):
            if record.get(field) is not None and not isinstance(record[field], str):
                raise ValueError(f"Invalid {field} in record {index}")
        for field in ("authors", "editors", "translators", "subjects", "urls"):
            values = record.get(field, [])
            if not isinstance(values, list) or not all(
                isinstance(value, str) for value in values
            ):
                raise ValueError(f"Invalid {field} in record {index}")
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zotero", default=os.environ.get("ZOTERO_BIN", "zotero"))
    parser.add_argument(
        "--xpi", type=Path, default=ROOT / ".scaffold/build/library-search.xpi"
    )
    parser.add_argument("--timeout", type=int, default=90)
    parser.add_argument("--verbose", action="store_true")
    parser.add_argument(
        "--library",
        type=Path,
        help="Use a dedicated persistent CLI library for import or list",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("smoke")
    selection = commands.add_parser("select", help="Extract a verified subset or CSL offline")
    selection.add_argument("archive", type=Path)
    selection.add_argument("--collection")
    selection.add_argument("--item", action="append", default=[])
    mode = selection.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--csl", action="store_true")
    listing = commands.add_parser("list", help="Read saved items in Zotero JSON")
    listing.add_argument(
        "--query", default="", help="Filter by title, creator, DOI or ISBN"
    )
    commands.add_parser(
        "verify", help="Verify ZIP and optional managed files offline"
    ).add_argument("archive", type=Path)
    compare = commands.add_parser(
        "compare", help="Compare two verified archives offline"
    )
    compare.add_argument("before", type=Path)
    compare.add_argument("after", type=Path)
    exporter = commands.add_parser("export", help="Pack a portable managed library")
    exporter.add_argument("archive", type=Path)
    exporter.add_argument(
        "--include-linked",
        action="store_true",
        help="Store copies of accessible linked files",
    )
    commands.add_parser(
        "restore", help="Restore into a new managed library"
    ).add_argument("archive", type=Path)
    commands.add_parser("collections")
    attach = commands.add_parser("attach", help="Copy a local file into a managed item")
    attach.add_argument("key")
    attach.add_argument("file", type=Path)
    attach.add_argument(
        "--link",
        action="store_true",
        help="Link the original path instead of storing a copy",
    )
    audit = commands.add_parser("attachments", help="Check attachment availability")
    audit.add_argument("--key", help="Restrict to a parent item key")
    commands.add_parser("create-collection").add_argument("name")
    importer = commands.add_parser(
        "import", help="Import catalog records and return Zotero JSON"
    )
    importer.add_argument("file")
    importer.add_argument(
        "--add-existing",
        action="store_true",
        help="Add unique existing DOI matches to the selected collection",
    )
    importer.add_argument(
        "--dry-run",
        action="store_true",
        help="Report duplicates and title matches without saving items",
    )
    csl = commands.add_parser("csl", help="Export CrispOffice CSL JSON")
    for cmd in (listing, importer, csl):
        cmd.add_argument("--collection", help="Stable Zotero collection key")
    resolve = commands.add_parser("resolve")
    resolve.add_argument("identifier")
    search = commands.add_parser("search")
    search.add_argument("--protocol", choices=["sru", "oai", "ixtheo"], default="sru")
    search.add_argument("--endpoint", required=True)
    for command in [resolve, search]:
        command.add_argument(
            "--format", choices=["json", "bibtex", "ris"], default="json"
        )
    search.add_argument(
        "--token", help="Resume OAI harvesting with a previous next token"
    )
    search.add_argument("--prefix", help="OAI metadata prefix")
    for field in ("title", "author", "isbn", "set", "from", "until", "schema"):
        search.add_argument("--" + field)
    search.add_argument(
        "--replay",
        help="Substitute a captured SRU/OAI XML response for the catalog request",
    )
    search.add_argument("--limit", type=int, default=10)
    search.add_argument("--start", type=int, default=1)
    args = parser.parse_args()
    if not 1 <= args.timeout <= 3600:
        parser.error("Use a timeout of 1–3600 seconds")
    if args.command == "select":
        if args.library:
            parser.error("select operates on archives without --library")
        import portable_library

        result = portable_library.select_archive(
            args.archive, args.output, args.collection, args.item
        )
        print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
        return
    if args.command == "compare":
        if args.library:
            parser.error("compare accepts two ZIP files without --library")
        import portable_library

        print(
            json.dumps(
                portable_library.compare_archives(args.before, args.after), indent=2
            )
        )
        return
    if args.command == "verify":
        import portable_library

        with managed_library(args.library, False) as directory:
            result = portable_library.inspect_archive(args.archive, directory)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    request = {"command": args.command}
    managed_commands = (
        "list",
        "csl",
        "restore",
        "export",
        "collections",
        "create-collection",
        "attach",
        "attachments",
    )
    if args.library and args.command not in (*managed_commands, "import"):
        parser.error("--library is only valid for library commands")
    if args.command in managed_commands and not args.library:
        parser.error("This command requires --library")
    if args.command in ("export", "restore"):
        import portable_library

        def invoke(directory, command):
            return launch(
                args.zotero, args.xpi, command, args.timeout, args.verbose, directory
            )

        if args.command == "restore":
            result = portable_library.restore(
                args.archive, args.library, managed_library, invoke
            )
        else:
            with managed_library(args.library, False) as directory:
                result = portable_library.pack(
                    directory,
                    args.archive,
                    invoke(directory, request),
                    args.include_linked,
                )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    if getattr(args, "collection", None) is not None:
        key = args.collection.strip().upper()
        if not args.library or not re.fullmatch(r"[A-Z0-9]{8}", key):
            parser.error("--collection requires --library and an eight-character key")
        request["collection"] = key
    if args.command in ("attach", "attachments"):
        if args.key is not None:
            request["key"] = args.key.strip().upper()
            if not re.fullmatch(r"[A-Z0-9]{8}", request["key"]):
                parser.error("Invalid item key")
        if args.command == "attach":
            path = args.file.expanduser().resolve(strict=True)
            if not path.is_file() or path.is_relative_to(args.library.resolve()):
                parser.error("Choose a regular file outside the managed library")
            request.update(file=str(path), link=args.link)
    elif args.command == "create-collection":
        request["name"] = args.name.strip()
        if not request["name"]:
            parser.error("A collection name is required")
    elif args.command in ("collections", "csl"):
        pass
    elif args.command == "list":
        request["query"] = args.query
    elif args.command == "smoke":
        request["records"] = json.loads(
            (ROOT / "test/fixtures/parity/records.json").read_text(encoding="utf-8")
        )
    elif args.command == "import":
        if args.add_existing and not args.collection:
            parser.error("--add-existing requires --collection")
        request["addExisting"] = args.add_existing
        raw = (
            json.load(sys.stdin)
            if args.file == "-"
            else json.loads(Path(args.file).read_text(encoding="utf-8"))
        )
        request["records"] = import_records(raw)
        request["deduplicate"] = bool(args.library)
        request["dryRun"] = args.dry_run
    elif args.command == "resolve":
        request["identifier"] = args.identifier
    else:
        if not 1 <= args.limit <= 100 or args.start < 1:
            parser.error("Use --limit 1..100 and --start >= 1")
        if args.replay:
            if args.protocol == "ixtheo":
                parser.error("Replay supports SRU and OAI only")
            request["replay"] = args.replay
        request["params"] = {
            k: v
            for k, v in vars(args).items()
            if k
            in (
                "protocol",
                "endpoint",
                "title",
                "author",
                "isbn",
                "set",
                "from",
                "until",
                "schema",
            )
            and v
        }
        request["params"].update(maxRecords=args.limit, startRecord=args.start)
        if args.prefix or args.token:
            if args.protocol != "oai":
                parser.error("--prefix and --token require --protocol oai")
            request["params"].update(
                metadataPrefix=args.prefix, resumptionToken=args.token
            )
    if getattr(args, "format", "json") != "json":
        request["format"] = args.format
    with managed_library(
        args.library,
        args.command == "create-collection"
        or (args.command == "import" and not args.dry_run and not args.collection),
    ) as directory:
        data = launch(
            args.zotero, args.xpi, request, args.timeout, args.verbose, directory
        )
    if args.command == "csl":
        sys.stdout.write(data["output"])
        return
    print(
        data["output"]
        if "output" in data
        else json.dumps(data, ensure_ascii=False, indent=2)
    )


if __name__ == "__main__":
    try:
        main()
    except (
        OSError,
        ValueError,
        RuntimeError,
        zipfile.BadZipFile,
        subprocess.TimeoutExpired,
    ) as exc:
        sys.exit(str(exc))
