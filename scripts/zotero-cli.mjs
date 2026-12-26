#!/usr/bin/env node
// Node host for the same disposable XPI driver as the Python CLI.
import {
  inspect,
  compare,
  restore,
  pack,
  selectArchive,
} from "./portable-library.ts";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

export function lockLibrary(directory) {
  const library = path.resolve(directory);
  const marker = path.join(library, ".crispzot-cli");
  const data = path.join(library, "data");
  const database = path.join(data, "zotero.sqlite");
  if (
    ![library, data].every((p) => fs.lstatSync(p).isDirectory()) ||
    ![marker, database].every((p) => fs.lstatSync(p).isFile())
  )
    throw new Error("Expected an existing managed library without symlinks");
  const fd = fs.openSync(
    marker,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW,
  );
  try {
    if (fs.readFileSync(fd, "utf8") !== "CrispZotLib v1\n")
      throw new Error("Unsupported library marker");
    // flock locks the shared open file description, held until Node closes fd.
    const result = spawnSync("flock", ["-n", "3"], {
      stdio: ["ignore", "ignore", "inherit", fd],
    });
    if (result.error)
      throw new Error("Managed libraries require the flock utility");
    if (result.status !== 0)
      throw new Error("Library is in use or locking failed");
    return { data, close: () => fs.closeSync(fd) };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

export function catalogRecords(raw) {
  if (["crossref", "ncbi", "openlibrary", "citoid"].includes(raw?.source)) {
    raw = [
      {
        ...raw,
        publisher_name: raw.publisher,
        journal_title: raw.journal,
        document_type: raw.type,
        urls: raw.url ? [raw.url] : [],
      },
    ];
  }
  const records = Array.isArray(raw) ? raw : raw?.records;
  if (!Array.isArray(records) || !records.length)
    throw new Error("Expected a non-empty list of catalog records");
  for (const [index, row] of records.entries()) {
    if (typeof row?.title !== "string" || !row.title.trim())
      throw new Error("Missing title in record " + (index + 1));
    if ("itemType" in row)
      throw new Error("Expected catalog JSON, received a Zotero item");
    for (const field of ["isbn", "doi", "document_type"])
      if (row[field] != null && typeof row[field] !== "string")
        throw new Error("Invalid " + field + " in record " + (index + 1));
    for (const field of [
      "authors",
      "editors",
      "translators",
      "subjects",
      "urls",
    ])
      if (
        field in row &&
        (!Array.isArray(row[field]) ||
          row[field].some((value) => typeof value !== "string"))
      )
        throw new Error("Invalid " + field + " in record " + (index + 1));
  }
  return records;
}

function prepareWrite(command, extra, values, request) {
  if (command === "create-collection") {
    request.name = extra[0].trim();
    if (!request.name) throw new Error("A collection name is required");
  }
  if (command === "import") {
    if (values["add-existing"] && !request.collection)
      throw new Error("--add-existing requires --collection");
    if (!values.library && request.collection)
      throw new Error("--collection requires --library");
    request.deduplicate = !!values.library;
    request.dryRun = !!values["dry-run"];
    request.addExisting = !!values["add-existing"];
    request.records = catalogRecords(
      JSON.parse(fs.readFileSync(extra[0] === "-" ? 0 : extra[0], "utf8")),
    );
  }
  if (command === "attach") {
    request.key = extra[0].trim().toUpperCase();
    if (!/^[A-Z0-9]{8}$/.test(request.key))
      throw new Error("Invalid parent key");
    const file = fs.realpathSync(extra[1]);
    const rel = path.relative(fs.realpathSync(values.library), file);
    if (!fs.statSync(file).isFile() || !rel.startsWith(".." + path.sep))
      throw new Error("Choose a regular file outside the managed library");
    request.file = file;
    request.link = !!values.link;
  }
}

// Never adopt an existing directory. Publish a new library only after the
// driver returns success and the Zotero process has closed its database.
async function initialize(directory, work, parsed) {
  const target = path.resolve(directory);
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, ".crispzot-new-"));
  const data = path.join(stage, "data");
  const marker = path.join(stage, ".crispzot-cli");
  try {
    fs.mkdirSync(data, { mode: 0o700 });
    fs.writeFileSync(marker, "CrispZotLib v1\n", { flag: "wx", mode: 0o600 });
    let result;
    if (parsed.request.command === "restore") {
      const invoke = async (request) => {
        const profile = fs.mkdtempSync(path.join(work, "run-"));
        return JSON.parse(await launch(profile, data, { ...parsed, request }));
      };
      result = JSON.stringify(
        await restore(parsed.extra[0], data, invoke),
        null,
        2,
      );
    } else result = await launch(work, data, parsed);
    if (!fs.lstatSync(path.join(data, "zotero.sqlite")).isFile())
      throw new Error("Missing Zotero database");
    fs.mkdirSync(target, { mode: 0o700 });
    try {
      fs.renameSync(data, path.join(target, "data"));
      fs.renameSync(marker, path.join(target, ".crispzot-cli"));
    } catch (error) {
      if (!fs.existsSync(data)) fs.renameSync(path.join(target, "data"), data);
      fs.rmdirSync(target);
      throw error;
    }
    return result;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

export function parse(argv) {
  const global = ["library", "xpi", "zotero", "timeout", "verbose"];
  const fields = ["title", "author", "isbn", "set", "from", "until", "schema"];
  const flags = {
    select: ["collection", "item", "output", "csl"],
    verify: [],
    compare: [],
    export: ["include-linked"],
    restore: [],
    smoke: [],
    collections: [],
    "create-collection": [],
    import: ["collection", "dry-run", "add-existing"],
    attach: ["link"],
    attachments: ["key"],
    list: ["collection", "query"],
    csl: ["collection"],
    search: [
      ...fields,
      "endpoint",
      "protocol",
      "replay",
      "prefix",
      "token",
      "limit",
      "start",
      "format",
    ],
    resolve: ["format"],
  };
  const options = Object.fromEntries(
    [...global, ...Object.values(flags).flat()].map((name) => [
      name,
      {
        multiple: name === "item",
        type: [
          "csl",
          "verbose",
          "include-linked",
          "link",
          "dry-run",
          "add-existing",
        ].includes(name)
          ? "boolean"
          : "string",
      },
    ]),
  );
  const {
    values,
    positionals: [command, ...extra],
  } = parseArgs({ args: argv, allowPositionals: true, options });
  if (
    !Object.hasOwn(flags, command) ||
    extra.length !==
      (["attach", "compare"].includes(command)
        ? 2
        : [
              "select",
              "resolve",
              "import",
              "create-collection",
              "verify",
              "export",
              "restore",
            ].includes(command)
          ? 1
          : 0)
  )
    throw new Error(
      "Usage: node scripts/zotero-cli.mjs smoke | search --endpoint NAME | resolve IDENTIFIER | --library DIR list|csl|collections|attachments|create-collection NAME|import FILE|attach KEY FILE|export ZIP|restore ZIP | verify ZIP | compare BEFORE AFTER | select ZIP [--item KEY] [--collection KEY] (--output ZIP | --csl)",
    );
  if (values.library !== undefined && !values.library.trim())
    throw new Error("Missing library path");
  const managed = [
    "list",
    "csl",
    "collections",
    "attachments",
    "create-collection",
    "export",
    "restore",
    "attach",
  ].includes(command);
  if (
    !["verify", "import"].includes(command) &&
    (managed ? !values.library : values.library !== undefined)
  )
    throw new Error("Use --library only for managed libraries");
  for (const name of Object.keys(values))
    if (!global.includes(name) && !flags[command].includes(name))
      throw new Error("Unexpected --" + name);
  const request = { command };
  for (const name of ["key", "collection"]) {
    if (values[name] === undefined) continue;
    const value = values[name].trim().toUpperCase();
    if (!/^[A-Z0-9]{8}$/.test(value)) throw new Error("Invalid --" + name);
    request[name] = value;
  }
  prepareWrite(command, extra, values, request);
  if (command === "list") request.query = values.query ?? "";
  if (command === "smoke")
    request.records = JSON.parse(read("test/fixtures/parity/records.json"));
  if (command === "resolve") request.identifier = extra[0];
  if (values.format !== undefined && values.format !== "json") {
    if (!["bibtex", "ris"].includes(values.format))
      throw new Error("Choose json, bibtex or ris");
    request.format = values.format;
  }
  if (command === "search") {
    const { protocol = "sru", endpoint } = values;
    if (!endpoint || !["sru", "oai", "ixtheo"].includes(protocol))
      throw new Error("Provide --endpoint with sru, oai or ixtheo");
    if (values.replay && protocol === "ixtheo")
      throw new Error("Replay supports SRU and OAI only");
    const maxRecords = Number(values.limit ?? 10),
      startRecord = Number(values.start ?? 1);
    if (
      !Number.isInteger(maxRecords) ||
      maxRecords < 1 ||
      maxRecords > 100 ||
      !Number.isSafeInteger(startRecord) ||
      startRecord < 1
    )
      throw new Error("Use --limit 1..100 and --start >= 1");
    const params = { protocol, endpoint, maxRecords, startRecord };
    for (const name of fields) if (values[name]) params[name] = values[name];
    if (values.prefix || values.token) {
      if (protocol !== "oai")
        throw new Error("--prefix and --token require --protocol oai");
      params.metadataPrefix = values.prefix ?? null;
      params.resumptionToken = values.token ?? null;
    }
    request.params = params;
  }
  const timeout = Number(values.timeout ?? 90);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 3600)
    throw new Error("Use a timeout of 1–3600 seconds");
  return { values, request, timeout, extra };
}

async function launch(work, data, { values, request, timeout }) {
  const profile = path.join(work, "profile");
  const home = path.join(work, "home");
  const extensions = path.join(profile, "extensions");
  fs.mkdirSync(extensions, { recursive: true });
  fs.mkdirSync(home);
  if (!data) {
    data = path.join(work, "data");
    fs.mkdirSync(data);
  }
  const xpi = new AdmZip(
    values.xpi ?? path.join(root, ".scaffold/build/library-search.xpi"),
  );
  if (!xpi.getEntry("bootstrap.js"))
    throw new Error("Missing plugin bootstrap");
  let bootstrap = xpi.readAsText("bootstrap.js");
  if (values.replay) {
    const marker = "const ctx = { rootURI };";
    if (bootstrap.split(marker).length !== 2)
      throw new Error("Incompatible bootstrap for XML replay");
    fs.copyFileSync(values.replay, path.join(profile, "reply.xml"));
    bootstrap = bootstrap.replace(
      marker,
      () => marker + "\nawait " + read("scripts/cli-replay.js"),
    );
  }
  xpi.updateFile(
    "bootstrap.js",
    Buffer.from(bootstrap + "\n" + read("scripts/cli-bootstrap.js")),
  );
  xpi.writeZip(path.join(extensions, "librarysearch@example.com.xpi"));
  const prefs = JSON.parse(read("scripts/cli-prefs.json"));
  prefs["extensions.zotero.dataDir"] = data;
  fs.writeFileSync(
    path.join(profile, "user.js"),
    Object.entries(prefs)
      .map(
        ([k, v]) =>
          "user_pref(" + JSON.stringify(k) + ", " + JSON.stringify(v) + ");\n",
      )
      .join(""),
  );
  fs.writeFileSync(path.join(profile, "request.json"), JSON.stringify(request));
  const child = spawn(
    values.zotero ?? process.env.ZOTERO_BIN ?? "zotero",
    [
      "-no-remote",
      "-profile",
      profile,
      "-headless",
      ...(values.verbose ? ["-debug-text"] : []),
    ],
    {
      env: { ...process.env, HOME: home, TMPDIR: work, MOZ_HEADLESS: "1" },
      stdio: values.verbose ? ["ignore", 2, 2] : "ignore",
      detached: true,
    },
  );
  const stop = () => {
    if (child.pid)
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
  };
  const timer = setTimeout(stop, timeout * 1000);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) =>
        code === 0
          ? resolve()
          : reject(new Error("Zotero exited: " + (signal ?? code))),
      );
    });
  } finally {
    clearTimeout(timer);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
  const result = JSON.parse(
    fs.readFileSync(path.join(profile, "result.json"), "utf8"),
  );
  if (result.error) throw new Error(result.error);
  return result.output ?? JSON.stringify(result, null, 2);
}

export async function main(argv) {
  if (argv.length === 1 && ["--help", "-h"].includes(argv[0])) {
    return [
      "Use node scripts/zotero-cli.mjs or dart scripts/zotero-cli.dart with these arguments",
      "  [--zotero BIN] [--xpi FILE] [--timeout SECONDS] [--verbose]",
      "  smoke | search --endpoint NAME [--protocol sru|oai|ixtheo] | resolve IDENTIFIER",
      "  [--library DIR] import FILE [--dry-run] [--collection KEY] [--add-existing]",
      "  --library DIR list|collections|csl|attachments|create-collection NAME|attach KEY FILE",
      "  --library DIR export ZIP [--include-linked] | --library NEW_DIR restore ZIP",
      "  [--library DIR] verify ZIP | compare BEFORE AFTER",
      "  select ZIP [--item KEY]... [--collection KEY] (--output ZIP | --csl)",
      "",
    ].join("\n");
  }
  const parsed = parse(argv);
  const work = fs.mkdtempSync(path.join(tmpdir(), "crispzot-node-"));
  let lock;
  try {
    const { library } = parsed.values;
    if (parsed.request.command === "select") {
      const { output, csl, item } = parsed.values;
      if (!!output === !!csl) throw new Error("Choose --output or --csl");
      return JSON.stringify(
        await selectArchive(
          parsed.extra[0],
          output,
          parsed.request.collection,
          item,
        ),
      );
    }
    if (parsed.request.command === "compare")
      return JSON.stringify(compare(...parsed.extra), null, 2);
    if (
      parsed.request.command === "restore" &&
      fs.lstatSync(library, { throwIfNoEntry: false })
    )
      throw new Error("Restore requires a new library directory");
    if (library) {
      const { command, dryRun, collection } = parsed.request;
      if (
        (command === "restore" ||
          command === "create-collection" ||
          (command === "import" && !dryRun && !collection)) &&
        !fs.lstatSync(library, { throwIfNoEntry: false })
      ) {
        if (spawnSync("flock", ["--version"]).status !== 0)
          throw new Error("Managed libraries require the flock utility");
        return await initialize(library, work, parsed);
      }
      lock = lockLibrary(library);
    }
    if (parsed.request.command === "verify")
      return JSON.stringify(inspect(parsed.extra[0], lock?.data), null, 2);
    const output = await launch(work, lock?.data, parsed);
    if (parsed.request.command === "export")
      return JSON.stringify(
        await pack(
          lock.data,
          parsed.extra[0],
          JSON.parse(output),
          parsed.values["include-linked"],
        ),
        null,
        2,
      );
    return output;
  } finally {
    lock?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main)
  main(process.argv.slice(2))
    .then((output) => process.stdout.write(output))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
