# Zotero Library Search Plugin

This plugin allows you to search various library catalogs and repositories directly from Zotero using standard protocols like SRU, OAI-PMH, and IxTheo, and import the results directly into your library. It is self-contained and does not require any external script or Python installation. (See other github branch for leveraging the CrispLibCat python script.)

## Features

- Search multiple library catalogs using SRU, OAI-PMH, or IxTheo protocols.
- Choose from various endpoints including national libraries, large union catalogues (K10plus, swisscovery), and specialized repositories.
- Resolve a known identifier (DOI, PMID, ISBN, or URL) straight to a citation record.
- Import search results directly into your Zotero library, with correct item-type detection and per-item error isolation.
- Support for Zotero's dark and light themes.
- Self-contained: No Python or external dependencies required.

## Installation

1.  Download the latest release `.xpi` file from the [Releases](https://github.com/CrispStrobe/CrispZotLib/releases) page.
2.  In Zotero, go to `Tools` → `Plugins`.
3.  Click the gear icon and select "Install Plugin From File...".
4.  Select the downloaded `.xpi` file and click "Install".
5.  Restart Zotero if prompted.

## Configuration

In Zotero Settings → Library Search, enable debug mode if you need diagnostics.
It defaults to off for new installations. No Python installation or script paths are required.

The toolbar button belongs to each library tab in Zotero 11. Select the destination
before importing. When several collections or libraries are selected, choose one
destination for the batch. Cancel keeps the results open without saving anything.
If all library tabs are closed, open one before importing.

## Usage

1.  Click the "Search Libraries" button in the Zotero toolbar (icon looks like a magnifying glass over books) or go to `Tools` → `Library Search`.
2.  In the "Library Search" dialog:
    - Select the `Protocol` (SRU, OAI-PMH, or IxTheo).
    - Select the `Endpoint` (e.g., dnb, k10plus, loc).
    - For SRU, you can optionally select a specific `Schema Format` or leave it as "Endpoint Default".
    - Enter your search terms (Title, Author, ISBN/ISSN).
    - Set the `Max Results` you want to retrieve per page.
3.  Click "Search".
4.  A "Search Results" dialog will appear.
    - Use the checkboxes to select items.
    - Use the `< Previous` and `Next >` buttons to navigate through results if more than one page was found.
    - Click "Import Selected" to import only the checked items.
    - Click "Import All" to import all items currently displayed on the page.
    - Click "Cancel" to close the dialog without importing.

## Supported Protocols and Endpoints

Endpoint URLs were verified live in July 2026; several stale endpoints were repaired or replaced, and a few new union catalogues were added. The endpoint list is a shared manifest (`endpoints.json`) reused across the sibling CrispLibCat / citer projects.

### SRU (Search/Retrieve via URL) Endpoints:

- **dnb**: German National Library
- **bnf**: French National Library
- **zdb**: Journal Database (Zeitschriftendatenbank)
- **k10plus**: GBV+SWB union catalogue (covers most German academic libraries)
- **b3kat**: Bibliotheksverbund Bayern + KOBV (Bavarian + Berlin-Brandenburg union catalogue)
- **swisscovery**: SLSP, Swiss academic union catalogue
- **obv**: Austrian Library Network (OBVSG / Alma)
- **loc**: Library of Congress (SRU gateway on port 210 — verified working, but some networks block port 210)
- **kb**: National Library of the Netherlands (GGC)
- **bibsys**: Norwegian academic libraries (BIBSYS/Alma)

_(Trove was removed: it no longer offers open SRU and now requires a personal API key.)_

### OAI-PMH (Open Archives Initiative) Endpoints:

- **dnb**: German National Library OAI
- **europeana**: European Digital Library
- **ddb**: German Digital Library
- **harvard**: Harvard Library
- **mit**: MIT DSpace
- **kitopen**: Karlsruhe Institute of Technology
- **arxiv**: ArXiv open access repository
- **doaj**: Directory of Open Access Journals
- **ezb**: Elektronische Zeitschriftenbibliothek (Regensburg), ZDB holdings

### IxTheo (Index Theologicus) Formats:

_(Searches IxTheo via HTML scraping and fetches details in the chosen format)_

- **ris**: RIS format export
- **marc**: MARC format export
- **html**: HTML detail page parsing

## Troubleshooting

- If searches fail, double-check that the selected `Endpoint` is appropriate for the chosen `Protocol`.
- Ensure your search terms are correctly formatted for the specific endpoint (some use specific prefixes like `TIT=`, others use quotation marks). Refer to the endpoint's documentation if unsure.
- Check Zotero's debug output for more detailed error messages (`Help` → `Debug Output Logging` → `Enable`).
- Ensure you have a stable internet connection.

## Building from Source

1.  Clone the repository: `git clone https://github.com/CrispStrobe/CrispZotLib.git`
2.  Navigate into the directory: `cd CrispZotLib`
3.  Install dependencies: `npm install`
4.  Build the plugin: `npm run build`
5.  The built `.xpi` file will be at `.scaffold/build/library-search.xpi`.

## Copy references to CrispOffice

In Zotero 11, select bibliographic items and choose **Tools → Copy references
for CrispOffice (CSL JSON)**. Paste the result into CrispOffice's CSL JSON
import tab. The plugin uses Zotero's own CSL converter. It skips selected
child items, checks the 500-reference and 1 MiB UTF-8 limits before copying,
and includes each item's Zotero URI as both its ID and a URI alias.

The installed XPI runs JavaScript compiled from TypeScript. It needs neither
Python nor Node. The optional CLI hosts below start Zotero with a temporary
profile and the same JavaScript driver. They do not expose an HTTP endpoint.

### Where the two applications meet

| Task                    | CrispZotLib                                                                    | CrispOffice                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Discover references     | Search SRU, OAI-PMH and IxTheo, resolve identifiers and import into Zotero     | Search a local Zotero library or the web API, or import CSL JSON                                |
| Cite in a document      | Export selected CSL records with profile-specific Zotero URIs                  | Store citation metadata and URIs, edit citations and bibliographies, handle Word and ODT fields |
| Move research materials | Archive a dedicated CLI library with memberships, files, notes and annotations | Insert selected notes and annotations into a document                                           |

The [CrispOffice importer](https://github.com/CrispStrobe/CrispOffice/blob/9e6ea8242de69c4e8f28af2a0dcb04d67b55d7e3/packages/quds_office_editor/lib/src/embed/word_zotero_format.dart)
accepts a CSL array. The [Zotero client](https://github.com/CrispStrobe/CrispOffice/blob/9e6ea8242de69c4e8f28af2a0dcb04d67b55d7e3/packages/quds_office_engine/lib/src/zotero/zotero_client.dart)
handles connected access separately. A pasted reference works offline. Refresh
requires access to the matching library. A restored CLI library keeps item keys
but may have a different local user identity. Use the original desktop selection
for citations that must link back to that desktop profile.

## Run Zotero without a desktop

Build once with `npm ci && npm run build`. The launchers use the official
Zotero executable. Tested with Zotero 11 on Linux x86-64.

### One command set for Python, TypeScript and Dart

Use any of these prefixes with the commands below. Put global options before
the command. All three use the same plugin driver for Zotero operations.

| Entry point                         | Runtime                                                            |
| ----------------------------------- | ------------------------------------------------------------------ |
| `python3 scripts/zotero-cli.py`     | Python 3.10+ standard library, streaming archive I/O               |
| `node scripts/zotero-cli.mjs`       | Node 24.2+ with npm dependencies, native TypeScript archive module |
| `dart scripts/zotero-cli.dart`      | Dart 3 with the Node host above, no Python                         |
| `dart scripts/dart/bin/zotero.dart` | Native Dart 3.12+ on Linux, no Node or Python                      |

The `scripts/zotero-cli.dart` entry point forwards arguments and streams without a shell. Dart
callers can also import `ZoteroClient` and use `runJson` or `stream`. For
standalone Dart archive processing without Node, use the
[CrispOffice library engine](https://github.com/CrispStrobe/CrispOffice/blob/main/docs/zotero-support.md).
The Node host and native Dart engine limit archives to 256 MiB and 50,000
stored files. Use the Python host for larger libraries. All limit the
manifest to 64 MiB.

```sh
node scripts/zotero-cli.mjs --library research export research.zip
dart scripts/zotero-cli.dart verify research.zip
python3 scripts/zotero-cli.py select research.zip --collection ABCD2345 --output selected.zip
node scripts/zotero-cli.mjs select selected.zip --item EFGH2345 --csl > references.json
dart scripts/zotero-cli.dart compare research.zip selected.zip
dart scripts/zotero-cli.dart --library restored restore selected.zip
```

`select` verifies the entire input offline. Repeat `--item` for several keys.
A collection filter uses direct members. The ZIP retains all their memberships,
ancestor collections, files, unresolved links, notes and PDF annotations. A
missing requested item fails the selection. CSL uses embedded Zotero metadata
when available and local IDs for older records. Select up to 500 citations
within 1 MiB. Run `python3 test/cli_parity_test.py` locally on Linux with
all three runtimes and the Dart dependencies installed to exercise the driver contract and ZIP round trips using
a mock process. This does not start Zotero or require a network connection.

### Native Dart launcher for Linux

After building or obtaining the XPI, the native host runs the plugin directly
in Zotero without a Node or Python runtime. It requires Dart 3.12+ to build,
Linux util-linux and coreutils at runtime. Keep the executable in
the location below so it can find the shared JavaScript driver and settings.
Set `ZOTERO_BIN` or pass `--zotero PATH`. Use `--xpi FILE` for a prebuilt plugin.

```sh
(cd scripts/dart && dart pub get && dart compile exe bin/zotero.dart -o .dart_tool/zotero)
export CRISPZOT_DART_BIN="$PWD/scripts/dart/.dart_tool/zotero"
"$CRISPZOT_DART_BIN" smoke
"$CRISPZOT_DART_BIN" search --endpoint dnb --title Kafka --limit 2
"$CRISPZOT_DART_BIN" --library research create-collection "Medieval"
"$CRISPZOT_DART_BIN" --library research import books.json
"$CRISPZOT_DART_BIN" --library research csl > references.json
"$CRISPZOT_DART_BIN" --library research export research.zip
"$CRISPZOT_DART_BIN" verify research.zip
"$CRISPZOT_DART_BIN" --library restored restore research.zip
"$CRISPZOT_DART_BIN" --library restored verify research.zip
```

For development, run `dart scripts/dart/bin/zotero.dart` after `dart pub get`
in `scripts/dart`. The native host also supports `resolve`, `collections`,
`list`, `attach` and `attachments`. The existing `scripts/zotero-cli.dart`
launcher remains available for Node users. Both launchers handle the same
ZIP commands. Native Dart uses the CrispOffice portable library engine for
offline `verify`, `compare` and `select`. Export and restore run Zotero.
Restore requires a new directory and checks a second Zotero snapshot before
publishing. The parity suite
uses the compiled host if `CRISPZOT_DART_BIN` is set and Dart source otherwise.

### Node launcher

Use Node 24.2+ and the project dependencies. Managed libraries require the Linux
`flock` utility. The Node and Python hosts take
the same exclusive lock. The smoke test uses a disposable library.

```sh
export ZOTERO_BIN=/path/to/zotero
node scripts/zotero-cli.mjs smoke
node scripts/zotero-cli.mjs search --endpoint dnb --title Kafka --limit 2
node scripts/zotero-cli.mjs resolve 10.1038/nphys1170 --format ris
node scripts/zotero-cli.mjs search --protocol oai --endpoint dnb --replay test/fixtures/dnb-oai-listrecords.xml
node scripts/zotero-cli.mjs --library ./research create-collection "Medieval"
node scripts/zotero-cli.mjs --library ./research collections
# Use a collection key from the result above and a local catalog JSON file.
node scripts/zotero-cli.mjs --library ./research import books.json --collection "$collection_key" --dry-run
node scripts/zotero-cli.mjs --library ./research import books.json --collection "$collection_key"
# Use an item key from the import result.
node scripts/zotero-cli.mjs --library ./research attach "$item_key" ./paper.pdf
node scripts/zotero-cli.mjs --library ./research list --query Kafka
node scripts/zotero-cli.mjs --library ./research attachments
node scripts/zotero-cli.mjs --library ./research csl --collection "$collection_key" > references.json
```

A first import without a collection or a `create-collection` command can
initialize a fresh directory. The Node host stages a new library privately
and publishes it after Zotero exits successfully. A dry run always requires
an existing managed library. Use `import -` for standard input, `--add-existing`
to reuse unique DOI matches, or `attach KEY FILE --link` to keep an external file.
The same storage, duplicate and membership rules below apply to both launchers.

### Python launcher

Use the same `csl` command with any launcher for identical reference metadata.

```sh
export ZOTERO_BIN=/path/to/zotero
python3 scripts/zotero-cli.py smoke
python3 scripts/zotero-cli.py search --endpoint dnb --title Kafka --limit 2 > books.json
python3 scripts/zotero-cli.py import books.json
python3 scripts/zotero-cli.py resolve 10.1038/nphys1170 --format ris
python3 scripts/zotero-cli.py search --endpoint dnb --isbn 9783658310844 --format bibtex --replay test/fixtures/dnb-marcxml-response.xml
python3 scripts/zotero-cli.py search --protocol oai --endpoint dnb --replay test/fixtures/dnb-oai-listrecords.xml
```

Search returns JSON with `records`, `total` and an optional `next` token. Pass the
token back with `--token` for OAI. The server controls OAI page size. Search and
resolve can also emit RIS or BibTeX. Import accepts the search JSON or an array
of normalized records from CrispLibCat's `--format json`. Use `import -` for stdin.

Imports are temporary by default. To keep records between runs on Linux or macOS,
use a new dedicated directory. Each invocation still runs with a fresh profile.

```sh
python3 scripts/zotero-cli.py --library ./research import books.json
python3 scripts/zotero-cli.py --library ./research list --query Kafka
python3 ../CrispLibCat/identifier_resolver.py PMC5334499 | python3 scripts/zotero-cli.py --library ./research import -
```

The first import creates the directory. The CLI refuses existing unmarked
directories and locks the library during each operation. Never point it at
desktop data. Back up the entire managed directory while Zotero is closed.
Managed imports skip duplicate DOIs and validated book ISBNs, including
equivalent ISBN-10 and ISBN-13 values. DOI takes precedence. Chapters with
a shared ISBN are kept. Items without a usable identifier can be imported
again. Saves are per item, so a failed batch may have saved some items.
Inspect `list` before retrying. It returns Zotero JSON for inspection.
Import expects catalog JSON, including CrispLibCat resolver output.

Use the desktop plugin to save to your own collections. Only the temporary
XPI copy receives the command driver. No command listener is installed.
XML replay substitutes the catalogue response. Zotero itself can still make
background requests. Use `--verbose` before the command for diagnostics.
Logs may contain full records and search terms.

### Collections and import previews

Use the key returned by `create-collection` or `collections`. Keys distinguish
collections that share a name. The following example uses a shell variable.

```sh
zlib() { python3 scripts/zotero-cli.py --library ./research "$@"; }
key=$(zlib create-collection "Medieval sermons" | python3 -c 'import json,sys; print(json.load(sys.stdin)["collection"]["key"])')
zlib collections
zlib import books.json --collection "$key" --dry-run
zlib import books.json --collection "$key"
zlib list --collection "$key"
```

A preview saves no items. It reports `wouldImport`, `skipped` for identifier
duplicates, and `review` for matching titles after Unicode normalization,
case folding to lowercase and whitespace cleanup. Title matches remain eligible
for import. A match refers to an existing Zotero key or a one-based input row
such as `input:2`. Duplicate checks cover the whole managed library. By default,
existing items are left in their current collections. Unknown keys fail the command.
A preview with `--library` requires an existing managed library.

To add matching library items to another collection, preview and then
apply the same batch with `--add-existing`:

```sh
zlib import books.json --collection "$key" --add-existing --dry-run
zlib import books.json --collection "$key" --add-existing
```

Only unique DOI matches qualify. The preview lists their item keys in
`wouldAdd`. The import returns `addedToCollection`. Existing memberships
and metadata are preserved. Multiple matches for one DOI are reported
in `ambiguous` and left unchanged. ISBN and title matches never cause a
membership change. New records in the same batch are imported as usual.

### Local attachments

Use a parent item key from `zlib list`. Each attach command creates a new
child attachment. Choose one storage mode per file.

```sh
zlib attach "$item_key" ./paper.pdf
zlib attach "$item_key" ./notes.txt --link
zlib attachments --key "$item_key"
zlib attachments
```

The default stores a copy in the managed library. A link depends on the
original file staying at its resolved path. The audit reports file availability
and a missing count without fetching URL attachments. A URL has unknown
availability (`null`). The source must be a regular file outside the library.
Close Zotero before relocating the entire managed directory.

### Verify an archive offline

The Python examples stream the archive without extracting files, starting Zotero or making requests. Node and Dart also support these commands offline.

```sh
python3 scripts/zotero-cli.py verify research.zip
python3 scripts/zotero-cli.py --library ./restored verify research.zip
```

The first command checks the manifest, collection and child references, optional
CSL identities and every stored file checksum. The second also locks the
managed library and checks each archived file against its local copy. It leaves
the database unopened. Extra local files and database metadata are outside
this comparison. A failure returns a nonzero exit code. Check `unresolved` for
external links omitted at export. A successful check does not authenticate
the archive's creator.

Run `python3 scripts/zotero-cli.py compare before.zip after.zip` to verify both
archives and report added, removed and changed keys by table. Changed entries
list field names only. Membership order is ignored. A file content change
appears under `sha256`. Compare archives from the same library lineage. The
command returns zero for valid inputs, even when differences are present.

### Portable library export and restore

Use a new ZIP path outside the library and a **new directory** for the restore.
These commands use the same headless Zotero 11 setup as import.

```sh
python3 scripts/zotero-cli.py --library ./research export ./research.zip --include-linked
python3 scripts/zotero-cli.py --library ./restored restore ./research.zip
python3 scripts/zotero-cli.py --library ./restored list
python3 scripts/zotero-cli.py --library ./restored attachments
```

CrispOffice can read the optional `csl` map in new archives. It contains Zotero-generated citations keyed by the original item key and includes the source library identity. It is separate from the metadata used for restore.

The archive contains a UTF-8 `manifest.json` and stored files indexed by
attachment key. It preserves bibliographic metadata, item and collection keys,
collection hierarchy, memberships, attachment keys and parent relationships.
URL links remain URLs. By default external files are omitted. Use
`--include-linked` to turn accessible linked files into independent stored copies.
Check `unresolved` on both commands for skipped links. These entries include the
parent key and filename so you can attach a replacement later. Original link
paths are excluded. A missing **stored** file stops export.

Restore checks the archive inventory, references and SHA-256 file hashes before
starting Zotero. It writes through Zotero's own API in a temporary library,
reopens it in a second process and compares metadata, memberships and file
hashes. Only then does it publish the library and return `verified: true`.
Neither command overwrites an existing destination.

**Citation identity after restore.** The `citationIdentities` object lists
item keys under `changed`, `added` and `missing` by comparing the embedded
CSL with a fresh Zotero export. In a new local library the same item key can
have a different user URI. For new citations run `--library restored csl`
or export a new ZIP from the restored library. An older archive without CSL
can report added identities. A missing identity does not invalidate the item
or file restore. Existing document fields are left untouched.

**Live interoperability test (optional Linux run).** Build the plugin and
native Dart CLI above. Install libseccomp and point `CRISPZOT_REAL_BIN` at
the actual Zotero executable. The test launcher denies new non-Unix sockets
for Zotero and its children. The test creates temporary libraries, never
opens a desktop profile, and fails if a local URI is reused, a record or
attachment changes, or any CSL field except the identities changes.

```sh
export CRISPZOT_REAL_BIN=/path/to/zotero
export ZOTERO_BIN="$PWD/test/live/zotero_offline.py"
export CRISPZOT_DART_BIN="$PWD/scripts/dart/.dart_tool/zotero"
CRISPZOT_LEAN=1 python3 test/live/zotero_cli_test.py RealZotero.test_cross_host_restore_identities -v
```

The optional lean setting lowers JIT and content-process usage in the
disposable profiles. No GitHub Actions job launches Zotero for this test.

Libraries with child notes or PDF annotations use version 2. Restore checks
their parent keys, note HTML and annotation metadata, including highlight
positions. Use `--include-linked` for annotated linked PDFs. Export stops if
the annotated PDF cannot be packaged. Other libraries still use version 1.

Both formats use uncompressed ZIP entries and limit the JSON manifest to
64 MiB. Trash, profiles, credentials and sync state are excluded. Standalone
notes, embedded note images and web snapshots stop export. The ZIP is
unencrypted. Use trusted archives and protect them like the original library.

Run the portable roundtrip alone with
`python3 test/live/zotero_cli_test.py RealZotero.test_portable_library -v`.

Run `python3 test/live/zotero_cli_test.py -v` for database and capture tests.
Set `LIVE_PROBE=1` to also query DNB directly. These tests are separate from CI.

### Testing

- Unit tests: `npm test` (vitest — covers formatters, identifier detection & ISBN/ISSN checksum validation, MARCXML field indexing, charset-aware XML decoding, the IxTheo proof-of-work solver, and endpoint-table sanity).
- Record/replay tests parse **real captured** SRU (DNB MARCXML) and OAI-PMH (DNB + DOAJ Dublin Core) responses fully offline through the actual production parsers (`test/*Replay.test.ts`).
- Cross-language parity: `test/fixtures/parity/` holds shared fixture records and BibTeX/RIS golden files that both this repo (vitest) and the sibling [CrispLibCat](https://github.com/CrispStrobe/CrispLibCat) (pytest) assert byte-for-byte, so the TypeScript and Python formatters cannot silently diverge. Regenerate with `UPDATE_GOLDENS=1 npx vitest run test/formatterParity.test.ts`, then run `scripts/sync-endpoints.sh` to propagate.
- Coverage: `npm run test:coverage`.
- Live endpoint health: `npm run probe:endpoints` replays every endpoint's example query against the live services (also run weekly in CI, which opens an issue on breakage).
- Development: `npm start` launches Zotero with the plugin hot-reloaded (`zotero-plugin serve`).

### Shared files across the sibling repos

`endpoints.json` (endpoint manifest) and `test/fixtures/parity/` (formatter parity fixtures + goldens) are canonical **here** and byte-copied to [CrispLibCat](https://github.com/CrispStrobe/CrispLibCat) / [citer](https://github.com/CrispStrobe/citer) by `scripts/sync-endpoints.sh`; CI verifies the copies stay identical (`sync-endpoints.sh --check`).

## Known Issues

- Still work in progress; not all endpoints may work perfectly with all query types or schemas.
- IxTheo search relies on HTML scraping and specific export URLs, which might break if the IxTheo website changes significantly. IxTheo also gates pages behind a JavaScript "proof-of-work" anti-bot challenge; the plugin solves it automatically (a one-time ~1–2 s computation, cached for ~30 minutes), so the first IxTheo search of a session may be slightly slower.
- Very large result sets (especially with OAI-PMH over wide date ranges) might be slow or incomplete due to repository limitations.
- The Library of Congress SRU endpoint uses port 210, which some networks block.

See `PLAN.md` for the full roadmap and the shared-endpoint work across the sibling CrispLibCat / citer projects.

## License

This project is licensed under the GNU Affero General Public License v3.0 (AGPL-3.0) - see the `LICENSE` file for details.

## Acknowledgments

- [![Using Zotero Plugin Template](https://img.shields.io/badge/Using-Zotero%20Plugin%20Template-blue?style=flat-square&logo=github)](https://github.com/windingwind/zotero-plugin-template)
- Zotero Plugin Toolkit developers.

## Trademarks and affiliation

This project is independent and is not affiliated with, endorsed by or sponsored by the Corporation for Digital Scholarship or the Zotero project. Zotero is a trademark of the Corporation for Digital Scholarship. Other product names are trademarks of their respective owners.
