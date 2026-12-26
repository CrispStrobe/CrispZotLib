import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:collection/collection.dart';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'src/office/opc/zip/zip_writer.dart';
import 'src/office/zotero/portable_library.dart';

typedef _Row = Map<String, dynamic>;
typedef Invoke = Future<String> Function(_Row request);
const _limit = 256 * 1024 * 1024;
const _tables = [
  'collections',
  'records',
  'attachments',
  'notes',
  'annotations',
];
List<_Row> _rows(_Row doc, String table) => (doc[table] as List).cast<_Row>();

Future<PortableZoteroLibrary> openLibrary(String path) async {
  final file = File(path);
  if (!FileSystemEntity.isFileSync(path))
    throw FormatException('Expected a file');
  return PortableZoteroLibrary.open(
    await PortableZoteroLibrary.readArchive(
      file.openRead(),
      size: file.lengthSync(),
    ),
  );
}

_Row _report(_Row doc) => {
  for (final t in _tables) t: _rows(doc, t).length,
  'files': doc['sha256'].length,
  'unresolved': doc['unresolved'],
};

// A hard link publishes a complete file exclusively, including on racing exports.
Future<void> publish(String target, Uint8List bytes) async {
  if (bytes.length > _limit) throw FormatException('Library exceeds 256 MiB');
  final dir = File(target).parent.createTempSync('.crispzot-export-');
  try {
    final temp = File(p.join(dir.path, 'library.zip'))
      ..writeAsBytesSync(bytes, flush: true);
    final chmod = await Process.run('chmod', ['600', '--', temp.path]);
    if (chmod.exitCode != 0)
      throw FileSystemException('Cannot protect archive', target);
    final link = await Process.run('ln', ['-T', '--', temp.path, target]);
    if (link.exitCode != 0)
      throw FileSystemException('Cannot create new archive', target);
  } finally {
    dir.deleteSync(recursive: true);
  }
}

File _stored(String data, _Row row) {
  final path = p.join(
    Directory(data).resolveSymbolicLinksSync(),
    'storage',
    row['key'],
    row['filename'],
  );
  final file = File(path);
  if (file.resolveSymbolicLinksSync() != path ||
      !FileSystemEntity.isFileSync(path)) {
    throw FormatException('Invalid storage path for ${row["key"]}');
  }
  return file;
}

Future<void> _verifyFiles(_Row doc, String data) async {
  for (final row in _rows(doc, 'attachments')) {
    if (row['linkMode'] != 'imported_file') continue;
    final digest = await sha256.bind(_stored(data, row).openRead()).single;
    if (digest.toString() != doc['sha256'][row['key']])
      throw FormatException('Stored attachment changed: ${row["key"]}');
  }
}

Future<String> verifyLibrary(String file, String? data) async {
  final library = await openLibrary(file);
  if (data != null) await _verifyFiles(library.manifest, data);
  return jsonEncode({
    ...library.verificationReport(),
    'libraryFilesChecked': data != null,
  });
}

Future<String> selectLibrary(
  String file,
  List<String> items,
  String? group,
  String? output,
) async {
  final selection = (await openLibrary(
    file,
  )).select(collection: group, keys: items);
  if (output == null) return jsonEncode(selection.citations());
  await publish(output, selection.toBytes());
  return jsonEncode(_report(selection.manifest));
}

Future<String> exportLibrary(
  String file,
  String data,
  bool includeLinked,
  Invoke invoke,
) async {
  final parent = File(file).parent.resolveSymbolicLinksSync();
  final root = p.dirname(Directory(data).resolveSymbolicLinksSync());
  if (parent == root || p.isWithin(root, parent))
    throw FormatException('Export outside the library');
  final snapshot = jsonDecode(await invoke({'command': 'export'})) as _Row;
  final children = [
    'notes',
    'annotations',
  ].any((t) => (snapshot[t] as List?)?.isNotEmpty ?? false);
  final attachments = <_Row>[], unresolved = <_Row>[];
  final hashes = <String, String>{};
  final linked = <String, File>{};
  for (final input in _rows(snapshot, 'attachments')) {
    final row = {...input};
    final source = row.remove('sourcePath') as String?;
    if (row['linkMode'] == 'linked_file') {
      final filename = row['filename'];
      if (filename is! String ||
          filename.isEmpty ||
          filename == '.' ||
          filename == '..' ||
          RegExp(r'[\\/:\x00-\x1f]').hasMatch(filename))
        throw FormatException('Invalid filename');
      if (!includeLinked ||
          source == null ||
          source.isEmpty ||
          !FileSystemEntity.isFileSync(source)) {
        unresolved.add({
          'key': row['key'],
          'parentItem': row['parentItem'],
          'filename': filename,
          'reason': source == null || source.isEmpty ? 'missing' : 'external',
        });
        continue;
      }
      linked[row['key']] = File(source);
      row['linkMode'] = 'imported_file';
    }
    if (row['linkMode'] == 'imported_file') hashes[row['key']] = '0' * 64;
    attachments.add(row);
  }
  final doc = <String, dynamic>{
    ...snapshot,
    'format': children ? 'CrispZotLib/2' : 'CrispZotLib/1',
    'attachments': attachments,
    'unresolved': unresolved,
    'sha256': hashes,
    'notes': snapshot['notes'] ?? [],
    'annotations': snapshot['annotations'] ?? [],
  };
  // Check all keys, filenames and parent references before reading storage.
  PortableZoteroLibrary.fromManifest(doc);
  if (hashes.length > 50000) throw FormatException('Too many files');
  var remaining = _limit;
  final writer = ZipWriter();
  for (final row in attachments) {
    if (row['linkMode'] != 'imported_file') continue;
    final id = row['key'] as String;
    final input = linked[id] ?? _stored(data, row);
    final bytes = await PortableZoteroLibrary.readArchive(
      input.openRead(),
      size: input.lengthSync(),
      maxBytes: remaining,
    );
    remaining -= bytes.length;
    hashes[id] = sha256.convert(bytes).toString();
    writer.addFile('files/$id', bytes, store: true);
  }
  final payload = {...doc};
  if (!children) {
    payload.remove('notes');
    payload.remove('annotations');
  }
  final json = utf8.encode(jsonEncode(payload));
  if (json.length > remaining || json.length > 64 * 1024 * 1024)
    throw FormatException('Manifest too large');
  writer.addFile('manifest.json', json, store: true);
  await publish(file, writer.close());
  return jsonEncode(_report(doc));
}

List<_Row> _ordered(List<_Row> groups) {
  final children = <String?, List<_Row>>{};
  for (final group in groups) {
    (children[group['parent']] ??= []).add(group);
  }
  final result = [...?children[null]];
  for (var i = 0; i < result.length; i++) {
    result.addAll(children[result[i]['key']] ?? []);
  }
  return result;
}

Map<String, _Row> _canonical(List<_Row> rows) {
  final result = <String, _Row>{};
  for (final row in rows) {
    final id = row['key'] as String;
    if (result.containsKey(id)) throw FormatException('Duplicate readback key');
    result[id] = {
      ...row,
      if (row.containsKey('collections'))
        'collections': List<String>.from(row['collections'])..sort(),
    };
  }
  return result;
}

/// Only called with a fresh private staging directory. No SQLite access.
Future<String> restoreLibrary(String file, String data, Invoke invoke) async {
  final library = await openLibrary(file);
  final doc = library.manifest;
  for (final row in _rows(doc, 'attachments')) {
    if (row['linkMode'] != 'imported_file') continue;
    final id = row['key'] as String;
    final dir = Directory(p.join(data, 'storage', id))
      ..createSync(recursive: true);
    File(
      p.join(dir.path, row['filename']),
    ).writeAsBytesSync(library.attachment(id)!);
  }
  await invoke({
    'command': 'restore',
    for (final t in _tables)
      t: t == 'collections' ? _ordered(_rows(doc, t)) : doc[t],
  });
  final actual = jsonDecode(await invoke({'command': 'export'})) as _Row;
  for (final t in _tables) {
    if (!const DeepCollectionEquality().equals(
      _canonical(_rows(doc, t)),
      _canonical(_rows(actual, t)),
    )) {
      throw FormatException('Zotero readback mismatch in $t');
    }
  }
  await _verifyFiles(doc, data);
  final before = doc['csl'] as _Row,
      after = actual['csl'] as _Row? ?? <String, dynamic>{};
  final identities = {
    'changed':
        before.keys
            .where(
              (k) => after.containsKey(k) && before[k]['id'] != after[k]['id'],
            )
            .toList()
          ..sort(),
    'added': after.keys.where((k) => !before.containsKey(k)).toList()..sort(),
    'missing': before.keys.where((k) => !after.containsKey(k)).toList()..sort(),
  };
  return jsonEncode({
    ..._report(doc),
    'verified': true,
    'citationIdentities': identities,
  });
}
