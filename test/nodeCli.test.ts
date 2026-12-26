import { expect, it } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { parse, lockLibrary } from "../scripts/zotero-cli.mjs";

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
