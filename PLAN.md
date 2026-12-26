# PLAN — CrispZotLib / CrispLibCat / citer: get all three working at feature parity

The catalog repository formerly named CrispLib is now **CrispLibCat**. Use that checkout for all catalog sync steps below.

Goal: all three repos reach and stay at parity on **outgoing query → search → parse →
export** for every backend (SRU, OAI‑PMH, IxTheo, identifier resolution). Endpoint
knowledge and field mappings should be shared, not re‑diverged.

Status legend: `[ ]` todo · `[~]` in progress · `[x]` done · `[!]` blocked/needs decision

Repos (siblings under `~/code`):

- **CrispZotLib** — TypeScript Zotero plugin with a Zotero 11 CLI (this repo). Entry: `src/modules/librarySearch/`.
- **CrispLibCat** — Python reference library (`sru_library.py`, `oai_pmh_library.py`, `ixtheo_library.py`, `identifier_resolver.py`).
- **citer** — Python Flask/Vercel citation tool (`lib/sru_client.py`, `lib/ixtheo_client.py`, identifier resolvers). SRU = DNB+BnF only; no OAI.

---

## CLI integration roadmap (2026-12-26)

- [x] CLI-1 — Merge #48, #49 and CrispLibCat #2. Keep the shared JSON record contract. Run Zotero 11 in a fresh profile by default.
- [x] CLI-2 — Add a dedicated persistent library, exclusive access, duplicate checks and local search. Verify imports across separate Zotero processes using CrispLibCat JSON.
- [x] CLI-3 — Add collection selection by stable key and a dry-run report for ambiguous matches. Never write directly to desktop SQLite.
- [ ] CLI-4 — Verify direct DNB retrieval on a network trusted by Zotero and rerun the live endpoint suite for #37. Keep full desktop and live tests opt-in.
- [x] CLI-5 — Attach stored or linked files and audit availability. Verified in Zotero 11 that the stored copy survived moving the library and the link broke after renaming its source.
- [x] CLI-6 — Preview and add unique existing DOI matches with --add-existing. Skip ambiguous matches and leave duplicates unchanged by default.
- [x] CLI-7 — Export and restore versioned ZIP libraries. Verify collection and item keys, memberships and stored attachment bytes after reopening in Zotero 11. Report skipped links and optionally package accessible links as copies.
- [x] CLI-8 — Extend the portable format to child notes and PDF annotations. Verify parent keys, annotation positions and text against a new Zotero process.
- [x] CLI-9 — Share the JavaScript driver and profile settings between a Node read launcher and the Python host. Export native CSL from the plugin menu and both hosts for CrispOffice.
- [x] CLI-10 — Add Node catalog search and resolver commands. Compare SRU BibTeX and a 50-record OAI replay across both hosts. Keep archive validation and streaming restore in one implementation.
- [ ] CLI-11 — Qualify copy, paste and citation refresh in the full CrispOffice editor against the original Zotero desktop profile. Check restored-library identity separately.
- [x] CLI-12 — Add Node managed imports, dry runs, DOI membership changes, collection creation and local attachments on Linux. Test failure cleanup, timeouts and shared locking with an offline process fixture.
- [ ] CLI-13 — Linux Node restores verified with real isolated Zotero. Evaluate macOS locking and test import, link and duplicate handling live on both platforms.
- [x] CLI-14 — Verify portable ZIPs and optionally compare stored library files without launching Zotero. Validate CSL identities and order nested collections in linear time.
- [x] CLI-15 — Add an offline comparison of two manifests with per-key metadata and membership differences.

- [x] CLI-16 — Align the Python, TypeScript and Dart commands, ZIP v1/v2 readback, offline selection, native CSL and fallback references. Exercise the process contract locally with a mock driver.
- [x] CLI-17 — Round-trip ZIP v1 and v2 through Dart, Python and TypeScript with network-isolated Zotero 11 on Linux. Report regenerated citation IDs by key. Test the CrispOffice process bridge against a restored library.
- [ ] CLI-20 — Exercise the complete CrispOffice transfer dialog in a Linux desktop build and verify document refresh with an explicitly chosen library. Preserve existing citation bindings by default.

- [x] CLI-18 — Native Dart Linux host for catalog and managed-library commands. Test disposable plugin injection, request parity, shared locking and timeout cleanup with mock processes.
- [x] CLI-19 — Native Dart archive export, staged restore, verification, comparison and selection using the pinned CrispOffice engine. Mock readback and offline interoperability tests cover ZIP v1/v2. Live profile identity checks remain under CLI-17.

## Phase 0 — Baseline (DONE)

- [x] Full code audit (2 deep passes) — findings captured below.
- [x] Live‑tested every SRU/OAI endpoint; identified dead ones.
- [x] git sync: CrispZotLib pulled (was ‑3), citer pulled (was ‑16), CrispLib up‑to‑date (local edits preserved).
- [x] Lint 25 → 0; `tsc` clean.
- [x] vitest suite added (`test/`): 21 pass + 3 `it.fails` bug specs. `npm test`.
- [x] Zotero local API enabled & verified (`/api/users/0/items` → 200, 27,736 items). Enables live import testing.

---

## Phase 1 — Endpoint truth (verified live 2026‑07‑03)

### SRU

| id     | status                       | action                                                                                                                                         |
| ------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| dnb    | ✅ works                     | keep                                                                                                                                           |
| bnf    | ✅ works                     | keep                                                                                                                                           |
| zdb    | ✅ works                     | keep                                                                                                                                           |
| loc    | ✅ works                     | [x] repoint → `http://lx2.loc.gov:210/lcdb` (bath.\* CQL) — **verified live 2026-07-03: port 210 reachable, `bath.title=Python` → 1,370 hits** |
| kb     | ❌ jsru.kb.nl/sru = 301      | [x] fix → `http://jsru.kb.nl/sru/sru` + `x-collection=GGC`, v1.2 (verified 102 hits)                                                           |
| bibsys | ❌ host NXDOMAIN             | [x] fix → Alma `bibsys-network.alma.exlibrisgroup.com/view/sru/47BIBSYS_NETWORK`, alma.\* CQL, marcxml, v1.2 (verified 3,732 hits)             |
| trove  | ❌ geo‑blocked, key‑only now | [x] flagged out — Trove v3 is a keyed REST API, not SRU                                                                                        |

New SRU added (verified live; the example-driven `buildSruQuery` handles their index families):

- [x] **K10plus** (GBV+SWB union) `https://sru.k10plus.de/opac-de-627`, `pica.*` — title/author/isbn all verified.
- [x] **SLSP swisscovery** `https://swisscovery.slsp.ch/view/sru/41SLSP_NETWORK`, `alma.*`, v1.2 — title/author/isbn all verified.
- [x] **B3Kat** (Bibliotheksverbund Bayern + KOBV) `http://bvbr.bib-bvb.de:5661/bvb01sru`, `marcxml.*`, v1.1 — verified live 2026-07-03 (title 3764 / creator 1564 / isbn 4 / title+creator 9).
- [x] **ÖBV** (OBVSG / Austrian Library Network) `https://obv-at-obvsg.userservices.exlibrisgroup.com/view/sru/43ACC_NETWORK`, `alma.*`, v1.2 — verified live 2026-07-03 (title 5560 / creator 1264 / isbn 4 / title+creator 3).

### OAI‑PMH

| id                          | status                       | action                                                                                                                                                                                                     |
| --------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dnb                         | ✅                           | keep                                                                                                                                                                                                       |
| europeana, mit, doaj, arxiv | ✅                           | keep (arxiv slow)                                                                                                                                                                                          |
| crossref                    | ❌ UNIXREF only              | [x] removed in `1c866e4` (serves only `cr_unixsd`/UNIXREF, not oai_dc — see 2.7). Crossref DOIs covered by `resolveDoi`.                                                                                   |
| ddb                         | ✅ (fixed)                   | [x] → `https://oai.deutsche-digitale-bibliothek.de`                                                                                                                                                        |
| harvard                     | ✅ (fixed)                   | [x] → `https://dash.harvard.edu/oai/request`                                                                                                                                                               |
| kitopen                     | ✅ (fixed)                   | [x] → `https://dbkit.bibliothek.kit.edu/oai/`                                                                                                                                                              |
| dnb_digital                 | ❌ /repository_digital = 404 | [x] removed in `91aac30` (DNB digital sub‑repo discontinued)                                                                                                                                               |
| loc (OAI)                   | ❌ memory.loc.gov = 503      | [x] removed in `91aac30` (LoC OAI discontinued)                                                                                                                                                            |
| **ezb**                     | ✅ added                     | [x] `https://ezb-oai.ur.de/zdb/oai2.php`, oai_dc+MARC21, sets `ezb:holdings:<ISIL>` (verified 2,500/page)                                                                                                  |
| UB Leipzig                  | ⚠️ METS/MODS only            | [!] deferred — needs a MODS parser (no oai_dc) AND a working host (probed digital/www/nubbon `.ub.uni-leipzig.de` OAI 2026-07-03: NXDOMAIN/404/503). Revisit if a reachable oai_dc/MODS endpoint is found. |

---

## Phase 2 — CrispZotLib code fixes (audit findings)

### High severity (correctness / data loss) — live‑testable via Zotero API now

- [x] **2.1 Item typing ignores `document_type`.** Fixed: shared `mapRecordToItemType()` in `formatters.ts`, used by both the export (`formatRecord('zotero')`) and import (`integration.ts`) paths. document_type wins; ISBN before ISSN. All 11 target types verified to exist in Zotero's live schema.
- [x] **2.2 `setField` on invalid fields aborts import.** Fixed: each `setField` wrapped in try/catch (invalid field skipped, not fatal). Verified live that ISBN is not a valid field for journalArticle — the exact crash this prevents.
- [x] **2.3 No per‑item error isolation.** Fixed: each item wrapped in try/catch; successes/failures counted and reported; batch continues past a bad record.
- [x] **2.4 OAI pagination broken.** `searchService.ts:51‑55` discards `resumptionToken`; Next/Prev re‑runs page 1. Thread token through pagination state.
- [x] **2.5 Malformed XML swallowed.** Fixed: SRU already checked `<parsererror>`; added `OAIClient.parseXml()` throwing on `<parsererror>` at all 5 OAI parse sites, so a malformed/truncated response is logged as a failure instead of a silent "0 results".
- [x] **2.6 Import buttons not re‑entrancy guarded.** Fixed: both import buttons (selected/all) guarded with `dialogData.isLoading` + reset in `finally`, mirroring the pagination handlers. Prevents double‑click duplicates.

### Medium

- [x] **2.7 Crossref UNIXREF parser** — **superseded.** The Crossref OAI endpoint was removed in `1c866e4` (it only serves `cr_unixsd`/UNIXREF, not oai_dc). No Crossref OAI endpoint remains to parse for, and Crossref DOI metadata is already reachable via `identifierResolver.resolveDoi` (doi.org CSL‑JSON, Crossref‑backed). Writing a UNIXREF parser would mean re‑adding a deliberately‑removed endpoint; deferred unless Crossref OAI is reinstated.
- [x] **2.8 BibTeX escaping for all fields** — Fixed: `escapeBibtex()` applied to title, author/editor/translator, journal, publisher, address, series, note (url/doi/isbn left raw). RIS escaping done (newline sanitization on title/abstract).
- [x] **2.9 Corporate/mononym author handling** — `formatters.ts` + `integration.ts` split "First Last" blindly; "United Nations" → "Nations, United". Detect corporate/single‑token names.
- [x] **2.10 ISBN/ISSN regex false positives** — Fixed: new `recordUtils.ts` with checksum‑validated `extractIsbn`/`extractIssn` (length + mod‑11/mod‑10), used at both OAI identifier sites. Rejects DOIs/URNs/date strings the old `\d[\d-X]{9,}` accepted. 11 unit tests.
- [x] **2.11 IxTheo fetch timeouts + bounded concurrency** — `searchService.ts:284,305‑361` raw fetches have no AbortController; dialog can hang forever.
- [x] **2.12 Char‑encoding** — Fixed: `httpUtils.decodeXml`/`readXml` decode by declared charset (HTTP `Content-Type`, then XML prolog, else UTF‑8), used at all OAI + SRU read sites. Fixes DNB latin‑1 umlaut mojibake from `response.text()`'s UTF‑8 default. 5 unit tests.
- [x] **2.13 Placeholder "records" imported as junk** — `oaiClient` returns synthetic `[DELETED RECORD]`/`[Error…]` records that pass import guards. Return null instead.

### Low

- [x] **2.14** `innerHTML` with remote catalog data in privileged window (`integration.ts:136,151‑153`) → `textContent`.
- [x] **2.15** Fixed: BibTeX title strip now requires whitespace around the ISBD slash (`/\s+\/\s+/`) so "TCP/IP"/"Either/Or" survive; OAI year regex widened to 1000–2199; RIS emits a single type‑appropriate `SN` (ISBN for books, ISSN for periodicals) and no longer mistypes a book with a series ISSN as JOUR. 6 unit tests.

### New capability

- [x] **2.16 Port `identifier_resolver.py`** → TS (`identifierResolver.ts`). DOI (doi.org CSL‑JSON), PMID (NCBI), ISBN (OpenLibrary **+ Google Books fallback** — better than CrispLib's OL‑only), URL (Citoid). Returns `BiblioRecord`, `AbortController` timeouts. Detection unit‑tested (6 tests); DOI/PMID/ISBN paths live‑validated end‑to‑end. Wired into the search dialog as an "Import by Identifier" button (prompt -> resolve -> import).

### buildSruQuery index mapping

- [x] **2.17** Done: replaced the scattered DNB/ZDB/BnF conditionals in `buildSruQuery` with a declarative `SRU_INDEX_FAMILIES` table (index prefix + relation + join + all‑fields builder); `bath.*`/`dc.*`/`alma.*`/`pica.*` endpoints keep using the example‑driven inference from `endpoints.json`. Behavior‑preserving — live‑verified generated queries return results (DNB `TIT=`/`NUM=`, ZDB `TIT=`, BnF `bib.title any`, K10plus `pica.tit=`).

---

## Phase 3 — CrispLib (Python) fixes

- [x] **3.1** Committed the pending working‑tree edits: ported `identifier_resolver.py` (DOI/PMID/ISBN/URL → metadata; commit `d07a9b2`) + readme, and the `ixtheo_library.py` type‑hygiene cleanups (folded into `7fe2438`).
- [x] **3.2 (SRU)** Applied loc/kb/bibsys fixes + wired `query_params` (KB x-collection) in `library_search.py`. Trove flagged out. **Live‑validated end‑to‑end through CrispLib CLI** (k10plus/kb/bibsys/swisscovery all return parsed records). CrispLib's OAI URLs were already correct (they were the source of the CrispZotLib OAI fixes).
- [x] **3.2 (OAI)** Parity reached via the shared manifest — CrispLib loads OAI from `endpoints.json` (commit `161ac65`), so `ezb` is already present and `crossref` correctly absent (removed as UNIXREF‑only). Nothing repo‑specific to add.
- [x] **3.3** Added K10plus + swisscovery to CrispLib SRU table.
- [x] **3.4** Fixed in CrispLib (`10f8e58`). The broken `contains()`/`text()`/`local-name()` XPath was confined to `_generic_parse` (the rich `parse_marcxml`/`parse_dublin_core`/`parse_rdfxml` already iterate). Those predicates silently raised "invalid predicate" (caught), so DC records whose ISBN/ISSN/URL lived in `<dc:identifier>` text got none — replaced with Python‑side iteration over namespace‑agnostic `<identifier>` elements + a namespace‑agnostic `<title>` fallback. New offline test (7 pass).

## Phase 4 — citer (Python) fixes

- [x] **4.1** Widened `search.py` SRU_ENDPOINTS from DNB+BnF to the full working set (dnb, bnf, zdb, loc, kb+x-collection, bibsys, k10plus, swisscovery) + wired `query_params`. **Live‑validated k10plus end‑to‑end via citer CLI.** (The `SRU_ENDPOINTS` in `lib/sru_client.py` is dead/unused — left as‑is.)
- [x] **4.2** IxTheo added a JS **proof‑of‑work** anti‑bot wall (`sha256(nonce+ts+i)` startswith `0000` → `pow_token` cookie, 30 min) that broke scraping in **all three** repos (plain requests get the challenge page). Fixed in citer (`cd6c739`), CrispLib (`7fe2438`), and CrispZotLib (`54e0d3b`, `ixtheoPow.ts` via Web Crypto). Verified live end‑to‑end through CrispLib's `IxTheoClient` (`search('Habermas')` → 2181 hits, was 0).
- [x] **4.4** IxTheo **changed the PoW scheme again** (issue #26, weekly canary failing since 2026‑07‑13): the message became `sha256(nonce + i)` (no `ts`), difficulty became a leading‑zero‑**bit** count (`DIFFICULTY_BITS = 17`) instead of a `0000` hex prefix, and the nonce is now **server‑issued and single‑use** (a locally invented nonce — or a reused `pow_token` sent without the session cookies — is rejected). Re‑worked `ixtheoPow.ts` (`parseIxTheoChallenge` + `solveIxTheoChallenge`) and replaced the cached‑token approach in `searchService.ts` with `ixtheoFetch`, which detects the challenge page, solves its nonce, and retries with the fresh token while keeping a cookie jar for the server session. **Live‑verified** (`LIVE_PROBE=1 vitest run … -t IxTheo` passes). The sibling copies were re‑worked too: CrispLib `ixtheo_library.py` and citer `lib/ixtheo_client.py` (`_solve_pow_cookie` now fetches the challenge for a server‑issued nonce, solves on leading zero bits, and sets `pow_token` on the `requests.Session`, which also carries the server's `hmac` cookie). Both **live‑verified**: `search('Habermas')` → 2080 hits.
- [!] **4.3** Decided: citer **stays identifier‑focused** (DOI/ISBN/PMID/OCLC resolution) — no OAI harvest added. OAI is a bulk‑harvest protocol that doesn't fit citer's single‑citation model; the SRU set already covers catalogue search there.

## Phase 5 — Cross‑repo parity & tests

- [x] **5.1** Shared **endpoint manifest** live: CrispZotLib is canonical (`endpoints.ts` re‑exports `endpoints.json`), CrispLib + citer load the same file, and `scripts/sync-endpoints.sh` keeps all three byte‑identical (`--check` verifies parity — now clean across all repos after the B3Kat/ÖBV sync).
- [x] **5.2** Record/replay landed for the SRU MARC path: `test/sruMarcReplay.test.ts` parses a **real captured** DNB response (`test/fixtures/dnb-marcxml-response.xml`) through the actual `parseMarcXml` fully offline (@xmldom + a `Node.ELEMENT_NODE` shim; no XPath engine, since `parseMarcXml` delegates to the `doc.evaluate`-free `indexMarcRecord`). The replay immediately caught a real bug (German `$e='Verfasser'` mis‑filed as contributor — fixed, see 5.3). The OAI/DC paths still use `doc.evaluate` and would need an `@xmldom` XPath shim for the same treatment — deferred.
- [x] **5.3** Parity audited across the four dimensions:
  - **Endpoints** — identical by construction: one shared `endpoints.json` (5.1), `sync-endpoints.sh --check` clean across all three.
  - **Query‑index mapping** — same source (`examples` in the manifest); CrispZotLib's `SRU_INDEX_FAMILIES` reproduces the DNB/ZDB/BnF strings the others derive from examples. Generated queries live‑verified for dnb/zdb/bnf/k10plus/b3kat/obv.
  - **Parse fields** — found + fixed a divergence: the `Verfasser` author‑relator bug existed in both CrispZotLib (`46e330a`) and CrispLib (`580c38c`); both now map verf/author/autor/creator → author, each with an offline test.
  - **IxTheo access** — the proof‑of‑work bypass (4.2) is implemented identically in all three, verified live via CrispLib's client.
  - Remaining gap: no single harness asserts byte‑identical BibTeX/RIS output across the TS and Python formatters on a shared fixture set — that cross‑language golden‑file comparison is the natural next parity step.

---

## Phase 6 — Performance & hardening (2026‑07‑03)

Internal optimization pass — no endpoint or user‑facing behaviour changes. Gate: `tsc` clean · 44 vitest pass (+6 new) · eslint clean · bundle builds.

- [x] **6.1 Shared HTTP timeout + retry.** New `librarySearch/httpUtils.ts` — `fetchWithTimeout(url, init, timeoutMs, retries)` with an `AbortController` timeout **and** exponential‑backoff retry (network errors / timeouts / 5xx). Wired into all 5 `oaiClient` fetches + the `sruClient` fetch (`retries=2`); the two pre‑existing copies in `searchService`/`identifierResolver` collapsed onto it. Extends 2.11 (was IxTheo‑only) to every client — a hung catalog can no longer stall a search indefinitely (the `timeout` field was stored but never applied).
- [x] **6.2 SRU MARCXML parse: one‑pass index.** `parseMarcXml` ran `doc.evaluate('.//*[local-name()=…]')` (full subtree scan) on each of ~30 field lookups per record. New pure, exported `indexMarcRecord()` walks the record once (namespace‑agnostic via `getElementsByTagNameNS`/`localName`, no `doc.evaluate`). 4 dead XPath helpers removed. Now offline‑testable → `test/marcIndex.test.ts` (6 cases); previously zero coverage. Unblocks the SRU half of 5.2.
- [x] **6.3 IxTheo detail HTML: hoist NodeList.** `parseIxTheoDetailPageHtml` re‑ran the same `querySelectorAll('.description-tab … th')` ~13×/record; resolved once and shared.
- [x] **6.4 Dead code / dedup.** Removed the duplicated `createStyledDialog` from `searchDialog.ts` (now imports `utils/dialogUtils`), dead `showDebugDialog`, and the `find_script*.sh` scratch scripts. Bundle 397,453 → 393,394 B.
- [x] **6.5 CI.** Added a `test` job (`npm test` was never run in CI); fixed the build artifact path (`build` → `.scaffold/build/*.xpi`, which was archiving nothing); `npm install` → `npm ci` across all workflows.
- [x] **6.6 OAI DNB N+1.** Done: live‑verified against services.dnb.de that `ListRecords` returns full metadata (50/page) + resumptionToken in ONE request (HTTP 200, no 413, even on a wider date window) — the 413 fear was misattributed (413 = request‑too‑large, irrelevant to GET‑verb OAI). Rerouted DNB through the standard `ListRecords` path (forced date range + default `dnb` set retained), gaining pagination and cutting ~51 requests → 1. Removed the dead `searchWithIdentifiers` (‑112 lines).
- [x] **6.7 Repo‑wide Prettier drift.** Resolved: `prettier --check .` passes (repo reformatted along the way; `coverage/` added to `.prettierignore` in 7.5) and the `lint` CI job is green on main (verified 2026‑07‑04).

---

## Phase 7 — Guarding parity & closing coverage gaps (planned 2026‑07‑03)

Everything above is point‑in‑time verified; Phase 7 makes the guarantees _stay_ true.

- [x] **7.1 Cross‑language golden‑file parity harness** (the gap named in 5.3). DONE: 15 shared fixture records (`test/fixtures/parity/records.json`, chosen to hit every known divergence point — ISBD slash titles, series‑ISSN books, missing document_type, BibTeX specials, role markers, corporate/mononym names, multiline abstracts) + BibTeX/RIS goldens generated from the TS formatters (`UPDATE_GOLDENS=1 npx vitest run test/formatterParity.test.ts`). Asserted byte‑for‑byte by `test/formatterParity.test.ts` (33 tests) AND CrispLib's `test_formatter_parity.py` (31 tests); fixtures canonical here, synced via the generalized `scripts/sync-endpoints.sh`. Convergence fixes the harness forced: **CrispLib** got the 2.8/2.15 fixes it was missing (BibTeX escaping via shared `escape_bibtex`, `\s+/\s+` ISBD title rule, journal‑title→`@article` fallback, single type‑appropriate RIS `SN`, RIS `VL/IS/SP/DO/JO` — volume/issue/pages/DOI were silently dropped before, RIS newline sanitization); **both** repos got corporate‑aware + role‑marker‑stripped RIS `AU/ED` names ("United Nations" no longer flips to "Nations, United" — the 2.9 bug class existed in both RIS exports) and role‑marker stripping in TS BibTeX creator fields (Python already had it).
- [x] **7.2 Scheduled endpoint health probe.** DONE: `test/live/endpointHealth.test.ts` (env‑gated via `LIVE_PROBE=1`, skipped in the offline suite) replays each SRU endpoint's own `examples.title` query verbatim (requires numberOfRecords > 0), checks OAI `Identify` + that `ListMetadataFormats` still offers the `defaultMetadataPrefix` (catches Crossref‑style "host alive, format gone" rot), and canaries IxTheo by solving the real PoW via the plugin's own `solveIxTheoPow` and requiring result markers. `.github/workflows/endpoint-health.yml` runs it Mondays 05:17 UTC (+ manual dispatch) and opens/refreshes a "Endpoint health probe failing" issue with the failing checks on breakage. Validated live 2026‑07‑03: all 20 probes green (IxTheo PoW solve ≈ 9 s). CI‑vantage caveat (found via issue #23, fixed 2026‑07‑04): `kb` (http‑only, resets cloud connections) and `b3kat` (port 5661 filtered) are unreachable from GitHub runner IPs while fine for real users — the probe retries once and skips those two on runners only (`GITHUB_ACTIONS` guard); local `npm run probe:endpoints` still covers them.
- [x] **7.3 OAI/DC offline replay** (deferred half of 5.2). DONE — nuance: the OAI path used `querySelectorAll("dc\\:title, title, *|title")` unions (not `doc.evaluate` as 5.2 assumed), which @xmldom equally lacks; the effective semantics were "match by localName in any namespace", so the parsers were rewritten onto plain namespace‑agnostic DOM walking (`childNodes`/`localName`, no selector engine — same behavior in Zotero and @xmldom). Record shaping now lives in pure `oaiRecordParser.ts` (`processOaiRecordElement`/`parseOaiDublinCore`/`parseOaiGeneric` + envelope helpers); `OAIClient` delegates. Replay tests (`test/oaiDcReplay.test.ts`, 13 tests) parse two REAL captured ListRecords responses: DNB `dnb:reiheC` (50 records — "Place : Publisher" split, ISBN validated out of "978‑3‑86514‑008‑1 keine Bindung", resumptionToken/completeListSize) and DOAJ (29 records incl. 3 real deleted ones skipped per 2.13, bare unprefixed ISSNs checksum‑detected) + synthetic role‑marker/`dc:source` cases.
- [x] **7.4 Testability‑first decomposition.** DONE for every parse path. OAI via 7.3 (`oaiClient.ts` 1,667 → 1,027, shaping in the pure `oaiRecordParser.ts`); MARC via 6.2 (`indexMarcRecord`); and now the **SRU DC/RDF/generic** path — the last one still on `doc.evaluate` + prefixed XPath unions (`./foaf:primaryTopic | …`, `.//rdf:Description[not(@rdf:nodeID)]`, `dcterms:type→dc:type→rdf:type`). Extracted to the pure `sruRecordParser.ts` (`parseSruDublinCore`/`parseSruRdfXml`/`parseSruGeneric` + `getResourceAttribute`/`cleanPersonName`); `sruClient` delegates and shed ~490 lines (its `doc.evaluate` `findElement`/`findElements` now serve only the SRU envelope). Kept the walk **namespace‑aware** (not localName‑only like OAI): `type`/`subject` share a localName across namespaces and resolve by priority — matching on localName alone would silently reorder them (a synthetic test locks this in). Replay tests (`test/sruDcRdfReplay.test.ts`, 17) parse two REAL captured responses fully offline via @xmldom: BnF dublincore (5 dc records — French role‑phrase/life‑date stripping, ISBN pulled from "ISBN 2212116772" not the EAN, first‑of‑several `dc:title`) and DNB RDFxml (5 records — `rdau:P60327` statement‑of‑responsibility → authors, `bibo:isbn13`, `isbd:P1053` extent→pages, rdf:type Document + ISBN → Book, the foaf/umbel/rdau URL union in order). Remaining untested surface is only the Zotero‑bound `searchService` IxTheo HTML shaping + `searchDialog` UI glue, which need a live Zotero (per 7.5a) — no offline‑extractable parse logic left.
- [x] **7.5 Small hardening.** DONE. (a) `npm run test:coverage` (@vitest/coverage‑v8, src‑scoped): pure modules well covered (recordUtils 100% lines, formatters 76%, oaiRecordParser 62%, sruClient 24% via marcIndex+replay); the 0% files are Zotero‑bound UI/network glue that needs a live Zotero, matching the 7.4 assessment. Also added `npm run probe:endpoints` for the 7.2 probe. (b) `fetch-depth: 0` dropped from all 3 CI jobs (kept in release.yml, which may need tags/history). (c) new `sync-check` CI job shallow‑clones the public CrispLib + citer repos and runs `sync-endpoints.sh --check` — a shared‑file edit without a sync (or an unpushed sibling) turns the build red. Note: this job needs the CrispLib parity‑fixture commit pushed to GitHub before it passes.
- [x] **7.6 Sibling CI (parity enforced at the source).** DONE. The parity guarantee was enforced asymmetrically — only CrispZotLib gated tests on push, so a CrispLib parity‑golden regression surfaced only in CrispZotLib's _weekly_ `sync-check` (up to a week late), and citer's SRU‑parser changes ran through no CI at all. Added minimal GitHub Actions `test` workflows to both siblings. **CrispLib** (`CrispStrobe/CrispLib`#1): had no dependency manifest either, so added `requirements.txt` (`requests` + `beautifulsoup4`; parsing is stdlib `xml.etree`) and a workflow that runs the full suite on push/PR — 39 tests incl. `test_formatter_parity.py`. **citer** (`CrispStrobe/citer`#1): its full suite isn't offline‑green (21 upstream citation‑scraping tests — doi/isbn_oclc/pubmed/googlebooks/urls/test_fa — replay cached fixtures not all present in the fork and otherwise hit live services, + a stale `test_app.py`), so the workflow is scoped to the fork's own offline contract tests (`sru_client_test.py` + `app_contract_test.py`, 11 tests, network‑blocked via `pytest‑socket`) — the parity‑relevant surface. Both verified green in clean venvs before pushing.

---

## Phase 8 — Cross‑repo optimization pass (2026‑07‑04)

An audit of all three repos for further optimization surfaced **two real bugs** — both from parser source that drifted between CrispLib and citer with nothing guarding it — plus cleanup.

- [x] **8.1 citer `Verfasser` author bug.** citer's `parse_marcxml` lacked the author‑relator branch CrispLib + CrispZotLib have (PLAN 5.3): a MARC 100/700 `$e="Verfasser"` — the standard German author relator used by **every** German SRU endpoint citer gained in 4.1 (DNB/K10plus/B3Kat/ÖBV) — was misfiled as a _contributor_ instead of an author, so the primary author of any German‑catalogued book came out wrong. Added the `verf/author/autor/creator → author` branch to both the 100 and 700 loops.
- [x] **8.2 `Herausgeber` editor bug (all three repos).** The MARC `$e` editor matcher only caught `edit`/`hrsg`/`hg` (abbreviations), so the full German word "Herausgeber" (what DNB actually emits) fell through to a generic contributor instead of `editors`. Added `herausg` to the editor pattern in CrispZotLib (`sruClient.ts`), CrispLib, and citer. Surfaced by the new parity guard (8.4) the moment it ran.
- [x] **8.3 citer cleanup.** Removed the 90‑line dead `SRU_ENDPOINTS` table in `lib/sru_client.py` (PLAN 4.1 flagged it; zero references). Fixed two invalid escape sequences `"\&"`/`"\%"` in `ixtheo_client.py:944,1007` (a `DeprecationWarning` today → `SyntaxError` in a future Python) via raw strings — same runtime value.
- [x] **8.4 Parser‑parity guard (closes the gap that hid 8.1/8.2).** The weekly `sync-check` compared `endpoints.json` + formatter goldens but never PARSER source — which is exactly how the relator bugs drifted undetected. New shared golden `test/fixtures/parity/parser-records.json` (canonical here; 4 cases: Verfasser+Herausgeber+Übersetzer book, serial‑773 journal article, corporate‑110, BnF DC roles) carries the agreed parsed‑field output, synced to CrispLib + citer via `sync-endpoints.sh`. Asserted by `test_parser_parity.py` (CrispLib), `tests/parser_parity_test.py` (citer), and the DC cases by `test/parserParity.test.ts` here (the canonical repo validates the golden it hosts). After the fixes, all three parse the fixtures **byte‑identically** (CrispLib 43 tests, citer parity 4 + contract 6, CrispZotLib 136).
- [x] **8.5 Eliminate the Python parser duplication.** DONE. Extracted `BiblioRecord` + the name/type helpers (`clean_person_name`/`_RELATOR_WORDS`, `map_dc_type`, `infer_document_type`) + the three SRU parsers (`parse_dublin_core`/`parse_marcxml`/`parse_rdfxml`) into a single canonical `CrispLib/sru_shared.py` (1,620 lines), byte‑synced to `citer/lib/sru_shared.py` via `sync-endpoints.sh`. Both repos now `import` those and register them on their own `SRUClient` (kept local, along with each repo's SRU search glue + BibTeX/RIS formatters); `sru_library.py` shed 2,913→1,281 lines and `sru_client.py` 2,748→1,219. The two repos run the **same parser file**, so drift is now impossible, not merely guarded (8.4 remains as a cross‑check). Verified: CrispLib 45 tests, citer 17 (parser‑parity 6 + sru contract 6 + app contract 5) — all green — plus a live smoke through the shared parsers (DNB books, hebis namespace‑less MARC, BnF AV typing). The parse bodies were confirmed dependency‑clean first (AST: they reference only `re`/`logger`/`BiblioRecord`/the helpers — the `SRUClient` refs were all `@register_parser` decorators, i.e. glue).

### 8.6 — Live 20‑record parse audit + fixes (2026‑07‑04)

Ran live 20‑record searches across every parse path (RDF/DC/MARC) and material category. **Parsing itself is solid: 20/20 parsed at every endpoint, no drops.** The audit found the leaks were in the record→Zotero handoff + one endpoint‑specific parse bug, all now fixed and guarded.

- [x] **8.6 hebis endpoint + namespace‑less MARCXML.** Added **hebis** (`http://sru.hebis.de/sru/DB=2.1`, PICA/CBS, `pica.*` — the last big German academic union not covered; title/author/isbn verified live). It returns **namespace‑LESS** MARCXML (`<record>/<datafield>` with no MARC21 namespace). The TS plugin already handled this (`getElementsByTagNameNS("*", …)` — locked in via a new `marcIndex.test.ts` case), but the **Python** parsers' prefixed XPath `.//marc:datafield` matched nothing → every field empty. Fixed CrispLib + citer `parse_marcxml` to detect the datafields' actual namespace and rebind the `marc` prefix (empty for hebis, MARC21‑slim for DNB/K10plus — no double‑count for marcxchange). hebis is http‑only → added to the 7.2 probe's cloud‑vantage skip set (like `kb`/`b3kat`).
- [x] **8.7 AV typing via `dc:type`.** The DC parser ignored `dc:type` entirely, so BnF films/audio/maps fell through to `Book` and imported as books (measured: BnF `cinéma` = 20/20 "book"). Added a shared `mapDcType`/`map_dc_type` (moving image→Video, sound→Audio, still image→Image, cartographic→Map, software/dataset) read from `dc:type` in `parseSruDublinCore` (TS) + `parse_dublin_core` (CrispLib, citer), slotted above the isbn/format fallback. Now BnF `cinéma` → `videoRecording: 2, audioRecording: 4, book: 14`. New golden case `dc_film_av_type` + `mapDcType`/`mapRecordToItemType` unit tests.
- [x] **8.8 Zotero handoff: contributors / extent / extra URLs.** `integration.ts` (and the pure `zotero` formatter) mapped only authors/editors/translators to creators, silently dropping the `contributors` list — corporate co‑authors, film crew, thesis advisors (measured: a BnF film lost 6 of 7 creators; a LoC video imported with **zero**). Now contributors → Zotero `contributor` creators (corporate names single‑field), `extent` → `numPages` for book/thesis/report, and secondary URLs (only `urls[0]` filled `url`) → the `Extra` field. Covered by `test/zoteroMapping.test.ts`.
- [x] **8.9 Z39.50 — decided against.** The Zotero plugin technically cannot (sandboxed JS is HTTPS‑only, no raw TCP/port 210), and German libraries have already migrated off it (DNB dropped Z39.50 in April 2012; SRU is the LoC successor). Every large German union is covered via SRU (DNB, ZDB, K10plus = GBV+SWB, B3Kat, ÖBV, now hebis). Z39.50 would add a heavy legacy dep (PyZ3950/yaz) for ~zero new coverage — not worth it. More German reach = more SRU endpoints, not Z39.50.
- [x] **8.10 `cleanPersonName` — BnF French names.** The name cleaner stripped only a short English/German relator list and required the life‑date paren at end‑of‑string, so BnF creators like `"Tornatore, Giuseppe (1956-....). Réalisateur"` came back **unchanged** (measured: affects most BnF records). Rewrote `cleanPersonName`/`clean_person_name` (all three repos, byte‑identical + guarded by the `dc_film_av_type` golden) to strip life‑date parentheticals **anywhere** (incl. the `(1956-....)` open form and `"(1963-.... ; actrice)"` qualifiers) and match an expanded FR/DE/EN controlled relator vocabulary (Réalisateur/Compositeur/Acteur/Scénariste/… + Herausgeber/Übersetzer/… ). Explicitly does **not** truncate ordinary period‑bearing names — `"Smith, J. R."` and `"King, Martin Luther, Jr."` survive (unit‑tested).
- [x] **8.11 OAI `dc:type` AV typing.** The OAI DC path had the same gap (Europeana/DDB feeds are full of AV & images); CrispZotLib's OAI parser ignored `dc:type` and CrispLib's left `document_type` **unset entirely**. Wired the shared `mapDcType`/`map_dc_type` into `oaiRecordParser.ts` and CrispLib `oai_pmh_library.parse_dublin_core` (the latter now also falls back through `infer_document_type` so OAI DC records are typed at all). Synthetic + replay tests: moving image→Video, sound→Audio, text+ISBN still→Book. (citer has no OAI harvest per 4.3.) Contributors from OAI already benefit from the 8.8 import‑path fix.

### 8.12 — Validate the Zotero handoff against the live schema (2026‑07‑04)

The 8.7/8.8 handoff fixes were verified only through the pure functions; the actual `integration.ts` import (`setField`/`setCreator`) was never exercised. Added `scripts/validate-zotero-schema.mjs` (`npm run validate:zotero`) that checks every field + creator type the import path sets against a **running Zotero's** live schema (`127.0.0.1:23119`). It immediately caught **two real silent‑drop bugs**, both now fixed:

- [x] **8.12a `numPages` on `report`.** 8.8 set `numPages` for book/thesis/**report**, but `report` has no `numPages` field → `setField` silently dropped it. Restricted to book/thesis (both verified to have it). Fixed in `integration.ts` + the pure `zotero` formatter.
- [x] **8.12b Invalid creator types on non‑book items.** `getID(name)` only checks the type name exists **globally**, not that it's valid for the item type — so `author`/`editor`/`translator` on a `videoRecording` (whose creators are director/castMember/…) passed the old guard, and `setCreator` then **throws and loses the whole item**. My 8.7 AV‑typing fix newly triggered this (films are now `videoRecording`, not `book`). Now the code validates via `isValidForItemType` and falls back to the item type's **primary** creator type (film author→director, audio→performer, artwork→artist, map→cartographer, software→programmer; `contributor` stays valid everywhere). `npm run validate:zotero` is green after the fix.
- [x] **8.12c Dry‑run import on live data → identifiers preserved.** The local API is read‑only (`POST /items` → "Endpoint does not support method"), so real item creation needs the loaded plugin. Next best: a **dry‑run** that fetches 100 REAL records (BnF/DNB/K10plus/ZDB/hebis), runs them through the exact `integration.ts` mapping (item type + fields + the 8.12b creator resolution), and validates every produced field/creator against Zotero's live schema. Confirmed **zero creator rejections** on real data, and surfaced a minor drop: base identifiers on types lacking them (`DOI` on a book, `ISSN` on a serial‑as‑book, `publisher` on a film) were silently lost. Fixed — `integration.ts` now rescues `DOI`/`ISSN`/`ISBN`/`publisher` into the `Extra` field (Zotero convention) when the native field is unavailable; dry‑run then clean across all 100.
- [x] **8.13 OAI name cleaning.** CrispLib's OAI `parse_dublin_core` only stripped `[Übersetzer]`‑style bracket roles, not life dates — its creator names now run through `clean_person_name` too (`"Habermas, Jürgen (1929-2026)"` → `"Habermas, Jürgen"`).
- [x] **8.14 Hardening.** `sync-check` CI now re‑clones + retries (3× / 45 s) so a shared‑file change landing in the siblings seconds after this repo no longer false‑reds; a real drift still fails all attempts. Version bumped 0.1.8 → **0.2.0** with a new `CHANGELOG.md`.

---

## Verified reference data (2026‑07‑03, live)

- Zotero local API: `http://127.0.0.1:23119/api/users/0/…` (enable: Settings → Advanced → "Allow other applications on this computer to communicate with Zotero").
- Z39.50: **not usable from the plugin** (sandboxed JS = HTTPS only, no raw TCP/port 210). Use SRU successors (K10plus, swisscovery, Alma zones). Python repos _could_ use Z39.50 via yaz/PyZ3950 but SRU is preferred.

## Open handover — Endpoint health red (2026-11-29)

The weekly **Endpoint health** workflow (`.github/workflows/endpoint-health.yml`,
Mondays 05:17 UTC, runs `test/live/endpointHealth.test.ts`) has been red since
2026-11-27 for two independent reasons. CI on `main` is green; only this live probe fails.

Already done (commit `da819a9`): transient 423/429/503 answers are retried
three times (5 s, 15 s pauses, Retry-After capped at 30 s), 423 on a runner
skips like 429, and the SRU fetch timeout is 30 s. Do not add more retries.

### Task 1 — IxTheo proof-of-work canary (external outage, no code change)

- Symptom: `IxTheo proof-of-work canary (live) > solves the PoW wall and a
search returns result markers` fails with `fetch failed`.
- Cause: ixtheo.de, relbib.de and krimdok (University of Tübingen,
  134.2.5.110/.111) are down; the route dies at the university edge router.
  The operators announced the outage themselves on 2026-11-27.
- Next step: check `curl -sI https://ixtheo.de/` (expect HTTP 200). Once it
  answers, dispatch the workflow (`gh workflow run endpoint-health.yml`) and
  confirm the canary passes. If it still fails while the site is up, the PoW
  wall changed: compare the live challenge page with the solver in the test.
- Do not skip or delete the canary because of the outage.

### Task 2 — KITopen OAI fails only on GitHub runners

- Symptom: `OAI-PMH endpoint health (live) > kitopen: Identify answers and
default metadata prefix is offered` fails with `fetch failed` on the runner.
  The same Identify request answers HTTP 200 from a desktop and from a
  data-centre VPS (checked 2026-11-27 and 2026-11-29).
- Next step: read the next scheduled run. If KITopen fails there again, add a
  runner-only skip for it, mirroring the existing SRU one:
  `CLOUD_BLOCKED_SRU` + `ON_RUNNER` + `it.skipIf(...)` near the top of
  `test/live/endpointHealth.test.ts`. Add a `CLOUD_BLOCKED_OAI` set
  (`["kitopen"]`) used the same way in the OAI block, with a comment giving the
  date and the reason ("blocks GitHub runner addresses; works elsewhere").
  If it passes, do nothing.
