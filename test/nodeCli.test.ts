import AdmZip from "adm-zip";
import { expect, it } from "vitest";
import {
  mkdtempSync,
  existsSync,
  realpathSync,
  readdirSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  parse,
  lockLibrary,
  main,
  catalogRecords,
} from "../scripts/zotero-cli.mjs";

it("scopes managed requests and rejects incompatible options", () => {
  expect(
    parse(["--library", "db", "csl", "--collection", "abcdefgh"]).request,
  ).toEqual({ command: "csl", collection: "ABCDEFGH" });
  expect(() => parse(["list"])).toThrow(/library/);
  expect(() => parse(["--library", "db", "smoke"])).toThrow(/library/);
  expect(() => parse(["--library", "db", "csl", "--query", "title"])).toThrow(
    /query/,
  );
  expect(() => parse(["--library", "db", "restore"])).toThrow(/Usage/);
});

it.skipIf(process.platform !== "linux")(
  "holds the same kernel lock as the Python launcher",
  () => {
    const root = mkdtempSync(join(tmpdir(), "zotero-lock-"));
    try {
      const marker = join(root, ".crispzot-cli");
      writeFileSync(marker, "CrispZotLib v1\n");
      mkdirSync(join(root, "data"));
      const db = join(root, "data", "zotero.sqlite");
      writeFileSync(db, "");
      const check = () =>
        spawnSync("python3", [
          "-c",
          "import sys,fcntl; f=open(sys.argv[1]); fcntl.flock(f,fcntl.LOCK_EX | fcntl.LOCK_NB)",
          marker,
        ]).status;
      const lock = lockLibrary(root);
      try {
        expect(check()).toBe(1);
        expect(() => lockLibrary(root)).toThrow(/in use/);
      } finally {
        lock.close();
      }
      expect(check()).toBe(0);
      rmSync(db);
      symlinkSync(marker, db);
      expect(() => lockLibrary(root)).toThrow(/symlinks/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

it("forwards normalized catalog paging and export options", () => {
  expect(
    parse([
      "search",
      "--endpoint",
      "dnb",
      "--protocol",
      "oai",
      "--token",
      "resume",
      "--format",
      "ris",
    ]).request,
  ).toEqual({
    command: "search",
    params: {
      endpoint: "dnb",
      protocol: "oai",
      maxRecords: 10,
      startRecord: 1,
      metadataPrefix: null,
      resumptionToken: "resume",
    },
    format: "ris",
  });
  expect(parse(["resolve", "10.1234/abc"]).request.identifier).toBe(
    "10.1234/abc",
  );
  expect(() =>
    parse(["search", "--endpoint", "dnb", "--token", "resume"]),
  ).toThrow(/oai/);
  expect(() =>
    parse(["search", "--endpoint", "dnb", "--limit", "101"]),
  ).toThrow(/limit/);
});

it("validates the full catalog batch and normalizes resolver output", () => {
  expect(
    catalogRecords({
      source: "crossref",
      title: "A",
      type: "book",
      url: "https://example.org",
    }),
  ).toMatchObject([
    { title: "A", document_type: "book", urls: ["https://example.org"] },
  ]);
  expect(() =>
    catalogRecords([{ title: "A" }, { title: "B", authors: "C" }]),
  ).toThrow(/authors in record 2/);
  expect(() => catalogRecords([{ title: "A", itemType: "book" }])).toThrow(
    /catalog JSON/,
  );
  expect(() =>
    parse(["--library", "db", "import", "missing", "--add-existing"]),
  ).toThrow(/collection/);
});

it.skipIf(process.platform !== "linux")(
  "publishes successful writes and preserves the managed lock on failure",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "zotero-write-"));
    const library = join(root, "db"),
      source = join(root, "records.json"),
      binary = join(root, "mock-zotero");
    const run = (...args: string[]) =>
      main(["--zotero", binary, "--library", library, ...args]);
    try {
      const xpi = new AdmZip();
      xpi.addFile("bootstrap.js", Buffer.from("const ctx = { rootURI };"));
      xpi.writeZip(join(root, "library.xpi"));
      const invoke = (...args: string[]) =>
        run("--xpi", join(root, "library.xpi"), ...args);
      writeFileSync(source, JSON.stringify({ records: [{ title: "A" }] }));
      writeFileSync(
        binary,
        `#!/usr/bin/env node
const fs=require("node:fs");
const profile=process.argv[process.argv.indexOf("-profile")+1];
const request=JSON.parse(fs.readFileSync(profile+"/request.json"));
const line=fs.readFileSync(profile+"/user.js","utf8").split("\\n").find(x=>x.startsWith('user_pref("extensions.zotero.dataDir"'));
const data=JSON.parse(line.slice(line.indexOf(",")+1,-2));
fs.writeFileSync(data+"/zotero.sqlite","mock");
if(request.name==="fail")process.exit(2);
if(request.name==="hang")setInterval(()=>{},10000);
else fs.writeFileSync(profile+"/result.json",JSON.stringify(request));
`,
        { mode: 0o700 },
      );
      await expect(invoke("import", source, "--dry-run")).rejects.toThrow();
      await expect(invoke("create-collection", "fail")).rejects.toThrow(
        /exited/,
      );
      expect(existsSync(library)).toBe(false);
      expect(
        JSON.parse(await invoke("create-collection", " Books ")),
      ).toMatchObject({ name: "Books" });
      expect(
        JSON.parse(
          await invoke(
            "import",
            source,
            "--collection",
            "abcdefgh",
            "--add-existing",
            "--dry-run",
          ),
        ),
      ).toMatchObject({
        records: [{ title: "A" }],
        deduplicate: true,
        collection: "ABCDEFGH",
        dryRun: true,
        addExisting: true,
      });
      expect(
        JSON.parse(await invoke("attach", "abcdefgh", source, "--link")),
      ).toMatchObject({
        file: realpathSync(source),
        key: "ABCDEFGH",
        link: true,
      });
      await expect(
        invoke("attach", "ABCDEFGH", join(library, "data", "zotero.sqlite")),
      ).rejects.toThrow(/outside/);
      await expect(
        invoke("--timeout", "1", "create-collection", "hang"),
      ).rejects.toThrow(/SIGKILL/);
      lockLibrary(library).close();
      const foreign = join(root, "foreign");
      mkdirSync(foreign);
      await expect(
        main(["--library", foreign, "import", source]),
      ).rejects.toThrow();
      expect(readdirSync(foreign)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  15000,
);
