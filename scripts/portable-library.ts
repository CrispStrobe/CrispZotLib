import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { createRequire } from "node:module";
import JSZip from "jszip";

const AdmZip = createRequire(import.meta.url)("adm-zip");
const limit = 256 * 1024 * 1024;
type Row = Record<string, any>;
const tables = [
  "collections",
  "records",
  "attachments",
  "notes",
  "annotations",
];
const check = (ok: unknown, reason: string) => {
  if (!ok) throw new Error(reason);
};
const object = (o: any) => o && typeof o === "object" && !Array.isArray(o);
const hash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
function key(k: string) {
  check(typeof k === "string" && /^[A-Z0-9]{8}$/.test(k), "Invalid key");
  return k;
}
function filename(name: string) {
  check(
    typeof name === "string" &&
      name.length &&
      name !== "." &&
      name !== ".." &&
      !/[\\/:\x00-\x1f]/.test(name),
    "Invalid filename",
  );
  return name;
}
function stored(data: string, r: Row) {
  const file = path.join(
    fs.realpathSync(data),
    "storage",
    key(r.key),
    filename(r.filename),
  );
  check(fs.realpathSync(file) === file, "Unexpected symlink in storage");
  return file;
}
function read(file: string, max = limit) {
  const stat = fs.statSync(file);
  check(
    stat.isFile() && stat.size <= max,
    "Invalid file or archive exceeds Node limit",
  );
  return fs.readFileSync(file);
}

function validate(doc: Row) {
  check(
    object(doc) && ["CrispZotLib/1", "CrispZotLib/2"].includes(doc.format),
    "Invalid format",
  );
  if (doc.format === "CrispZotLib/1")
    for (const k of ["notes", "annotations"]) {
      if (!(k in doc)) doc[k] = [];
      check(equal(doc[k], []), "Child items require version 2");
    }
  const used = new Set<string>();
  for (const table of [...tables, "unresolved"]) {
    const ids = table === "collections" ? new Set<string>() : used;
    check(Array.isArray(doc[table]), "Missing " + table);
    for (const row of doc[table]) {
      check(
        object(row) && !ids.has(key(row.key)),
        "Invalid or duplicate " + table,
      );
      ids.add(row.key);
    }
  }
  const children = new Map<string, Row[]>();
  for (const c of doc.collections) {
    check(
      typeof c.name === "string" && c.name.trim(),
      "Missing collection name",
    );
    const parent = c.parent == null ? "" : key(c.parent);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(c);
  }
  const ordered = children.get("") ?? [];
  for (const c of ordered)
    for (const child of children.get(c.key) ?? []) ordered.push(child);
  check(
    ordered.length === doc.collections.length,
    "Invalid collection hierarchy",
  );
  doc.collections = ordered;
  const groups = new Set(ordered.map((c) => c.key));
  const parents = new Set<string>(),
    pdfs = new Set<string>(),
    files = new Set<string>();
  for (const r of doc.records) {
    check(
      typeof r.itemType === "string" &&
        !["attachment", "annotation", "note"].includes(r.itemType) &&
        Array.isArray(r.collections) &&
        r.collections.every((k: string) => groups.has(k)) &&
        !["path", "linkMode", "filename", "parentItem"].some((k) => k in r),
      "Invalid record or membership",
    );
    parents.add(r.key);
  }
  if (!("csl" in doc)) doc.csl = {};
  check(object(doc.csl) && object(doc.sha256), "Invalid index");
  for (const k of Object.keys(doc.csl)) {
    const r = doc.csl[k];
    check(
      parents.has(k) &&
        object(r) &&
        typeof r.title === "string" &&
        typeof r.type === "string" &&
        typeof r.id === "string" &&
        /^https?:\/\/(?:www\.)?zotero\.org\/(?:users\/(?:local\/[A-Za-z0-9]{8}|[1-9]\d*)|groups\/[1-9]\d*)\/items\/[A-Z0-9]{8}$/.test(
          r.id,
        ) &&
        r.id.endsWith("/" + k) &&
        equal(r.uris, [r.id]) &&
        !("uri" in r),
      "Invalid citation identity",
    );
  }
  for (const table of ["attachments", "unresolved", "notes", "annotations"]) {
    for (const r of doc[table]) {
      check(
        (table === "annotations" ? pdfs : parents).has(r.parentItem),
        "Invalid child parent",
      );
      if (table === "unresolved") continue;
      check(
        r.itemType === table.slice(0, -1) &&
          !("path" in r) &&
          !("sourcePath" in r),
        "Invalid child",
      );
      if (table === "attachments") {
        if (r.linkMode === "linked_url") continue;
        check(
          r.linkMode === "imported_file" && filename(r.filename),
          "Invalid attachment",
        );
        files.add(r.key);
        if (r.contentType === "application/pdf") pdfs.add(r.key);
      } else {
        check(
          !["linkMode", "filename", "collections"].some((k) => k in r),
          "Invalid child fields",
        );
        check(
          table === "notes"
            ? typeof r.note === "string"
            : typeof r.annotationPosition === "string" &&
                object(JSON.parse(r.annotationPosition)),
          "Invalid child content",
        );
      }
    }
  }
  check(
    equal(files, new Set(Object.keys(doc.sha256))),
    "Invalid file inventory",
  );
}

function manifest(bytes: Buffer) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const doc = JSON.parse(text);
  // JSON.parse otherwise silently accepts duplicate keys.
  const stack: Set<string>[] = [];
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (m[0] === "{") stack.push(new Set());
    else if (m[0] === "}") stack.pop();
    else if (/^\s*:/.test(text.slice(m.index! + m[0].length))) {
      const name = JSON.parse(m[0]),
        fields = stack.at(-1)!;
      check(!fields.has(name), "Duplicate JSON field");
      fields.add(name);
    }
  }
  validate(doc);
  return doc;
}

function openArchive(
  file: string,
  destination?: string,
  files?: Map<string, Buffer>,
) {
  const zip = new AdmZip(read(file)),
    entries = zip.getEntries();
  check(entries.length <= 50001, "Too many ZIP entries");
  const names = new Set<string>();
  let remaining = limit;
  for (const e of entries) {
    const h = e.header;
    remaining -= h.size;
    check(
      !names.has(e.entryName) &&
        h.method === 0 &&
        !(h.flags & 1) &&
        h.size === h.compressedSize &&
        remaining >= 0,
      "Invalid ZIP entry",
    );
    names.add(e.entryName);
  }
  const entry = zip.getEntry("manifest.json");
  check(entry && entry.header.size <= limit / 4, "Invalid manifest");
  const doc = manifest(entry.getData());
  check(
    names.size === 1 + Object.keys(doc.sha256).length,
    "Unexpected archive entries",
  );
  for (const r of doc.attachments) {
    if (r.linkMode !== "imported_file") continue;
    const name = "files/" + r.key;
    check(names.has(name), "Missing attachment " + r.key);
    const bytes = zip.getEntry(name).getData();
    check(hash(bytes) === doc.sha256[r.key], "Checksum mismatch " + r.key);
    files?.set(r.key, bytes);
    if (destination) {
      const dir = path.join(destination, "storage", r.key);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, r.filename), bytes, {
        flag: "wx",
        mode: 0o600,
      });
    }
  }
  return doc;
}

function report(doc: Row) {
  return {
    ...Object.fromEntries(tables.map((t) => [t, doc[t].length])),
    files: Object.keys(doc.sha256).length,
    unresolved: doc.unresolved,
  };
}
function verifyFiles(doc: Row, data: string) {
  for (const r of doc.attachments)
    if (r.linkMode === "imported_file")
      check(
        hash(read(stored(data, r))) === doc.sha256[r.key],
        "Stored attachment changed: " + r.key,
      );
}
export function inspect(file: string, data?: string) {
  const doc = openArchive(file);
  if (data) verifyFiles(doc, data);
  return {
    ...report(doc),
    format: doc.format,
    citations: Object.keys(doc.csl).length,
    archiveVerified: true,
    libraryFilesChecked: !!data,
  };
}
export function compare(first: string, second: string) {
  const a = openArchive(first),
    b = openArchive(second),
    changes: Row = {};
  for (const t of [...tables, "unresolved", "sha256", "csl"]) {
    const index = (d: Row) =>
      Array.isArray(d[t])
        ? Object.fromEntries(d[t].map((r: Row) => [r.key, r]))
        : d[t];
    const l = index(a),
      r = index(b);
    const added = Object.keys(r)
        .filter((k) => !(k in l))
        .sort(),
      removed = Object.keys(l)
        .filter((k) => !(k in r))
        .sort(),
      changed: Row = {};
    for (const k of Object.keys(l).sort()) {
      if (!(k in r) || equal(l[k], r[k])) continue;
      const fields =
        t === "sha256"
          ? ["content"]
          : [...new Set([...Object.keys(l[k]), ...Object.keys(r[k])])]
              .sort()
              .filter((f) =>
                t === "records" && f === "collections"
                  ? !equal([...l[k][f]].sort(), [...r[k][f]].sort())
                  : !equal(l[k][f], r[k][f]),
              );
      if (fields.length) changed[k] = fields;
    }
    if (added.length || removed.length || Object.keys(changed).length)
      changes[t] = { added, removed, changed };
  }
  return { formats: [a.format, b.format], changes };
}

export async function pack(
  data: string,
  file: string,
  snapshot: Row,
  includeLinked: boolean,
) {
  const parent = fs.realpathSync(path.dirname(file));
  const rel = path.relative(path.dirname(fs.realpathSync(data)), parent);
  check(
    rel === ".." || rel.startsWith(".." + path.sep),
    "Export outside the library",
  );
  const zip = new JSZip();
  const doc: Row = {
    ...snapshot,
    format:
      snapshot.notes?.length || snapshot.annotations?.length
        ? "CrispZotLib/2"
        : "CrispZotLib/1",
    attachments: [],
    unresolved: [],
    sha256: {},
  };
  let remaining = limit;
  for (const item of snapshot.attachments) {
    const { sourcePath, ...r } = item;
    const id = key(r.key);
    if (r.linkMode === "linked_file") {
      if (
        !includeLinked ||
        !sourcePath ||
        !fs.statSync(sourcePath, { throwIfNoEntry: false })?.isFile()
      ) {
        doc.unresolved.push({
          key: id,
          parentItem: r.parentItem,
          filename: filename(r.filename),
          reason: sourcePath ? "external" : "missing",
        });
        continue;
      }
      r.linkMode = "imported_file";
    }
    if (r.linkMode === "imported_file") {
      const bytes = read(
        item.linkMode === "linked_file" ? sourcePath : stored(data, r),
        remaining,
      );
      remaining -= bytes.length;
      zip.file("files/" + id, bytes, { createFolders: false });
      doc.sha256[id] = hash(bytes);
    }
    doc.attachments.push(r);
  }
  validate(doc);
  return publish(doc, zip, file, remaining);
}

async function publish(doc: Row, zip: JSZip, file: string, remaining: number) {
  const parent = fs.realpathSync(path.dirname(file));
  const payload = { ...doc };
  if (doc.format === "CrispZotLib/1") {
    delete payload.notes;
    delete payload.annotations;
  }
  const json = JSON.stringify(payload);
  check(
    Buffer.byteLength(json) <= Math.min(limit / 4, remaining) &&
      Object.keys(doc.sha256).length <= 50000,
    "Archive exceeds Node limit",
  );
  zip.file("manifest.json", json);
  const bytes = await zip.generateAsync({
    type: "nodebuffer",
    compression: "STORE",
  });
  check(bytes.length <= limit, "Archive exceeds Node limit");
  const temp = fs.mkdtempSync(path.join(parent, ".crispzot-export-"));
  try {
    const output = path.join(temp, "bundle.zip");
    fs.writeFileSync(output, bytes, { mode: 0o600 });
    fs.linkSync(output, file);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return report(doc);
}

export async function restore(
  file: string,
  data: string,
  invoke: (req: Row) => Promise<Row>,
) {
  const doc = openArchive(file, data);
  await invoke({
    command: "restore",
    ...Object.fromEntries(tables.map((t) => [t, doc[t]])),
  });
  const actual = await invoke({ command: "export" });
  function canonical(rows: Row[]) {
    return rows
      .map((r) =>
        Array.isArray(r.collections)
          ? { ...r, collections: [...r.collections].sort() }
          : r,
      )
      .sort((a, b) => a.key.localeCompare(b.key));
  }
  for (const t of tables)
    check(
      equal(canonical(doc[t]), canonical(actual[t] ?? [])),
      "Readback mismatch in " + t,
    );
  verifyFiles(doc, data);
  const before = doc.csl,
    after = actual.csl ?? {};
  const citationIdentities = {
    changed: Object.keys(before)
      .filter((k) => after[k] && before[k].id !== after[k].id)
      .sort(),
    added: Object.keys(after)
      .filter((k) => !before[k])
      .sort(),
    missing: Object.keys(before)
      .filter((k) => !after[k])
      .sort(),
  };
  return { ...report(doc), verified: true, citationIdentities };
}

function citations(doc: Row) {
  const mapping = createRequire(import.meta.url)("./portable-csl.json");
  check(doc.records.length <= 500, "Select up to 500 sources");
  const refs = doc.records.map((r: Row) => {
    if (doc.csl[r.key]) return doc.csl[r.key];
    check(
      typeof r.title === "string" && r.title.trim(),
      "Missing title for " + r.key,
    );
    const ref: Row = {
      id: "crispzot-" + r.key,
      title: r.title,
      type: Object.hasOwn(mapping.types, r.itemType)
        ? mapping.types[r.itemType]
        : "article",
    };
    for (const c of r.creators ?? []) {
      if (!["author", "editor", "translator"].includes(c?.creatorType))
        continue;
      (ref[c.creatorType] ??= []).push(
        c.name != null
          ? { literal: c.name }
          : { family: c.lastName ?? "", given: c.firstName ?? "" },
      );
    }
    const year = String(r.date).match(/\b[0-9]{4}\b/);
    if (year) ref.issued = { "date-parts": [[Number(year[0])]] };
    for (const name of Object.keys(mapping.fields))
      if (r[name] != null) ref[mapping.fields[name]] = r[name];
    return ref;
  });
  check(
    Buffer.byteLength(JSON.stringify(refs)) <= 1048576,
    "Select sources within 1 MiB",
  );
  return refs;
}

export async function selectArchive(
  file: string,
  output?: string,
  group?: string,
  items: string[] = [],
) {
  const files = new Map<string, Buffer>();
  const doc = openArchive(file, undefined, output ? files : undefined);
  const wanted = new Set(items.map((k) => key(k.trim().toUpperCase())));
  doc.records = doc.records.filter(
    (r: Row) =>
      (!group || r.collections.includes(group)) &&
      (!wanted.size || wanted.has(r.key)),
  );
  const selected = new Set(doc.records.map((r: Row) => r.key));
  check(
    selected.size && [...wanted].every((k) => selected.has(k)),
    "No match for the requested selection",
  );
  if (!output) return citations(doc);
  const keep = new Set(doc.records.flatMap((r: Row) => r.collections));
  for (const c of [...doc.collections].reverse())
    if (keep.has(c.key) && c.parent) keep.add(c.parent);
  doc.collections = doc.collections.filter((r: Row) => keep.has(r.key));
  for (const t of ["notes", "unresolved", "attachments"])
    doc[t] = doc[t].filter((r: Row) => selected.has(r.parentItem));
  const children = new Set(doc.attachments.map((r: Row) => r.key));
  doc.annotations = doc.annotations.filter((r: Row) =>
    children.has(r.parentItem),
  );
  for (const k of Object.keys(doc.csl)) if (!selected.has(k)) delete doc.csl[k];
  const zip = new JSZip();
  let remaining = limit;
  for (const [k, bytes] of files) {
    if (!children.has(k)) {
      delete doc.sha256[k];
      continue;
    }
    remaining -= bytes.length;
    zip.file("files/" + k, bytes, { createFolders: false });
  }
  validate(doc);
  return publish(doc, zip, output, remaining);
}
