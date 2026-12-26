// CrispOffice imports CSL snapshots with Zotero URI aliases. Avoid local
// numeric row IDs, which change when a portable library is restored.
export function officeCsl(items: Zotero.Item[]): string {
  const sources = items.filter((item) => item.isRegularItem() && !item.deleted);
  if (!sources.length || sources.length > 500)
    throw new Error("Select 1–500 bibliographic items for CrispOffice.");
  const output = sources.map((item) => {
    const ref = officeRecord(item);
    if (!ref) throw new Error("Incomplete CSL metadata for " + item.key);
    return ref;
  });
  const json = JSON.stringify(output);
  if (
    new (Zotero.getMainWindow() as any).TextEncoder().encode(json).length >
    1024 * 1024
  )
    throw new Error(
      "CrispOffice accepts up to 1 MiB. Select fewer references.",
    );
  return json;
}

export function copyOfficeSelection() {
  const win = Zotero.getMainWindow();
  try {
    const json = officeCsl(
      Zotero.getActiveZoteroPane()?.getSelectedItems() ?? [],
    );
    (Zotero.Utilities as any).Internal.copyTextToClipboard(json);
  } catch (error) {
    win.alert(String(error));
  }
}

// Portable libraries may contain untitled records. A missing citation must
// never prevent preserving the original Zotero item.
export function officeRecord(item: Zotero.Item) {
  const csl = (Zotero.Utilities as any).Item.itemToCSLJSON(item);
  const uri = (Zotero as any).URI.getItemURI(item);
  if (!uri || !csl?.type || typeof csl.title !== "string" || !csl.title.trim())
    return null;
  return { ...csl, id: uri, uris: [uri] };
}
