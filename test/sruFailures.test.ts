import { afterEach, expect, it, vi } from "vitest";
import { SRUClient } from "../src/modules/librarySearch/sruClient";

afterEach(() => vi.unstubAllGlobals());

function search(response: Response, count?: string) {
  vi.stubGlobal("ztoolkit", { log: vi.fn() });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  class Parser {
    parseFromString() {
      return {
        getElementsByTagName: () => [],
        evaluate: (xpath: string) => ({
          iterateNext: () => null,
          singleNodeValue:
            xpath.includes("numberOfRecords") && count !== undefined
              ? { nodeType: 1, textContent: count }
              : null,
        }),
      };
    }
  }
  return new SRUClient("https://test.repo/sru").search(
    "Kafka",
    Parser as unknown as typeof DOMParser,
    { ELEMENT_NODE: 1 } as typeof Node,
    {} as typeof XPathResult,
    {} as typeof XMLSerializer,
  );
}

it("propagates HTTP failures to SearchService", async () => {
  await expect(search(new Response("", { status: 403 }))).rejects.toThrow(
    "403",
  );
});
it.each([undefined, "bad", "1oops"])(
  "rejects missing or invalid count %s",
  async (count) => {
    await expect(search(new Response("<html/>"), count)).rejects.toThrow(
      "numberOfRecords",
    );
  },
);
it("accepts an explicit zero count", async () => {
  expect(await search(new Response("<searchRetrieveResponse/>"), "0")).toEqual([
    0,
    [],
  ]);
});
