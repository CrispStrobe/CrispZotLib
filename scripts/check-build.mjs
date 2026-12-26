import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const read = (path) => readFileSync(".scaffold/build/" + path, "utf8");
const manifest = JSON.parse(read("addon/manifest.json"));
const { addonID, addonRef } = pkg.config;
const zotero = manifest.applications.zotero;
assert.equal(manifest.version, pkg.version);
assert.equal(zotero.id, addonID);
assert.equal(zotero.strict_max_version, "11.*");
const channel = pkg.version.includes("-") ? "update-beta.json" : "update.json";
assert.equal(
  zotero.update_url,
  pkg.homepage + "/releases/latest/download/" + channel,
);
const update = JSON.parse(read(channel)).addons[addonID].updates.find(
  (entry) => entry.version === pkg.version,
);
assert.ok(update, "Missing current version in update feed");
assert.equal(
  update.applications.zotero.strict_max_version,
  zotero.strict_max_version,
);
const xpi = update.update_link.split("/").pop();
const digest = createHash("sha512")
  .update(readFileSync(".scaffold/build/" + xpi))
  .digest("hex");
assert.equal(update.update_hash, "sha512:" + digest);
const script = read("addon/content/scripts/" + addonRef + ".js");
assert.doesNotMatch(script, /ztoolkit-debug|zotero:\/\/plugin\b|__addonRef__/i);
assert.doesNotMatch(read("addon/bootstrap.js"), /__addon(Ref|Instance)__/);
console.log("Verified extension metadata, update hash and bundled script.");
