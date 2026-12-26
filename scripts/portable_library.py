"""Portable CLI libraries. Only Zotero reads or writes its database."""

import hashlib
import json
import os
import re
import tempfile
import zipfile
from pathlib import Path

FORMAT = "CrispZotLib/1"
RESEARCH = "CrispZotLib/2"
LIMIT = 64 * 1024 * 1024
CHILDREN = ("notes", "annotations")
TABLES = ("collections", "records", "attachments", *CHILDREN)


def key(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Z0-9]{8}", value):
        raise ValueError("Invalid Zotero key")
    return value


def filename(row):
    name = row.get("filename")
    if (
        not isinstance(name, str)
        or name in ("", ".", "..")
        or re.search(r"[\\/:\x00-\x1f]", name)
    ):
        raise ValueError("Unsafe attachment filename")
    return name


def validate(doc):
    if not isinstance(doc, dict) or doc.get("format") not in (FORMAT, RESEARCH):
        raise ValueError("Unsupported library format")
    if doc["format"] == FORMAT:
        for field in CHILDREN:
            if doc.get(field, []) != []:
                raise ValueError("Child items require version 2")
            doc[field] = []
    for field in (*TABLES, "unresolved"):
        rows = doc.get(field)
        if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
            raise ValueError(f"Invalid {field}")
        if len({key(r.get("key")) for r in rows}) != len(rows):
            raise ValueError(f"Duplicate key in {field}")
    # Parents must be saved before children. Reject cycles and unknown parents.
    ordered = []
    seen = set()
    pending = doc["collections"]
    while pending:
        remaining = []
        for row in pending:
            if not isinstance(row.get("name"), str) or not row["name"].strip():
                raise ValueError("Missing collection name")
            if row.get("parent") is None or key(row["parent"]) in seen:
                ordered.append(row)
                seen.add(row["key"])
            else:
                remaining.append(row)
        if len(remaining) == len(pending):
            raise ValueError("Invalid collection hierarchy")
        pending = remaining
    doc["collections"] = ordered
    parents = set()
    for row in doc["records"]:
        if (
            not isinstance(row.get("itemType"), str)
            or row["itemType"] in ("attachment", "note", "annotation")
            or not isinstance(row.get("collections"), list)
            or any(key(k) not in seen for k in row["collections"])
            or any(k in row for k in ("path", "linkMode", "parentItem", "filename"))
        ):
            raise ValueError("Invalid record or membership")
        parents.add(row["key"])
    files = set()
    used = parents.copy()
    for row in doc["attachments"] + doc["unresolved"]:
        if key(row.get("parentItem")) not in parents or row["key"] in used:
            raise ValueError("Invalid attachment reference")
        used.add(row["key"])
    for row in doc["attachments"]:
        if (
            row.get("itemType") != "attachment"
            or "path" in row
            or "sourcePath" in row
            or row.get("linkMode") not in ("imported_file", "linked_url")
        ):
            raise ValueError("Invalid attachment mode")
        if row["linkMode"] == "imported_file":
            filename(row)
            files.add(row["key"])
    pdfs = {
        row["key"]
        for row in doc["attachments"]
        if row["key"] in files and row.get("contentType") == "application/pdf"
    }
    for field, kind, allowed in (
        ("notes", "note", parents),
        ("annotations", "annotation", pdfs),
    ):
        for row in doc[field]:
            if (
                row["key"] in used
                or row.get("itemType") != kind
                or key(row.get("parentItem")) not in allowed
                or any(
                    k in row for k in ("path", "linkMode", "filename", "collections")
                )
            ):
                raise ValueError(
                    f"Invalid {kind} parent or key. Include any linked PDFs."
                )
            if kind == "note" and not isinstance(row.get("note"), str):
                raise ValueError("Missing note text")
            if kind == "annotation":
                position = row.get("annotationPosition")
                if not isinstance(position, str) or not isinstance(
                    json.loads(position), dict
                ):
                    raise ValueError("Invalid annotation position")
            used.add(row["key"])
    hashes = doc.get("sha256")
    if not isinstance(hashes, dict) or files != hashes.keys():
        raise ValueError("Incomplete file inventory")


def transfer(source, output=None):
    digest = hashlib.sha256()
    while block := source.read(1024 * 1024):
        digest.update(block)
        if output:
            output.write(block)
    return digest.hexdigest()


def stored_path(data, row):
    path = data / "storage" / key(row["key"]) / filename(row)
    if path.resolve() != data.resolve() / path.relative_to(data):
        raise ValueError("Unexpected symlink in storage")
    return path


def report(doc):
    return {
        **{field: len(doc[field]) for field in TABLES},
        "files": len(doc["sha256"]),
        "unresolved": doc["unresolved"],
    }


def pack(data, target, snapshot, include_linked=False):
    target = target.expanduser()
    if target.resolve().is_relative_to(data.parent.resolve()):
        raise ValueError("Export outside the library")
    doc = dict(snapshot, format=FORMAT, attachments=[], unresolved=[], sha256={})
    if any(snapshot.get(k) for k in CHILDREN):
        doc["format"] = RESEARCH
        for field in CHILDREN:
            doc.setdefault(field, [])
    with tempfile.NamedTemporaryFile(dir=target.parent) as temp:
        with zipfile.ZipFile(temp, "w") as archive:
            for original in snapshot["attachments"]:
                row = original.copy()
                source = row.pop("sourcePath", None)
                ident = key(row["key"])
                if row["linkMode"] == "linked_file":
                    if not include_linked or not source or not Path(source).is_file():
                        doc["unresolved"].append(
                            {
                                "key": ident,
                                "parentItem": row["parentItem"],
                                "filename": filename(row),
                                "reason": "missing" if not source else "external",
                            }
                        )
                        continue
                    path = Path(source)
                    row["linkMode"] = "imported_file"
                elif row["linkMode"] == "imported_file":
                    path = stored_path(data, row)
                else:
                    doc["attachments"].append(row)
                    continue
                if not path.is_file():
                    raise ValueError(f"Missing stored attachment {ident}")
                with (
                    path.open("rb") as src,
                    archive.open("files/" + ident, "w", force_zip64=True) as dst,
                ):
                    doc["sha256"][ident] = transfer(src, dst)
                doc["attachments"].append(row)
            validate(doc)
            payload = doc.copy()
            if payload["format"] == FORMAT:
                for k in CHILDREN:
                    del payload[k]
            manifest = json.dumps(payload, ensure_ascii=False, indent=2).encode()
            if len(manifest) > LIMIT:
                raise ValueError("Manifest exceeds 64 MiB")
            archive.writestr("manifest.json", manifest)
        temp.flush()
        os.link(
            temp.name, target
        )  # Atomic publication without replacing a previous backup.
    return report(doc)


def unpack(bundle, data):
    with zipfile.ZipFile(bundle) as archive:
        entries = archive.infolist()
        names = set(archive.namelist())
        if (
            "manifest.json" not in names
            or len(names) != len(entries)
            or archive.getinfo("manifest.json").file_size > LIMIT
            or any(e.compress_type != zipfile.ZIP_STORED for e in entries)
        ):
            raise ValueError("Invalid library archive")
        doc = json.loads(archive.read("manifest.json"))
        validate(doc)
        if names != {"manifest.json"} | {"files/" + k for k in doc["sha256"]}:
            raise ValueError("Unexpected or missing archive entries")
        for row in doc["attachments"]:
            ident = row["key"]
            if ident not in doc["sha256"]:
                continue
            path = stored_path(data, row)
            path.parent.mkdir(parents=True)
            with archive.open("files/" + ident) as src, path.open("xb") as dst:
                if transfer(src, dst) != doc["sha256"][ident]:
                    raise ValueError(f"Checksum mismatch for {ident}")
    return doc


def verify(data, doc, actual):
    def canonical(rows):
        result = []
        for original in rows:
            row = original.copy()
            if "collections" in row:
                row["collections"] = sorted(row["collections"])
            result.append(row)
        return sorted(result, key=lambda r: r["key"])

    for field in TABLES:
        if canonical(doc[field]) != canonical(actual.get(field, [])):
            raise ValueError(f"Zotero readback mismatch in {field}")
    for row in doc["attachments"]:
        if row["key"] in doc["sha256"]:
            with stored_path(data, row).open("rb") as src:
                if transfer(src) != doc["sha256"][row["key"]]:
                    raise ValueError("Restored file changed")


def restore(bundle, target, managed, invoke):
    target = target.expanduser().absolute()
    if os.path.lexists(target):
        raise ValueError("Restore requires a new library directory")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        stage = Path(temp) / "library"
        with managed(stage, True) as data:
            doc = unpack(bundle.expanduser(), data)
            invoke(data, dict(command="restore", **{k: doc[k] for k in TABLES}))
            verify(data, doc, invoke(data, {"command": "export"}))
            target.mkdir(mode=0o700)
            try:
                data.rename(target / "data")
                (stage / ".crispzot-cli").rename(target / ".crispzot-cli")
            except OSError:
                if not data.exists():
                    (target / "data").rename(data)
                target.rmdir()
                raise
    return dict(report(doc), verified=True)
