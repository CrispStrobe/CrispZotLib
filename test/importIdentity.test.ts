import { expect, it } from "vitest";
import { importIdentity } from "../src/modules/librarySearch/importIdentity";

it("matches DOI aliases between catalog input and saved items", () => {
  expect(importIdentity({ doi: " https://doi.org/10.1000/aBc " })).toBe(
    importIdentity({ DOI: "doi:10.1000/ABC" }),
  );
  expect(importIdentity({ DOI: "10.1000/abc" })).toBe("doi:10.1000/abc");
});
it("matches ISBN-10 with its 978 ISBN-13 edition", () => {
  expect(importIdentity({ isbn: "0-306-40615-2" })).toBe("isbn:978030640615");
  expect(importIdentity({ ISBN: "978-0-306-40615-7", itemType: "book" })).toBe(
    "isbn:978030640615",
  );
});
it.each([
  { document_type: "book chapter", isbn: "0306406152" },
  { itemType: "bookSection", ISBN: "0306406152" },
  { isbn: "0306406153" },
  { title: "Anonymous" },
  { doi: "unverified" },
])("does not collapse ambiguous records %j", (record) => {
  expect(importIdentity(record)).toBeNull();
});
