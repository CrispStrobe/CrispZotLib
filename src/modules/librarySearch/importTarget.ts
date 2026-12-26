interface Collection {
  id: number;
  libraryID: number;
  name: string;
}

interface Selection {
  collectionsView?: unknown;
  getSelectedCollections?(): Collection[];
  getSelectedLibraryIDs?(): number[];
  getSelectedCollection?(): Collection | undefined | false;
  getSelectedLibraryID?(): number | undefined;
}

export interface ImportTarget {
  libraryID: number;
  collection?: Collection;
}

// Snapshot once per batch. A missing library tab is different from a library
// root selection: even the plural collection getter needs a collectionsView.
export function importTargets(
  pane: Selection,
  personal: number,
): ImportTarget[] {
  if ("collectionsView" in pane && !pane.collectionsView) return [];
  const single = pane.getSelectedCollections
    ? undefined
    : pane.getSelectedCollection?.();
  const collections =
    pane.getSelectedCollections?.() ?? (single ? [single] : []);
  const targets: ImportTarget[] = collections.map((collection) => ({
    collection,
    libraryID: collection.libraryID,
  }));
  const libraries =
    pane.getSelectedLibraryIDs?.() ??
    (collections.length ? [] : [pane.getSelectedLibraryID?.() || personal]);
  for (const libraryID of new Set(libraries)) {
    if (!targets.some((target) => target.libraryID === libraryID))
      targets.push({ libraryID });
  }
  return targets;
}

export class ImportCancelled extends Error {}

export function chooseTarget(targets: ImportTarget[]): ImportTarget {
  if (!targets.length)
    throw new Error(
      "Open a library tab and select a library or collection first.",
    );
  if (targets.length === 1) return targets[0];
  const labels = targets.map(({ libraryID, collection }) => {
    const entry = Zotero.Libraries.get(libraryID);
    const library = entry ? entry.name : String(libraryID);
    return collection
      ? `${library} / ${collection.name} (#${collection.id})`
      : library;
  });
  const result = { value: 0 };
  if (
    !Services.prompt.select(
      Zotero.getMainWindow() as unknown as mozIDOMWindowProxy,
      "Library Search",
      "Import into which destination?",
      labels,
      result,
    ) ||
    !targets[result.value]
  )
    throw new ImportCancelled();
  return targets[result.value];
}
