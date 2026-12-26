import { expect, it } from "vitest";
import {
  importIdentity,
  planImports,
} from "../src/modules/librarySearch/importIdentity";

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

it("reports matches by item key or one-based input row without merging title matches", () => {
  const incoming = [
    { title: "Another edition", doi: "10.1234/abc" },
    { title: " Cafe\u0301  Latin ", doi: "10.1234/b" },
    { title: "Translation", doi: "10.1234/B" },
    { title: "Same title" },
    { title: "same title" },
  ] as Parameters<typeof planImports>[1];
  const plan = planImports(
    [{ key: "K123", title: "Café Latin", DOI: "10.1234/ABC" }],
    incoming,
  );
  expect(plan.records).toEqual([incoming[1], incoming[3], incoming[4]]);
  expect(plan.skipped.map((s) => s.match)).toEqual(["K123", "input:2"]);
  expect(plan.review.map((s) => [s.row, s.match])).toEqual([
    [2, "K123"],
    [5, "input:4"],
  ]);
});
