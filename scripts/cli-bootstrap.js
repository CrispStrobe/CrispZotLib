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
    case "export":
      return snapshotLibrary(api);
    case "restore":
      return restoreLibrary(request);
    case "attachments":
    case "attach":
    case "collections":
    case "create-collection":
    case "csl":
    case "list":
    case "import":
    case "smoke":
      break;
    default:
      throw new Error("Unsupported command");
  }
  const libraryID = Zotero.Libraries.userLibraryID;
  if (request.command === "attach" || request.command === "attachments") {
    const parent =
      request.key && Zotero.Items.getByLibraryAndKey(libraryID, request.key);
    if (request.key && (!parent || parent.deleted || !parent.isRegularItem()))
      throw new Error("Unknown parent item key: " + request.key);
    if (request.command === "attach") {
      const options = { file: request.file, parentItemID: parent.id };
      const attachment = request.link
        ? await Zotero.Attachments.linkFromFile(options)
        : await Zotero.Attachments.importFromFile(options);
      return {
        parent: parent.key,
        attachment: await describeAttachment(attachment),
      };
    }
    const parents = parent
      ? [parent]
      : (await Zotero.Items.getAll(libraryID, true, false)).filter((item) =>
          item.isRegularItem(),
        );
    const attachments = [];
    for (const entry of parents) {
      for (const id of entry.getAttachments()) {
        const attachment = await Zotero.Items.getAsync(id);
        if (attachment && !attachment.deleted)
          attachments.push({
            parent: entry.key,
            ...(await describeAttachment(attachment)),
          });
      }
    }
    return {
      attachments,
      missing: attachments.filter((a) => a.available === false).length,
    };
  }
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
  if (request.command === "csl") {
    return {
      output: api.officeCsl(
        existing.filter(
          (item) => !collection || item.inCollection(collection.id),
        ),
      ),
    };
  }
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
  const membership = request.addExisting
    ? planMembership(existing, skipped, collection, api.importIdentity)
    : { add: [], ambiguous: [] };
  if (request.dryRun)
    return {
      saved: 0,
      wouldImport: pending.length,
      wouldAdd: membership.add.map((item) => item.key),
      ambiguous: membership.ambiguous,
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
  if (membership.add.length) {
    await Zotero.DB.executeTransaction(async () =>
      collection.addItems(membership.add.map((item) => item.id)),
    );
  }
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
  return {
    buttons,
    saved,
    skipped,
    review,
    records,
    addedToCollection: membership.add.map((item) => item.key),
    ambiguous: membership.ambiguous,
  };
}

function planMembership(existing, skipped, collection, identity) {
  const wanted = new Set(
    skipped.map((row) => row.identifier).filter((id) => id.startsWith("doi:")),
  );
  const byDOI = new Map();
  for (const item of existing) {
    const id = identity(item.toJSON());
    if (!wanted.has(id)) continue;
    if (!byDOI.has(id)) byDOI.set(id, []);
    byDOI.get(id).push(item);
  }
  const add = [],
    ambiguous = [];
  for (const [identifier, items] of byDOI) {
    if (items.length > 1)
      ambiguous.push({ identifier, keys: items.map((item) => item.key) });
    else if (!items[0].inCollection(collection.id)) add.push(items[0]);
  }
  return { add, ambiguous };
}

async function describeAttachment(item) {
  const mode = item.attachmentLinkMode;
  const linked = mode === Zotero.Attachments.LINK_MODE_LINKED_FILE;
  const url = mode === Zotero.Attachments.LINK_MODE_LINKED_URL;
  const file = url ? null : await item.getFilePathAsync();
  return {
    key: item.key,
    name: url
      ? item.getField("title")
      : item.attachmentFilename || item.getField("title"),
    mode: url ? "url" : linked ? "linked" : "stored",
    available: url ? null : !!file && (await IOUtils.exists(file)),
  };
}

// File paths are passed only to the local packer, never written to the manifest.
async function snapshotLibrary(api) {
  const csl = {};
  const libraryID = Zotero.Libraries.userLibraryID;
  const { collections } = await execute(null, { command: "collections" });
  const records = [],
    attachments = [],
    notes = [],
    annotations = [];
  for (const item of await Zotero.Items.getAll(libraryID, false, false)) {
    if (item.deleted) continue;
    if (item.isRegularItem()) {
      records.push(item.toJSON());
      try {
        const ref = api.officeRecord(item);
        if (ref) csl[item.key] = ref;
      } catch (error) {
        Zotero.logError(error);
      }
    } else if (item.isAttachment() && item.parentKey) {
      const row = item.toJSON({ skipStorageProperties: true });
      if (
        !["imported_file", "linked_file", "linked_url"].includes(row.linkMode)
      )
        throw new Error("Unsupported attachment type: " + item.key);
      delete row.path;
      if (row.linkMode !== "linked_url") {
        row.filename = item.attachmentFilename;
        if (row.linkMode === "linked_file")
          row.sourcePath = await item.getFilePathAsync();
      }
      attachments.push(row);
    } else if (item.isNote() && item.parentKey) notes.push(item.toJSON());
    else if (item.isAnnotation() && item.parentKey)
      annotations.push(item.toJSON());
    else throw new Error("Unsupported library item: " + item.key);
  }
  return { collections, records, attachments, notes, annotations, csl };
}

async function restoreLibrary({
  collections,
  records,
  attachments,
  notes = [],
  annotations = [],
}) {
  const libraryID = Zotero.Libraries.userLibraryID;
  async function prepare(object, key) {
    object.libraryID = libraryID;
    object.key = key;
    await object.loadPrimaryData(false, false);
    if (object.id) throw new Error("Existing key: " + key);
    return object;
  }
  await Zotero.DB.executeTransaction(async () => {
    for (const row of collections) {
      const collection = await prepare(new Zotero.Collection(), row.key);
      collection.name = row.name;
      if (row.parent) collection.parentKey = row.parent;
      await collection.save();
    }
    for (const row of [...records, ...attachments, ...notes, ...annotations]) {
      const item = await prepare(new Zotero.Item(), row.key);
      item.fromJSON(row, { strict: true });
      await item.save({ skipDateModifiedUpdate: true });
    }
  });
  return { saved: records.length };
}
