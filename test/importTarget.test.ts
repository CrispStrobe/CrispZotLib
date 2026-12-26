import { afterEach, expect, it, vi } from "vitest";
import {
  chooseTarget,
  importTargets,
  ImportCancelled,
} from "../src/modules/librarySearch/importTarget";

const a = { id: 15, libraryID: 2, name: "Books" };
const b = { ...a, id: 17 };
afterEach(() => vi.unstubAllGlobals());

it("prefers modern methods and preserves library-only selections", () => {
  const fail = () => {
    throw Error("legacy method called");
  };
  expect(
    importTargets(
      {
        getSelectedCollections: () => [a, b],
        getSelectedLibraryIDs: () => [2, 3, 3],
        getSelectedCollection: fail,
        getSelectedLibraryID: fail,
      },
      1,
    ),
  ).toEqual([
    { libraryID: 2, collection: a },
    { libraryID: 2, collection: b },
    { libraryID: 3 },
  ]);
});

it("never guesses a library in a window without a library tab", () => {
  expect(() =>
    chooseTarget(
      importTargets(
        {
          collectionsView: null,
          getSelectedCollections: () => {
            throw Error("no tree");
          },
        },
        1,
      ),
    ),
  ).toThrow("Open a library tab");
  expect(
    importTargets(
      { getSelectedCollections: () => [], getSelectedLibraryIDs: () => [] },
      1,
    ),
  ).toEqual([]);
});

it("supports legacy collections, group roots and personal fallback", () => {
  expect(
    chooseTarget(importTargets({ getSelectedCollection: () => a }, 1))
      .collection,
  ).toBe(a);
  expect(
    importTargets(
      { getSelectedCollection: () => false, getSelectedLibraryID: () => 4 },
      1,
    ),
  ).toEqual([{ libraryID: 4 }]);
  expect(importTargets({ getSelectedCollection: () => false }, 1)).toEqual([
    { libraryID: 1 },
  ]);
});

it("disambiguates repeated names and honors cancellation", () => {
  const targets = importTargets({ getSelectedCollections: () => [a, b] }, 1);
  vi.stubGlobal("Zotero", {
    Libraries: { get: () => ({ name: "Team" }) },
    getMainWindow: () => ({}),
  });
  const select = vi.fn((_parent, _title, _prompt, labels, out) => {
    expect(labels).toEqual(["Team / Books (#15)", "Team / Books (#17)"]);
    out.value = 1;
    return true;
  });
  vi.stubGlobal("Services", { prompt: { select } });
  expect(chooseTarget(targets).collection).toBe(b);
  select.mockReturnValueOnce(false);
  expect(() => chooseTarget(targets)).toThrow(ImportCancelled);
});
