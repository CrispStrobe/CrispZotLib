#!/usr/bin/env node
// Node host for the same disposable XPI driver as the Python CLI.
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
      throw new Error("Managed reads require the flock utility");
    if (result.status !== 0)
      throw new Error("Library is in use or locking failed");
    return { data, close: () => fs.closeSync(fd) };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

export function parse(argv) {
  const global = ["library", "xpi", "zotero", "timeout"];
  const fields = ["title", "author", "isbn", "set", "from", "until", "schema"];
  const flags = {
    smoke: [],
    collections: [],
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
      { type: "string" },
    ]),
  );
  const {
    values,
    positionals: [command, ...extra],
  } = parseArgs({ args: argv, allowPositionals: true, options });
  if (
    !Object.hasOwn(flags, command) ||
    extra.length !== (command === "resolve" ? 1 : 0)
  )
    throw new Error(
      "Usage: node scripts/zotero-cli.mjs smoke | search --endpoint NAME | resolve IDENTIFIER | --library DIR list|csl|collections|attachments",
    );
  const managed = ["list", "csl", "collections", "attachments"].includes(
    command,
  );
  if (managed ? !values.library : values.library !== undefined)
    throw new Error("Use --library only for managed reads");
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
  return { values, request, timeout };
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
    ["-no-remote", "-profile", profile, "-headless"],
    {
      env: { ...process.env, HOME: home, TMPDIR: work, MOZ_HEADLESS: "1" },
      stdio: "ignore",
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
  const parsed = parse(argv);
  const work = fs.mkdtempSync(path.join(tmpdir(), "crispzot-node-"));
  let lock;
  try {
    if (parsed.values.library) lock = lockLibrary(parsed.values.library);
    return await launch(work, lock?.data, parsed);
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
