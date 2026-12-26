import { afterEach, expect, it, vi } from "vitest";
import {
  officeCsl,
  copyOfficeSelection,
} from "../src/modules/librarySearch/officeCsl";

afterEach(() => vi.unstubAllGlobals());

function setup(title = "Überlieferung") {
  const uri = "http://zotero.org/users/local/abcdefgh/items/BBBBBBBB";
  const record = { key: "BBBBBBBB", isRegularItem: () => true } as Zotero.Item;
  const child = { isRegularItem: () => false } as Zotero.Item;
  const copy = vi.fn(),
    alert = vi.fn();
  const csl = { id: 123, type: "book", title, author: [{ family: "Test" }] };
  vi.stubGlobal("Zotero", {
    getMainWindow: () => ({ TextEncoder, alert }),
    getActiveZoteroPane: () => ({ getSelectedItems: () => [child, record] }),
    URI: { getItemURI: () => uri },
    Utilities: {
      Item: { itemToCSLJSON: () => csl },
      Internal: { copyTextToClipboard: copy },
    },
  });
  return { copy, alert, record, child, csl, uri };
}
it("copies native CSL with a profile-scoped URI and ignores child items", () => {
  const { copy, uri, csl } = setup();
  copyOfficeSelection();
  expect(JSON.parse(copy.mock.calls[0][0])).toEqual([
    { ...csl, id: uri, uris: [uri] },
  ]);
  expect(csl.id).toBe(123);
});
it("checks CrispOffice selection limits without clipping", () => {
  const { record, child } = setup();
  expect(() => officeCsl([child])).toThrow(/500/);
  expect(JSON.parse(officeCsl(Array(500).fill(record)))).toHaveLength(500);
  expect(() => officeCsl(Array(501).fill(record))).toThrow(/500/);
});
it("measures UTF-8 bytes before replacing clipboard contents", () => {
  const { copy, alert } = setup("漢".repeat(350000));
  copyOfficeSelection();
  expect(copy).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith(expect.stringContaining("1 MiB"));
});
