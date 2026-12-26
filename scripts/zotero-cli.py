#!/usr/bin/env python3
"""Run the built plugin in a fresh headless Zotero 11 instance."""

import argparse
import json
import os
import signal
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def launch(binary, xpi, request, timeout, verbose):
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
                            + b"""
  const bytes = await IOUtils.read(PathUtils.join(PathUtils.profileDir, "reply.xml"));
  ctx.fetch = async () => new (Zotero.getMainWindow().Response)(bytes, {
    status: 200, headers: {"Content-Type": "application/xml"}
  });""",
                        )
                    content += b"\n" + driver
                archive.writestr(name, content)
        prefs = {
            "extensions.zotero.dataDir": str(root / "data"),
            "extensions.zotero.useDataDir": True,
            "extensions.zotero.httpServer.enabled": False,
            "extensions.zotero.firstRun": False,
            "extensions.zotero.firstRun2": False,
            "extensions.zotero.librarysearch.notifiedPythonTransition": True,
            "extensions.zotero.automaticScraperUpdates": False,
            "extensions.zotero.sync.autoSync": False,
            "extensions.zotero.streaming.enabled": False,
            "extensions.zotero.firstRunGuidance": False,
            "extensions.zotero.firstRun.skipFirefoxProfileAccessCheck": True,
            "extensions.update.enabled": False,
            "extensions.autoDisableScopes": 0,
        }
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zotero", default=os.environ.get("ZOTERO_BIN", "zotero"))
    parser.add_argument(
        "--xpi", type=Path, default=ROOT / ".scaffold/build/library-search.xpi"
    )
    parser.add_argument("--timeout", type=int, default=90)
    parser.add_argument("--verbose", action="store_true")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("smoke")
    commands.add_parser(
        "import", help="Import into a temporary library and return Zotero JSON"
    ).add_argument("file")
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
    request = {"command": args.command}
    if args.command == "smoke":
        request["records"] = json.loads(
            (ROOT / "test/fixtures/parity/records.json").read_text(encoding="utf-8")
        )
    elif args.command == "import":
        raw = (
            json.load(sys.stdin)
            if args.file == "-"
            else json.loads(Path(args.file).read_text(encoding="utf-8"))
        )
        records = raw.get("records") if isinstance(raw, dict) else raw
        if (
            not isinstance(records, list)
            or not records
            or not all(
                isinstance(r, dict)
                and isinstance(r.get("title"), str)
                and r["title"].strip()
                for r in records
            )
        ):
            parser.error("Expected a non-empty list of records with titles")
        request["records"] = records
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
    data = launch(args.zotero, args.xpi, request, args.timeout, args.verbose)
    print(
        data["output"]
        if "output" in data
        else json.dumps(data, ensure_ascii=False, indent=2)
    )


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as exc:
        sys.exit(str(exc))
