import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import {
  importIdentity,
  planImports,
} from "../src/modules/librarySearch/importIdentity";

const driver = readFileSync(
  new URL("../scripts/cli-bootstrap.js", import.meta.url),
  "utf8",
);
function fixture() {
  const addItems = vi.fn();
  const collection = { id: 4, addItems };
  const item = (key: string, DOI: string, member = false) => ({
    id: Number(key),
    key,
    isRegularItem: () => true,
    toJSON: () => ({ DOI, key }),
    inCollection: () => member,
  });
  const items = [
    item("1", "10.1234/one"),
    item("2", "10.1234/two"),
    item("3", "10.1234/TWO"),
    item("4", "10.1234/member", true),
  ];
  const Zotero = {
    Libraries: { userLibraryID: 1 },
    Collections: { getByLibraryAndKey: () => collection },
    Items: { getAll: () => items },
    DB: { executeTransaction: (fn: () => Promise<void>) => fn() },
    getMainWindow: () => ({ document: { querySelectorAll: () => [] } }),
  };
  const execute = runInNewContext(driver + "\nexecute", {
    startup: () => {},
    Zotero,
  });
  const run = (addExisting: boolean, dryRun = false) =>
    execute(
      { importIdentity, planImports },
      {
        command: "import",
        deduplicate: true,
        collection: "ABCD",
        addExisting,
        dryRun,
        records: ["one", "one", "two", "member"].map((title) => ({
          title,
          doi: "10.1234/" + title,
        })),
      },
    );
  return { run, addItems };
}
it("keeps collection changes opt-in and previews each unique match once", async () => {
  const { run, addItems } = fixture();
  expect((await run(false)).addedToCollection).toEqual([]);
  const preview = await run(true, true);
  expect(preview.wouldAdd).toEqual(["1"]);
  expect(preview.ambiguous).toEqual([
    { identifier: "doi:10.1234/two", keys: ["2", "3"] },
  ]);
  expect(addItems).not.toHaveBeenCalled();
  const result = await run(true);
  expect(result.addedToCollection).toEqual(preview.wouldAdd);
  expect(addItems).toHaveBeenCalledExactlyOnceWith([1]);
});
it("never opens a URL during an attachment audit", async () => {
  const describe = runInNewContext(driver + "\ndescribeAttachment", {
    startup: () => {},
    Zotero: { Attachments: { LINK_MODE_LINKED_URL: 3 } },
  });
  const getFilePathAsync = vi.fn();
  const result = await describe({
    attachmentLinkMode: 3,
    key: "URL",
    getField: () => "Page",
    getFilePathAsync,
  });
  expect(result).toMatchObject({ available: null, mode: "url" });
  expect(getFilePathAsync).not.toHaveBeenCalled();
});

it("keeps linked paths out of portable attachment metadata", async () => {
  const attachment = {
    parentKey: "AAAAAAAA",
    isRegularItem: () => false,
    isAttachment: () => true,
    attachmentFilename: "file.txt",
    getFilePathAsync: async () => false,
    toJSON: () => ({
      key: "BBBBBBBB",
      parentItem: "AAAAAAAA",
      linkMode: "linked_file",
      path: "/private/source/file.txt",
    }),
  };
  const snapshot = runInNewContext(driver + "\nsnapshotLibrary", {
    startup: () => {},
    Zotero: {
      Libraries: { userLibraryID: 1 },
      Collections: { getByLibrary: () => [] },
      Items: { getAll: () => [attachment] },
    },
  });
  const result = await snapshot();
  expect(result.attachments[0]).toEqual({
    key: "BBBBBBBB",
    parentItem: "AAAAAAAA",
    linkMode: "linked_file",
    filename: "file.txt",
    sourcePath: false,
  });
});
