import { afterEach, expect, it, vi } from "vitest";
import { LibrarySearchIntegration } from "../src/modules/librarySearch/integration";
import { ImportCancelled } from "../src/modules/librarySearch/importTarget";
import type { BiblioRecord } from "../src/modules/librarySearch/models";

const records = ["First", "Second"].map(
  (title) => ({ title, document_type: "book" }) as BiblioRecord,
);
function setup(editable = true) {
  const saved: Item[] = [];
  class Item {
    id = saved.length + 1;
    libraryID = 0;
    setCollections = vi.fn();
    setField = vi.fn();
    async saveTx() {
      saved.push(this);
    }
  }
  const pane = {
    getSelectedCollections: () =>
      [15, 16].map((id) => ({ id, libraryID: 3, name: "Books" })),
    getSelectedLibraryIDs: () => [3],
    selectItems: vi.fn().mockRejectedValue(Error("tab closed")),
  };
  const select = vi.fn((_parent, _title, _prompt, _labels, out) => {
    out.value = 1;
    return true;
  });
  vi.stubGlobal("Services", { prompt: { select } });
  vi.stubGlobal("Zotero", {
    Item,
    getMainWindow: () => ({}),
    getActiveZoteroPane: () => pane,
    Libraries: { get: () => ({ editable, name: "Group" }), userLibraryID: 1 },
    debug: vi.fn(),
  });
  return { saved, select, pane };
}
afterEach(() => vi.unstubAllGlobals());

it("prompts once per batch and does not report failed selection as failed writes", async () => {
  const { saved, select, pane } = setup();
  expect(await LibrarySearchIntegration.importToZotero(records)).toBe(2);
  expect(select).toHaveBeenCalledTimes(1);
  expect(saved.map((item) => item.libraryID)).toEqual([3, 3]);
  for (const item of saved)
    expect(item.setCollections).toHaveBeenCalledWith([16]);
  expect(pane.selectItems).toHaveBeenCalledWith([1, 2]);
});
it("saves nothing on cancel", async () => {
  const { saved, select } = setup();
  select.mockReturnValueOnce(false);
  await expect(
    LibrarySearchIntegration.importToZotero(records),
  ).rejects.toBeInstanceOf(ImportCancelled);
  expect(saved).toHaveLength(0);
});
it("checks write permission before saving", async () => {
  const { saved } = setup(false);
  await expect(
    LibrarySearchIntegration.importToZotero(records),
  ).rejects.toThrow("read-only");
  expect(saved).toHaveLength(0);
});
it("uses the CLI destination independently of the visible selection", async () => {
  const { saved, select, pane } = setup();
  await LibrarySearchIntegration.importToZotero(records, {
    libraryID: 1,
    collection: { libraryID: 1, id: 89, name: "Sermons" },
  });
  expect(select).not.toHaveBeenCalled();
  expect(pane.selectItems).not.toHaveBeenCalled();
  for (const item of saved) {
    expect(item.libraryID).toBe(1);
    expect(item.setCollections).toHaveBeenCalledWith([89]);
  }
});
