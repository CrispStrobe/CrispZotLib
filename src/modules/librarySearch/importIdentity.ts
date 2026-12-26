import { mapRecordToItemType } from "./formatters";
import type { BiblioRecord } from "./models";
import { isValidIsbn10, isValidIsbn13 } from "./recordUtils";

// Accept normalized catalog records and Zotero.Item.toJSON() output.
// Shared volume ISBNs must never collapse distinct chapters.
export function importIdentity(
  record: Partial<BiblioRecord> & {
    itemType?: string;
    DOI?: string;
    ISBN?: string;
  },
): string | null {
  const doi = (record.doi || record.DOI || "")
    .trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "")
    .toLowerCase();
  if (doi) return /^10\.\d{4,9}\/\S+$/.test(doi) ? "doi:" + doi : null;
  const isbn = (record.isbn || record.ISBN || "")
    .replace(/[\s-]/g, "")
    .toUpperCase();
  if (
    !isbn ||
    (record.itemType ?? mapRecordToItemType(record as BiblioRecord)) !== "book"
  )
    return null;
  if (isValidIsbn10(isbn)) return "isbn:978" + isbn.slice(0, 9);
  if (/^97[89]/.test(isbn) && isValidIsbn13(isbn))
    return "isbn:" + isbn.slice(0, 12);
  return null;
}

type Candidate = Parameters<typeof importIdentity>[0] & { key?: string };
function titleKey(title: string | undefined) {
  return title?.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Preview and execution use the same decisions. Titles are advisory only. */
export function planImports(existing: Candidate[], incoming: BiblioRecord[]) {
  const identities = new Map<string, string>();
  const titles = new Map<string, string>();
  const remember = (item: Candidate, ref: string) => {
    const id = importIdentity(item),
      title = titleKey(item.title);
    if (id && !identities.has(id)) identities.set(id, ref);
    if (title && !titles.has(title)) titles.set(title, ref);
  };
  existing.forEach((item, i) =>
    remember(item, item.key ?? "existing:" + (i + 1)),
  );
  const records: BiblioRecord[] = [];
  const skipped: { title: string; identifier: string; match: string }[] = [];
  const review: { title: string; match: string; row: number }[] = [];
  incoming.forEach((record, i) => {
    const identifier = importIdentity(record);
    const title = record.title;
    if (identifier && identities.has(identifier)) {
      skipped.push({ title, identifier, match: identities.get(identifier)! });
      return;
    }
    const match = titles.get(titleKey(title) ?? "");
    if (match) review.push({ title, match, row: i + 1 });
    records.push(record);
    remember(record, "input:" + (i + 1));
  });
  return { records, skipped, review };
}
