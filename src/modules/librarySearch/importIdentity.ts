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
