// Injected into the disposable bootstrap only when --replay is set.
(async function installReplay(context) {
  const bytes = await IOUtils.read(
    PathUtils.join(PathUtils.profileDir, "reply.xml"),
  );
  context.fetch = async () =>
    new (Zotero.getMainWindow().Response)(bytes, {
      status: 200,
      headers: { "Content-Type": "application/xml" },
    });
})(ctx);
