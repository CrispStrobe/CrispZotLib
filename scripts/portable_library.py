"""Portable CLI libraries. Only Zotero reads or writes its database."""

import hashlib
import json
import os
import re
import tempfile
import zipfile
from collections import defaultdict, deque
from contextlib import nullcontext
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
    children = defaultdict(list)
    for row in doc["collections"]:
        if not isinstance(row.get("name"), str) or not row["name"].strip():
            raise ValueError("Missing collection name")
        parent = row.get("parent")
        children[None if parent is None else key(parent)].append(row)
    pending = deque(children[None])
    ordered = []
    while pending:
        row = pending.popleft()
        ordered.append(row)
        pending.extend(children[row["key"]])
    if len(ordered) != len(doc["collections"]):
        raise ValueError("Invalid collection hierarchy")
    doc["collections"] = ordered
    seen = {row["key"] for row in ordered}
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
    # Match the Dart reader's source identity checks. Never follow a URI.
    csl = doc.get("csl", {})
    if not isinstance(csl, dict) or not parents.issuperset(csl):
        raise ValueError("Invalid citation index")
    for ident, ref in csl.items():
        if (
            not isinstance(ref, dict)
            or not isinstance(ref.get("title"), str)
            or not isinstance(ref.get("type"), str)
            or not isinstance(ref.get("id"), str)
            or not re.fullmatch(
                r"https?://(?:www\.)?zotero\.org/(?:users/(?:local/[a-zA-Z0-9]{8}|[1-9][0-9]*)|groups/[1-9][0-9]*)/items/"
                + ident,
                ref["id"],
            )
            or ref.get("uris") != [ref["id"]]
            or "uri" in ref
        ):
            raise ValueError(f"Invalid citation identity for {ident}")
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
                    k in row for k in ("path", "sourcePath", "linkMode", "filename", "collections")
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


def _unique_object(pairs):
    result = {}
    for name, value in pairs:
        if name in result:
            raise ValueError("Duplicate JSON field in library manifest")
        result[name] = value
    return result


def unpack(bundle, data=None):
    """Stream and check every entry. Only restore supplies a destination."""
    with zipfile.ZipFile(bundle) as archive:
        entries = archive.infolist()
        names = set(archive.namelist())
        if (
            "manifest.json" not in names
            or len(names) != len(entries)
            or archive.getinfo("manifest.json").file_size > LIMIT
            or any(
                e.compress_type != zipfile.ZIP_STORED
                or e.file_size != e.compress_size
                or e.flag_bits & 1
                for e in entries
            )
        ):
            raise ValueError("Invalid library archive")
        doc = json.loads(
            archive.read("manifest.json"), object_pairs_hook=_unique_object
        )
        validate(doc)
        if names != {"manifest.json"} | {"files/" + k for k in doc["sha256"]}:
            raise ValueError("Unexpected or missing archive entries")
        for row in doc["attachments"]:
            ident = row["key"]
            if ident not in doc["sha256"]:
                continue
            output = nullcontext()
            if data is not None:
                path = stored_path(data, row)
                path.parent.mkdir(parents=True)
                output = path.open("xb")
            with output as dst, archive.open("files/" + ident) as src:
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
    verify_files(data, doc)


def verify_files(data, doc):
    for row in doc["attachments"]:
        ident = row["key"]
        if ident not in doc["sha256"]:
            continue
        path = stored_path(data, row)
        if not path.is_file():
            raise ValueError(f"Missing stored attachment {ident}")
        with path.open("rb") as src:
            if transfer(src) != doc["sha256"][ident]:
                raise ValueError(f"Stored attachment changed: {ident}")


def inspect_archive(bundle, data=None):
    doc = unpack(bundle.expanduser())
    if data is not None:
        verify_files(data, doc)
    return dict(
        report(doc),
        format=doc["format"],
        citations=len(doc.get("csl", {})),
        archiveVerified=True,
        libraryFilesChecked=data is not None,
    )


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
            actual = invoke(data, {"command": "export"})
            verify(data, doc, actual)
            before, after = doc.get("csl", {}), actual.get("csl", {})
            identities = {
                "changed": sorted(
                    k for k in before.keys() & after.keys()
                    if before[k]["id"] != after[k]["id"]
                ),
                "added": sorted(after.keys() - before.keys()),
                "missing": sorted(before.keys() - after.keys()),
            }
            target.mkdir(mode=0o700)
            try:
                data.rename(target / "data")
                (stage / ".crispzot-cli").rename(target / ".crispzot-cli")
            except OSError:
                if not data.exists():
                    (target / "data").rename(data)
                target.rmdir()
                raise
    return dict(report(doc), verified=True, citationIdentities=identities)


def compare_archives(before, after):
    """Compare verified archives by stable keys without printing library content."""
    old, new = (unpack(path.expanduser()) for path in (before, after))

    def index(doc, table):
        if table in ("sha256", "csl"):
            return doc.get(table, {})
        return {row["key"]: row for row in doc[table]}

    changes = {}
    for table in (*TABLES, "unresolved", "sha256", "csl"):
        left, right = index(old, table), index(new, table)
        changed = {}
        for ident in sorted(left.keys() & right.keys()):
            if left[ident] == right[ident]:
                continue
            if table == "sha256":
                changed[ident] = ["content"]
                continue
            a, b = left[ident], right[ident]
            fields = sorted(
                k
                for k in a.keys() | b.keys()
                if k not in a or k not in b or a[k] != b[k]
            )
            if (
                table == "records"
                and "collections" in fields
                and sorted(a["collections"]) == sorted(b["collections"])
            ):
                fields.remove("collections")
            if fields:
                changed[ident] = fields
        if changed or left.keys() != right.keys():
            changes[table] = {
                "added": sorted(right.keys() - left.keys()),
                "removed": sorted(left.keys() - right.keys()),
                "changed": changed,
            }
    return {"formats": [old["format"], new["format"]], "changes": changes}


def citations(doc):
    mapping = json.loads(Path(__file__).with_name("portable-csl.json").read_text())
    refs = []
    if not 1 <= len(doc["records"]) <= 500:
        raise ValueError("Select 1–500 sources")
    for row in doc["records"]:
        ident = row["key"]
        if ident in doc.get("csl", {}):
            refs.append(doc["csl"][ident])
            continue
        if not isinstance(row.get("title"), str) or not row["title"].strip():
            raise ValueError(f"Missing title for {ident}")
        ref = {
            "id": "crispzot-" + ident,
            "title": row["title"],
            "type": mapping["types"].get(row["itemType"], "article"),
        }
        for creator in row.get("creators") or []:
            if not isinstance(creator, dict):
                continue
            role = creator.get("creatorType")
            if role in ("author", "editor", "translator"):
                ref.setdefault(role, []).append(
                    {"literal": creator["name"]} if creator.get("name") is not None
                    else {"family": creator.get("lastName") or "",
                          "given": creator.get("firstName") or ""}
                )
        year = re.search(r"\b[0-9]{4}\b", str(row.get("date")), re.ASCII)
        if year:
            ref["issued"] = {"date-parts": [[int(year[0])]]}
        for source, field in mapping["fields"].items():
            if row.get(source) is not None:
                ref[field] = row[source]
        refs.append(ref)
    if len(json.dumps(refs, ensure_ascii=False, separators=(",", ":")).encode()) > 1048576:
        raise ValueError("Select sources within 1 MiB")
    return refs


def select_archive(bundle, output, collection, items):
    """Keep complete item families and all ancestors of retained memberships."""
    bundle = bundle.expanduser()
    doc = unpack(bundle)
    wanted = {key(k.strip().upper()) for k in items}
    group = key(collection.strip().upper()) if collection is not None else None
    doc["records"] = [
        r for r in doc["records"]
        if (group is None or group in r["collections"])
        and (not wanted or r["key"] in wanted)
    ]
    selected = {r["key"] for r in doc["records"]}
    if not selected or not wanted <= selected:
        raise ValueError("No match for the requested selection")
    if output is None:
        return citations(doc)
    keep = {k for r in doc["records"] for k in r["collections"]}
    # validate() orders parents before children.
    for row in reversed(doc["collections"]):
        if row["key"] in keep and row.get("parent"):
            keep.add(row["parent"])
    doc["collections"] = [r for r in doc["collections"] if r["key"] in keep]
    for table in ("notes", "unresolved", "attachments"):
        doc[table] = [r for r in doc[table] if r["parentItem"] in selected]
    children = {r["key"] for r in doc["attachments"]}
    doc["annotations"] = [r for r in doc["annotations"] if r["parentItem"] in children]
    for table, keys in (("sha256", children), ("csl", selected)):
        if table in doc:
            doc[table] = {k: v for k, v in doc[table].items() if k in keys}
    target = output.expanduser()
    with tempfile.NamedTemporaryFile(dir=target.parent) as temp:
        with zipfile.ZipFile(bundle) as src, zipfile.ZipFile(temp, "w") as dst:
            for ident, expected in doc["sha256"].items():
                name = "files/" + ident
                with src.open(name) as reader, dst.open(name, "w", force_zip64=True) as writer:
                    if transfer(reader, writer) != expected:
                        raise ValueError("Source changed during selection")
            payload = dict(doc)
            if doc["format"] == FORMAT:
                for field in CHILDREN:
                    del payload[field]
            manifest = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
            if len(manifest) > LIMIT:
                raise ValueError("Manifest exceeds 64 MiB")
            dst.writestr("manifest.json", manifest)
        temp.flush()
        os.link(temp.name, target)
    return report(doc)
