// Only appended to the disposable CLI copy of bootstrap.js.
const startPlugin = startup;
startup = async function (...args) {
  await startPlugin(...args);
  run().catch((error) => Zotero.logError(error));
};

async function run() {
  const path = (name) => PathUtils.join(PathUtils.profileDir, name);
  try {
    await Zotero.uiReadyPromise;
    await Zotero.Schema.schemaUpdatePromise;
    for (let i = 0; i < 100 && !Zotero.LibrarySearch?.search; i++)
      await Zotero.Promise.delay(100);
    const api = Zotero.LibrarySearch;
    if (!api?.search)
      throw new Error("Missing Library Search CLI API. Rebuild the XPI.");
    const request = await IOUtils.readJSON(path("request.json"));
    const result = await execute(api, request);
    if (request.format) {
      const format =
        request.format === "bibtex"
          ? api.formatRecordBibtex
          : api.formatRecordRis;
      result.output = result.records
        .map((record) => format(record))
        .join("\n\n");
    }
    await IOUtils.writeJSON(path("result.json"), {
      version: Zotero.version,
      ...result,
    });
  } catch (error) {
    await IOUtils.writeJSON(path("result.json"), {
      error: String(error),
      stack: error.stack,
    });
  } finally {
    Services.startup.quit(Services.startup.eForceQuit);
  }
}

async function execute(api, request) {
  switch (request.command) {
    case "search": {
      const [ok, records, total, next] = await api.search(request.params);
      if (!ok)
        throw new Error(
          "Catalog request failed. Use --verbose for Zotero diagnostics.",
        );
      return { records, total, next };
    }
    case "resolve":
      return { records: [await api.resolveIdentifier(request.identifier)] };
    case "collections":
    case "create-collection":
    case "list":
    case "import":
    case "smoke":
      break;
    default:
      throw new Error("Unsupported command");
  }
  const libraryID = Zotero.Libraries.userLibraryID;
  const describe = (c) => ({
    key: c.key,
    name: c.name,
    parent: c.parentKey || null,
  });
  if (request.command === "collections") {
    return {
      collections: Zotero.Collections.getByLibrary(libraryID, true)
        .filter((c) => !c.deleted)
        .map(describe),
    };
  }
  if (request.command === "create-collection") {
    const created = new Zotero.Collection();
    created.libraryID = libraryID;
    created.name = request.name;
    await created.saveTx();
    return { collection: describe(created) };
  }
  const collection = request.collection
    ? Zotero.Collections.getByLibraryAndKey(libraryID, request.collection)
    : undefined;
  if (request.collection && (!collection || collection.deleted))
    throw new Error("Unknown collection key: " + request.collection);
  const doc = Zotero.getMainWindow().document;
  const views = [...doc.querySelectorAll("library-view")];
  const buttons = views.map(
    (view) => view.querySelectorAll(".librarysearch-toolbar-button").length,
  );
  const items = () =>
    Zotero.Items.getAll(Zotero.Libraries.userLibraryID, true, false);
  const existing = (await items()).filter((item) => item.isRegularItem());
  if (request.command === "list") {
    const query = request.query.trim().toLowerCase();
    const records = existing
      .filter((item) => !collection || item.inCollection(collection.id))
      .sort((a, b) => a.id - b.id)
      .map((item) => item.toJSON())
      .filter((record) =>
        [
          record.title,
          record.DOI,
          record.ISBN,
          ...(record.creators || []).map(
            (c) => c.name || [c.firstName, c.lastName].join(" "),
          ),
        ].some((value) => value?.toLowerCase().includes(query)),
      );
    return { records, total: records.length };
  }
  const before = new Set(existing.map((item) => item.id));
  const {
    records: pending,
    skipped,
    review,
  } = request.deduplicate
    ? api.planImports(
        existing.map((item) => item.toJSON()),
        request.records,
      )
    : { records: request.records, skipped: [], review: [] };
  if (request.dryRun)
    return {
      saved: 0,
      wouldImport: pending.length,
      skipped,
      review,
      collection: request.collection ?? null,
    };
  const saved = pending.length
    ? await api.importRecords(
        pending,
        collection ? { libraryID, collection } : undefined,
      )
    : 0;
  const added = (await items()).filter(
    (item) => item.isRegularItem() && !before.has(item.id),
  );
  if (added.length !== pending.length || saved !== added.length)
    throw new Error(
      `Imported ${saved} of ${pending.length} records, read back ${added.length}`,
    );
  const records = added
    .sort((a, b) => a.id - b.id)
    .map((item) => item.toJSON());
  if (request.command === "smoke") {
    if (!buttons.length || buttons.some((n) => n !== 1))
      throw new Error(
        "Expected one toolbar button per library view: " +
          JSON.stringify(buttons),
      );
    const roles = records.find(
      (r) => r.title === "Geschichte der deutschen Literatur",
    );
    if (
      roles?.creators.map((c) => c.firstName).join(",") !== "Anna,Klaus,Pablo"
    )
      throw new Error(
        "Role markers in creator names: " + JSON.stringify(roles),
      );
    const book = records.find((r) => r.title === request.records[0].title);
    if (
      !book ||
      book.creators[0]?.lastName !== "Kafka" ||
      book.numPages !== "73" ||
      !book.tags.some((t) => t.tag === "Novelle")
    )
      throw new Error("Unexpected saved metadata: " + JSON.stringify(book));
  }
  return { buttons, saved, skipped, review, records };
}
