import {
  type ImportTarget,
  chooseTarget,
  importTargets,
  ImportCancelled,
} from "./importTarget";
// src/modules/librarySearch/integration.ts
// Updated layout for results dialog

import { BiblioRecord } from "./models";
import { mapRecordToItemType, parseCreatorName } from "./formatters";
import { openSearchDialog } from "./searchDialog";
import { createStyledDialog } from "../../utils/dialogUtils";
import { SearchService } from "./searchService";
import { getString } from "../../utils/locale";

// Define a type for the search parameters needed for pagination
export type SearchParams = {
  protocol: string;
  endpoint: string;
  // OAI Harvesting Params
  set?: string;
  metadataPrefix?: string;
  from?: string;
  until?: string;
  // SRU Schema
  schema?: string;
  // Local Filtering Params (used by SRU query builder and OAI local filter)
  title?: string;
  author?: string;
  isbn?: string;
  allFieldsTerm?: string;
  // Pagination & Limit
  maxRecords: number;
  startRecord?: number; // Primarily for SRU/IxTheo page calculation
  resumptionToken?: string; // For OAI pagination
};

// Define an interface for results dialog data
export interface ResultsDialogData {
  searchResults: BiblioRecord[];
  selectedResults: number[];
  totalRecords: number;
  currentStartRecord: number;
  searchParams: SearchParams; // Store original search parameters
  isLoading: boolean; // To prevent multiple clicks
  // OAI-PMH pagination is token-based and forward-only. oaiNextToken is the token
  // to fetch the *next* page; oaiTokenStack records the tokens used to reach each
  // page so "Previous" can re-fetch (index 0 = page 1, fetched with no token).
  oaiNextToken?: string;
  oaiTokenStack?: (string | undefined)[];
  // Start record of each page on oaiTokenStack (OAI pages are server-sized).
  oaiStartStack?: number[];
  loadCallback?: () => void;
  unloadCallback?: () => void;
}

/** True for protocols that paginate via OAI resumption tokens rather than startRecord. */
function isOaiPagination(params: SearchParams): boolean {
  return (params.protocol || "").toLowerCase() === "oai";
}

/**
 * LibrarySearchIntegration class - Handles integration with Zotero
 */
export class LibrarySearchIntegration {
  /**
   * Initialize the integration
   */
  static init(): void {
    console.log("Library Search Integration initialized");
  }

  /**
   * Execute a search with the given parameters
   */
  static async executeSearch(
    params: SearchParams,
  ): Promise<[boolean, BiblioRecord[], number, string?]> {
    try {
      // Use our new SearchService (4th element = OAI resumption token for next page)
      return await SearchService.executeSearch(params);
    } catch (error) {
      console.error("Error executing search:", error);
      throw error;
    }
  }

  /**
   * Open the search dialog
   */
  static async openSearchDialog(): Promise<void> {
    await openSearchDialog();
  }

  /**
   * Open a dialog to display search results with improved layout
   */
  static async openResultsDialog(
    results: BiblioRecord[],
    totalRecords: number = results.length,
    searchParams: SearchParams, // Pass original search parameters
    initialOaiToken?: string, // OAI resumption token from the initial search (page 1 -> page 2)
  ): Promise<void> {
    if (!results || results.length === 0) {
      ztoolkit.log("No results to display");
      const win = Zotero.getMainWindow();
      win?.alert(getString("search-dialog-no-results"));
      return;
    }

    // --- LAYOUT CHANGE: Simplify grid, use CSS Flexbox more ---
    // Use fewer rows, 1 column. Layout managed more by CSS within cells.
    const dialogHelper = createStyledDialog(5, 1); // Header, Results, Pagination, Spacer, Buttons (approx)

    const dialogData: ResultsDialogData = {
      searchResults: results,
      selectedResults: [],
      totalRecords: totalRecords,
      currentStartRecord: searchParams.startRecord || 1,
      searchParams: searchParams,
      isLoading: false,
      oaiNextToken: initialOaiToken,
      oaiTokenStack: [undefined], // page 1 was reached with no token
      oaiStartStack: [1],

      // The toolkit invokes loadCallback() with no arguments; take the
      // window from the helper instead.
      loadCallback: () => {
        const window = dialogHelper.window;
        if (!window) return;
        if (window.document && window.document.body) {
          window.document.body.classList.add("librarysearch-dialog");
          // Add class to body for overall dialog styling if needed
          window.document.body.style.display = "flex";
          window.document.body.style.flexDirection = "column";
          window.document.body.style.height = "100%";
        }
        // Initial update of status/buttons
        updatePaginationControls(window.document, dialogData);
      },
      unloadCallback: () => {
        if (addon.data.dialog === dialogHelper) {
          addon.data.dialog = undefined;
        }
      },
    };

    // Function to generate HTML content for each result (remains the same)
    const generateResultHTML = (
      result: BiblioRecord,
      index: number,
      currentDialogData: ResultsDialogData,
    ): any => {
      const title = result.title || "Untitled";
      const authors = result.authors?.join(", ") || "Unknown";
      const year = result.year || "";
      const publisher = result.publisher_name || "";

      return {
        tag: "div",
        namespace: "html",
        attributes: { class: "result-item", "data-index": index.toString() },
        styles: {
          marginBottom: "10px",
          padding: "10px",
          border: "1px solid var(--ls-border-color)",
          borderRadius: "4px",
        }, // Add some spacing/border
        children: [
          {
            tag: "div",
            namespace: "html",
            styles: {
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "5px",
            },
            children: [
              {
                tag: "h3",
                namespace: "html",
                styles: { margin: "0", flexGrow: 1, marginRight: "10px" },
                properties: { textContent: title },
              }, // textContent: title is untrusted remote data
              {
                tag: "input",
                namespace: "html",
                attributes: {
                  type: "checkbox",
                  "data-index": index.toString(),
                },
                listeners: [
                  {
                    type: "change",
                    listener: (e: Event) => {
                      const checkbox = e.target as HTMLInputElement;
                      const itemIndex = parseInt(
                        checkbox.getAttribute("data-index") || "0",
                      );
                      if (checkbox.checked) {
                        if (
                          !currentDialogData.selectedResults.includes(itemIndex)
                        ) {
                          currentDialogData.selectedResults.push(itemIndex);
                        }
                      } else {
                        currentDialogData.selectedResults =
                          currentDialogData.selectedResults.filter(
                            (idx: number) => idx !== itemIndex,
                          );
                      }
                      ztoolkit.log(
                        `Selected indices: ${currentDialogData.selectedResults.join(", ")}`,
                      );
                    },
                  },
                ],
              },
            ],
          },
          // Labels via <strong>, values via textContent — the values are untrusted remote catalog data.
          {
            tag: "div",
            namespace: "html",
            styles: { fontSize: "0.9em", marginBottom: "3px" },
            children: [
              {
                tag: "strong",
                namespace: "html",
                properties: { textContent: "Authors: " },
              },
              {
                tag: "span",
                namespace: "html",
                properties: { textContent: authors },
              },
            ],
          },
          {
            tag: "div",
            namespace: "html",
            styles: { fontSize: "0.9em", marginBottom: "3px" },
            children: [
              {
                tag: "strong",
                namespace: "html",
                properties: { textContent: "Year: " },
              },
              {
                tag: "span",
                namespace: "html",
                properties: { textContent: year },
              },
            ],
          },
          {
            tag: "div",
            namespace: "html",
            styles: { fontSize: "0.9em" },
            children: [
              {
                tag: "strong",
                namespace: "html",
                properties: { textContent: "Publisher: " },
              },
              {
                tag: "span",
                namespace: "html",
                properties: { textContent: publisher },
              },
            ],
          },
        ],
      };
    };

    const rowsPerPage = searchParams.maxRecords;

    // --- Define Dialog Structure using addCell ---

    // Row 0: Header
    dialogHelper.addCell(0, 0, {
      tag: "h1",
      properties: { innerHTML: getString("results-dialog-title") },
      // styles: { gridColumn: "1 / span 1" } // Not needed for 1 column
    });

    // Row 1: Results Container (Allow it to grow)
    const resultsContainerSpec = {
      tag: "div",
      namespace: "html",
      id: "results-container",
      attributes: { class: "results-container" },
      styles: {
        // gridColumn: "1 / span 1", // Not needed
        flexGrow: 1, // Allow this container to take up available vertical space
        overflowY: "auto",
        border: "1px solid var(--ls-border-color)", // Add border for clarity
        padding: "5px",
        margin: "10px 0", // Add vertical margin
      },
      children: results.map((result, index) =>
        generateResultHTML(result, index, dialogData),
      ),
    };
    dialogHelper.addCell(1, 0, resultsContainerSpec);

    // Row 2: Pagination Controls Area
    dialogHelper.addCell(2, 0, {
      tag: "div",
      namespace: "html",
      id: "pagination-controls",
      styles: {
        // gridColumn: "1 / span 1", // Not needed
        display: "flex",
        justifyContent: "space-between", // Space out buttons and status
        alignItems: "center",
        padding: "10px 0", // Add padding
        borderTop: "1px solid var(--ls-border-color)", // Separator line
        marginTop: "10px",
      },
      children: [
        // Previous Button (defined inline)
        {
          tag: "button",
          id: "prev-button",
          properties: { innerHTML: "< Previous" },
          listeners: [
            {
              type: "click",
              listener: async () => {
                if (dialogData.isLoading) return;
                const newStartRecord =
                  dialogData.currentStartRecord -
                  dialogData.searchParams.maxRecords;
                if (isOaiPagination(dialogData.searchParams)) {
                  const tokens = (dialogData.oaiTokenStack ||= [undefined]);
                  const starts = (dialogData.oaiStartStack ||= [1]);
                  if (tokens.length <= 1) return; // already on page 1
                  // Re-fetch the previous page with the token that reached it;
                  // pop the current page only once that succeeded.
                  const ok = await fetchAndDisplayPage(
                    starts[starts.length - 2] ?? 1,
                    dialogData,
                    dialogHelper.window.document,
                    tokens[tokens.length - 2],
                  );
                  if (ok) {
                    tokens.pop();
                    starts.pop();
                  }
                } else if (newStartRecord >= 1) {
                  await fetchAndDisplayPage(
                    newStartRecord,
                    dialogData,
                    dialogHelper.window.document,
                  );
                }
              },
            },
          ],
        },
        // Status Label (centered)
        {
          tag: "div",
          id: "pagination-status",
          properties: {
            innerHTML: `Showing results ${dialogData.currentStartRecord}-${Math.min(dialogData.currentStartRecord + rowsPerPage - 1, dialogData.totalRecords)} of ${dialogData.totalRecords}`,
          },
          styles: { textAlign: "center", flexGrow: 1, margin: "0 10px" }, // Allow status to grow and add margin
        },
        // Next Button (defined inline)
        {
          tag: "button",
          id: "next-button",
          properties: { innerHTML: "Next >" },
          listeners: [
            {
              type: "click",
              listener: async () => {
                if (dialogData.isLoading) return;
                const newStartRecord =
                  dialogData.currentStartRecord +
                  dialogData.searchParams.maxRecords;
                if (isOaiPagination(dialogData.searchParams)) {
                  const token = dialogData.oaiNextToken;
                  if (!token) return; // no more pages
                  // OAI pages are server-sized: the next page starts right
                  // after the records currently shown.
                  const nextStart =
                    dialogData.currentStartRecord +
                    dialogData.searchResults.length;
                  const ok = await fetchAndDisplayPage(
                    nextStart,
                    dialogData,
                    dialogHelper.window.document,
                    token,
                  );
                  if (ok) {
                    (dialogData.oaiTokenStack ||= [undefined]).push(token);
                    (dialogData.oaiStartStack ||= [1]).push(nextStart);
                  }
                } else if (newStartRecord <= dialogData.totalRecords) {
                  await fetchAndDisplayPage(
                    newStartRecord,
                    dialogData,
                    dialogHelper.window.document,
                  );
                }
              },
            },
          ],
        },
      ],
    });

    // Row 3: Main Action Buttons (Import/Cancel) - Use addButton
    // These will be moved to the final button row by createStyledDialog override
    dialogHelper.addButton(
      getString("results-dialog-import-selected"),
      "import",
      {
        callback: async () => {
          // Re-entrancy guard: a second click while the first import is in
          // flight would import duplicates (PLAN 2.6).
          if (dialogData.isLoading) return;
          const selectedItems = dialogData.selectedResults.map(
            (idx) => dialogData.searchResults[idx],
          );
          if (selectedItems.length === 0) {
            dialogHelper.window?.alert(
              getString("results-dialog-no-selection"),
            );
            return;
          }
          dialogData.isLoading = true;
          try {
            const count =
              await LibrarySearchIntegration.importToZotero(selectedItems);
            if (count !== selectedItems.length) {
              dialogHelper.window?.alert(
                `Imported ${count} of ${selectedItems.length} items. See the debug log for details.`,
              );
              if (!count) return;
            } else
              dialogHelper.window?.alert(
                `Successfully imported ${count} items`,
              );
            dialogHelper.window?.close();
          } catch (error) {
            if (error instanceof ImportCancelled) return;
            dialogHelper.window?.alert(`Error importing items: ${error}`);
          } finally {
            dialogData.isLoading = false;
          }
        },
        noClose: true,
      },
    );
    dialogHelper.addButton(
      getString("results-dialog-import-all"),
      "importAll",
      {
        callback: async () => {
          // Re-entrancy guard (PLAN 2.6).
          if (dialogData.isLoading) return;
          dialogData.isLoading = true;
          try {
            const count = await LibrarySearchIntegration.importToZotero(
              dialogData.searchResults,
            );
            if (count !== dialogData.searchResults.length) {
              dialogHelper.window?.alert(
                `Imported ${count} of ${dialogData.searchResults.length} items. See the debug log for details.`,
              );
              if (!count) return;
            } else
              dialogHelper.window?.alert(
                `Successfully imported ${count} items`,
              );
            dialogHelper.window?.close();
          } catch (error) {
            if (error instanceof ImportCancelled) return;
            dialogHelper.window?.alert(`Error importing items: ${error}`);
          } finally {
            dialogData.isLoading = false;
          }
        },
        noClose: true,
      },
    );
    dialogHelper.addButton(getString("results-dialog-cancel"), "cancel", {});

    // --- End Dialog Structure ---

    dialogHelper.setDialogData(dialogData);

    const dialogOptions = { width: 800, height: 600 }; // Keep dimensions
    dialogHelper.open(getString("results-dialog-title"), dialogOptions);
    addon.data.dialog = dialogHelper; // Store reference

    // --- Helper function for pagination (remains mostly the same) ---
    async function fetchAndDisplayPage(
      startRecord: number,
      dialogData: ResultsDialogData,
      doc: Document, // Pass the document context
      oaiToken?: string, // For OAI: the resumption token that fetches this page
    ): Promise<boolean> {
      let ok = false;
      dialogData.isLoading = true;
      updatePaginationControls(doc, dialogData, "Loading..."); // Update status/buttons

      try {
        const params = { ...dialogData.searchParams, startRecord: startRecord };
        if (isOaiPagination(dialogData.searchParams)) {
          params.resumptionToken = oaiToken; // undefined => first page
        }
        const [success, newResults, totalRecords, nextToken] =
          await LibrarySearchIntegration.executeSearch(params);

        if (success && newResults) {
          dialogData.searchResults = newResults;
          dialogData.currentStartRecord = startRecord;
          dialogData.totalRecords = totalRecords;
          // Token to fetch the page *after* this one (undefined => no more pages).
          dialogData.oaiNextToken = nextToken;
          dialogData.selectedResults = []; // Clear selection
          ok = true;

          const resultsContainer = doc.getElementById("results-container");
          if (resultsContainer) {
            while (resultsContainer.firstChild) {
              resultsContainer.removeChild(resultsContainer.firstChild);
            }
            const resultElements = newResults.map((res, idx) =>
              generateResultHTML(res, idx, dialogData),
            );
            resultElements.forEach((spec) => {
              const elem = ztoolkit.UI.createElement(doc, spec.tag, spec);
              resultsContainer.appendChild(elem);
            });
            resultsContainer.scrollTop = 0; // Scroll to top of results
          }
        } else {
          const statusEl = doc.getElementById("pagination-status");
          if (statusEl) statusEl.textContent = "Error loading results.";
        }
      } catch (error) {
        console.error("Error fetching page:", error);
        const statusEl = doc.getElementById("pagination-status");
        if (statusEl) statusEl.textContent = "Error loading results.";
      } finally {
        dialogData.isLoading = false;
        // Keep an error message visible; otherwise refresh the status line.
        if (ok) updatePaginationControls(doc, dialogData);
        else
          updatePaginationControls(doc, dialogData, "Error loading results.");
      }
      return ok;
    }
  }

  // --- importToZotero function remains the same ---
  static async importToZotero(
    records: BiblioRecord[],
    destination?: ImportTarget,
  ): Promise<number> {
    if (!records || records.length === 0) {
      console.error("No records to import");
      return 0;
    }

    console.log(`Importing ${records.length} records to Zotero`);

    // Convert to Zotero-compatible format
    const items = records.map((record) => {
      // Determine item type — document_type wins; fall back to heuristics.
      const itemType = mapRecordToItemType(record);

      // Format creators (corporate/mononym names kept single-field).
      const creators: any[] = [];
      (record.authors || []).forEach((author) => {
        creators.push({ creatorType: "author", ...parseCreatorName(author) });
      });
      (record.editors || []).forEach((editor) => {
        creators.push({ creatorType: "editor", ...parseCreatorName(editor) });
      });
      (record.translators || []).forEach((translator) => {
        creators.push({
          creatorType: "translator",
          ...parseCreatorName(translator),
        });
      });
      // Contributors carry a raw, often language-specific relator role (or
      // "corporate" for MARC 7XX bodies). Map them all to Zotero's generic
      // "contributor" creator type (valid for every item type) so corporate
      // co-authors, film crew and advisors aren't dropped on import; corporate
      // names stay single-field.
      (record.contributors || []).forEach((c) => {
        if (!c || !c.name) return;
        const parsed =
          c.role === "corporate"
            ? { name: c.name, fieldMode: 1 }
            : parseCreatorName(c.name);
        creators.push({ creatorType: "contributor", ...parsed });
      });

      // Create base Zotero item
      const item: any = {
        itemType,
        title: record.title,
        _creatorsData: creators, // Store raw creator data temporarily
        date: record.year,
        publisher: record.publisher_name,
        place: record.place_of_publication,
        ISBN: record.isbn,
        ISSN: record.issn,
        language: record.language,
        url: record.urls && record.urls.length > 0 ? record.urls[0] : "",
        abstractNote: record.abstract,
        DOI: record.doi,
        tags: record.subjects
          ? record.subjects.map((subject) => ({ tag: subject }))
          : [],
      };

      // Add itemType-specific fields
      if (itemType === "journalArticle") {
        item.publicationTitle = record.journal_title;
        item.volume = record.volume;
        item.issue = record.issue;
        item.pages = record.pages;
      } else if (itemType === "bookSection") {
        item.bookTitle = record.series;
        item.pages = record.pages;
      } else if (itemType === "book") {
        item.series = record.series;
        item.edition = record.edition;
      }

      // Physical extent → numPages (e.g. a MARC 300$a / RDF isbd:P1053
      // "350 Seiten"). Only book/thesis have a numPages field (verified against
      // Zotero's live schema — report does NOT, so it's excluded to avoid a
      // silent setField drop). Skipped for "1 Online-Ressource" etc.
      if (record.extent && ["book", "thesis"].includes(itemType)) {
        const m = record.extent.match(
          /(\d[\d.]*)\s*(?:S\.|Seiten|Bl\.|p\.?|pages|pp)\b/i,
        );
        if (m) item.numPages = m[1].replace(/\./g, "");
      }
      // Only urls[0] fills the url field; keep secondary URLs (ToC, cover,
      // resolver) in Extra instead of dropping them.
      if (record.urls && record.urls.length > 1) {
        const extraUrls = record.urls
          .slice(1)
          .map((u) => `URL: ${u}`)
          .join("\n");
        item.extra = item.extra ? `${item.extra}\n${extraUrls}` : extraUrls;
      }

      // Clean up undefined/null/empty values
      Object.keys(item).forEach((key) => {
        if (item[key] === undefined || item[key] === null || item[key] === "") {
          delete item[key];
        }
      });
      return item;
    });

    // Use Zotero API to create items
    try {
      const activePane = Zotero.getActiveZoteroPane();
      if (!activePane && !destination) {
        throw new Error("Could not get active Zotero pane.");
      }
      const { collection, libraryID } =
        destination ??
        chooseTarget(
          importTargets(activePane!, Zotero.Libraries.userLibraryID),
        );
      const library = Zotero.Libraries.get(libraryID);
      if (!library || library.editable === false) {
        throw new Error("The selected library is read-only.");
      }

      const createdItems = [];
      const failures: string[] = [];
      for (const itemData of items) {
        // Per-item isolation: one bad record must not abort the whole batch.
        try {
          const newItem = new Zotero.Item(itemData.itemType);
          newItem.libraryID = libraryID;

          // Identifiers worth keeping in Extra when the item type has no native
          // field for them (DOI on a book, ISSN on a serial-as-book, publisher
          // on a film) — Zotero's convention for type-less metadata, rather than
          // silently dropping them.
          const RESCUE_TO_EXTRA: Record<string, string> = {
            DOI: "DOI",
            ISSN: "ISSN",
            ISBN: "ISBN",
            publisher: "Publisher",
          };
          const extraLines: string[] = [];
          if (itemData.extra) extraLines.push(String(itemData.extra));

          for (const field in itemData) {
            if (
              field === "itemType" ||
              field === "_creatorsData" ||
              field === "tags" ||
              field === "libraryID" ||
              field === "extra"
            )
              continue;
            if (!itemData[field]) continue;
            // Per-field isolation: a field invalid for this item type is skipped,
            // not fatal. Identifiers are rescued into Extra instead of lost.
            try {
              newItem.setField(field, itemData[field]);
            } catch (fieldErr) {
              if (RESCUE_TO_EXTRA[field]) {
                extraLines.push(
                  `${RESCUE_TO_EXTRA[field]}: ${itemData[field]}`,
                );
              }
              Zotero.debug(
                `[LibrarySearch] Field "${field}" invalid for itemType "${itemData.itemType}"${RESCUE_TO_EXTRA[field] ? " → Extra" : ""}: ${fieldErr}`,
              );
            }
          }
          if (extraLines.length > 0) {
            try {
              newItem.setField("extra", extraLines.join("\n"));
            } catch {
              /* every item type has an Extra field; ignore */
            }
          }

          if (itemData._creatorsData && itemData._creatorsData.length > 0) {
            const itemTypeID = newItem.itemTypeID;
            itemData._creatorsData.forEach((creator: any, i: number) => {
              // getID only checks the creator-type NAME exists globally; it can
              // still be invalid FOR THIS ITEM TYPE (e.g. "author"/"editor" on a
              // videoRecording, whose creators are director/castMember/…).
              // setCreator would then throw and lose the WHOLE item — so fall
              // back to the item type's primary creator type (director/artist/…).
              let creatorTypeID = Zotero.CreatorTypes.getID(
                creator.creatorType,
              );
              if (
                !creatorTypeID ||
                !Zotero.CreatorTypes.isValidForItemType(
                  creatorTypeID,
                  itemTypeID,
                )
              ) {
                creatorTypeID =
                  Zotero.CreatorTypes.getPrimaryIDForType(itemTypeID);
              }
              const validCreatorType =
                (creatorTypeID && Zotero.CreatorTypes.getName(creatorTypeID)) ||
                "author";
              // Single-field (corporate/mononym) vs two-field personal name.
              const zc: any =
                creator.fieldMode === 1 || creator.name
                  ? {
                      creatorType: validCreatorType,
                      name: creator.name,
                      fieldMode: 1,
                    }
                  : {
                      creatorType: validCreatorType,
                      firstName: creator.firstName,
                      lastName: creator.lastName,
                    };
              newItem.setCreator(i, zc);
            });
          }

          if (itemData.tags && itemData.tags.length > 0) {
            itemData.tags.forEach((tag: any) => newItem.addTag(tag.tag));
          }
          if (collection) {
            newItem.setCollections([collection.id]);
          }

          await newItem.saveTx();
          createdItems.push(newItem);
        } catch (itemErr: any) {
          const label =
            itemData.title || itemData.DOI || itemData.ISBN || "(untitled)";
          failures.push(`${label}: ${itemErr?.message || itemErr}`);
          console.error(`Error importing item "${label}":`, itemErr);
        }
      }

      console.log(
        `Imported ${createdItems.length}/${items.length} items` +
          (failures.length ? `, ${failures.length} failed` : ""),
      );
      if (failures.length > 0) {
        ztoolkit.log(
          `[LibrarySearch] Import failures:\n${failures.join("\n")}`,
          "warn",
        );
      }
      if (createdItems.length > 0 && activePane && !destination) {
        try {
          await activePane.selectItems(
            createdItems.map((item) => item.id as number),
          );
        } catch (error) {
          Zotero.debug(
            `[LibrarySearch] Saved items but could not select them: ${error}`,
          );
        }
      }
      return createdItems.length;
    } catch (error) {
      if (!(error instanceof ImportCancelled))
        console.error("Error importing items:", error);
      throw error;
    }
  }
} // End LibrarySearchIntegration class

// --- updatePaginationControls helper function remains the same ---
function updatePaginationControls(
  doc: Document,
  dialogData: ResultsDialogData,
  statusText?: string,
): void {
  const prevButton = doc.getElementById(
    "prev-button",
  ) as HTMLButtonElement | null;
  const nextButton = doc.getElementById(
    "next-button",
  ) as HTMLButtonElement | null;
  const statusLabel = doc.getElementById("pagination-status");

  if (statusLabel) {
    if (statusText) {
      statusLabel.textContent = statusText;
    } else {
      const start = dialogData.currentStartRecord;
      const shown = dialogData.searchResults.length;
      let endRecord: number;
      let total = dialogData.totalRecords;
      if (isOaiPagination(dialogData.searchParams)) {
        // Server-sized pages; completeListSize is optional, so never show a
        // total smaller than what has already been paged through.
        endRecord = start + shown - 1;
        total = Math.max(total, endRecord);
      } else {
        endRecord = Math.min(
          start + dialogData.searchParams.maxRecords - 1,
          total,
        );
      }
      statusLabel.textContent =
        shown === 0
          ? `No results (${total} total)`
          : `Showing ${start}-${endRecord} of ${total}`;
    }
  }

  const oai = (dialogData.searchParams.protocol || "").toLowerCase() === "oai";
  if (prevButton) {
    // OAI: Previous is available only if we have earlier tokens on the stack.
    prevButton.disabled =
      dialogData.isLoading ||
      (oai
        ? (dialogData.oaiTokenStack?.length || 1) <= 1
        : dialogData.currentStartRecord <= 1);
  }
  if (nextButton) {
    // OAI pagination is token-driven (totalRecords is only an estimate), so gate
    // Next on whether the server returned a resumption token for the next page.
    nextButton.disabled =
      dialogData.isLoading ||
      (oai
        ? !dialogData.oaiNextToken
        : dialogData.currentStartRecord + dialogData.searchParams.maxRecords >
          dialogData.totalRecords);
  }
}
