import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:archive/archive.dart';
import 'package:crispzot_cli/portable.dart';
import 'package:args/args.dart';
import 'package:path/path.dart' as p;

typedef Row = Map<String, dynamic>;
final scripts = p.dirname(p.dirname(p.dirname(Platform.script.toFilePath())));
String read(String name) => File(p.join(scripts, name)).readAsStringSync();
const marker = 'CrispZotLib v1\n';
const fields = ['title', 'author', 'isbn', 'set', 'from', 'until', 'schema'];
void require(bool ok, String reason) {
  if (!ok) throw FormatException(reason);
}

String key(String raw) {
  final value = raw.trim().toUpperCase();
  require(RegExp(r'^[A-Z0-9]{8}$').hasMatch(value), 'Invalid Zotero key');
  return value;
}

ArgParser parser() {
  final root = ArgParser()
    ..addFlag('help', abbr: 'h', negatable: false)
    ..addFlag('verbose', negatable: false)
    ..addOption(
      'zotero',
      defaultsTo: Platform.environment['ZOTERO_BIN'] ?? 'zotero',
    )
    ..addOption(
      'xpi',
      defaultsTo: p.normalize(
        p.join(scripts, '../.scaffold/build/library-search.xpi'),
      ),
    )
    ..addOption('timeout', defaultsTo: '90')
    ..addOption('library');
  root.addCommand('export').addFlag('include-linked', negatable: false);
  root.addCommand('select')
    ..addOption('collection')
    ..addMultiOption('item', splitCommas: false)
    ..addOption('output')
    ..addFlag('csl', negatable: false);
  for (final name in ['restore', 'verify', 'compare']) {
    root.addCommand(name);
  }
  for (final name in [
    'smoke',
    'collections',
    'create-collection',
    'list',
    'csl',
    'attachments',
    'attach',
    'import',
    'resolve',
    'search',
  ]) {
    final cmd = root.addCommand(name);
    if (['list', 'csl', 'import'].contains(name)) cmd.addOption('collection');
    if (name == 'list') cmd.addOption('query', defaultsTo: '');
    if (name == 'attachments') cmd.addOption('key');
    if (name == 'attach') cmd.addFlag('link', negatable: false);
    if (name == 'import')
      cmd
        ..addFlag('dry-run', negatable: false)
        ..addFlag('add-existing', negatable: false);
    if (['resolve', 'search'].contains(name))
      cmd.addOption(
        'format',
        allowed: ['json', 'ris', 'bibtex'],
        defaultsTo: 'json',
      );
    if (name == 'search') {
      for (final f in [...fields, 'endpoint', 'token', 'prefix', 'replay']) {
        cmd.addOption(f);
      }
      cmd
        ..addOption(
          'protocol',
          allowed: ['sru', 'oai', 'ixtheo'],
          defaultsTo: 'sru',
        )
        ..addOption('start', defaultsTo: '1')
        ..addOption('limit', defaultsTo: '10');
    }
  }
  return root;
}

List records(dynamic raw) {
  if (raw is Row &&
      ['crossref', 'ncbi', 'openlibrary', 'citoid'].contains(raw['source'])) {
    raw = [
      {
        ...raw,
        'publisher_name': raw['publisher'],
        'journal_title': raw['journal'],
        'document_type': raw['type'],
        'urls': raw['url'] == null || raw['url'] == '' ? [] : [raw['url']],
      },
    ];
  }
  if (raw is Row) raw = raw['records'];
  if (raw is! List || raw.isEmpty)
    throw FormatException('Expected catalog records');
  for (final r in raw) {
    require(
      r is Row &&
          r['title'] is String &&
          r['title'].trim().isNotEmpty &&
          !r.containsKey('itemType'),
      'Invalid catalog record',
    );
    for (final f in ['isbn', 'doi', 'document_type']) {
      require(r[f] == null || r[f] is String, 'Invalid $f');
    }
    for (final f in ['authors', 'editors', 'translators', 'subjects', 'urls']) {
      require(
        !r.containsKey(f) ||
            r[f] is List && (r[f] as List).every((v) => v is String),
        'Invalid $f',
      );
    }
  }
  return raw;
}

Future<Row> request(ArgResults cmd, String? library) async {
  final name = cmd.name!, args = cmd.rest;
  if (['verify', 'compare', 'select', 'export', 'restore'].contains(name)) {
    require(
      args.length == (name == 'compare' ? 2 : 1),
      'Wrong archive argument count',
    );
    if (name != 'verify')
      require(
        (library != null) == ['export', 'restore'].contains(name),
        'Check --library for $name',
      );
    if (name == 'select')
      require(
        cmd.flag('csl') != (cmd['output'] != null),
        'Choose --csl or --output',
      );
    return {'command': name};
  }
  require(
    args.length ==
        ({
              'resolve': 1,
              'create-collection': 1,
              'attach': 2,
              'import': 1,
            }[name] ??
            0),
    'Wrong argument count for $name',
  );
  if (name != 'import')
    require(
      (library == null) == ['smoke', 'resolve', 'search'].contains(name),
      'Check --library for $name',
    );
  final row = <String, dynamic>{'command': name};
  for (final field in ['collection', 'key']) {
    if (cmd.options.contains(field) && cmd[field] != null) {
      require(library != null, 'A managed library is required');
      row[field] = key(cmd[field]);
    }
  }
  if (['resolve', 'search'].contains(name) && cmd['format'] != 'json')
    row['format'] = cmd['format'];
  switch (name) {
    case 'smoke':
      row['records'] = jsonDecode(read('../test/fixtures/parity/records.json'));
    case 'resolve':
      row['identifier'] = args.first;
    case 'search':
      final start = int.parse(cmd['start']), limit = int.parse(cmd['limit']);
      require(
        start > 0 &&
            limit >= 1 &&
            limit <= 100 &&
            (cmd.option('endpoint') ?? '').isNotEmpty,
        'Invalid paging or missing endpoint',
      );
      final oai = cmd['protocol'] == 'oai',
          tokens = cmd['prefix'] != null || cmd['token'] != null;
      require(!tokens || oai, 'Tokens require OAI');
      require(
        cmd['replay'] == null || cmd['protocol'] != 'ixtheo',
        'Replay requires SRU or OAI',
      );
      row['params'] = {
        'protocol': cmd['protocol'],
        'endpoint': cmd['endpoint'],
        'startRecord': start,
        'maxRecords': limit,
        for (final f in fields)
          if ((cmd.option(f) ?? '').isNotEmpty) f: cmd[f],
        if (tokens) ...{
          'metadataPrefix': cmd['prefix'],
          'resumptionToken': cmd['token'],
        },
      };
    case 'list':
      row['query'] = cmd['query'];
    case 'create-collection':
      require(args.first.trim().isNotEmpty, 'Missing collection name');
      row['name'] = args.first.trim();
    case 'attach':
      final file = File(args.last).resolveSymbolicLinksSync();
      require(
        FileSystemEntity.isFileSync(file) &&
            !p.isWithin(Directory(library!).resolveSymbolicLinksSync(), file),
        'Choose a file outside the library',
      );
      row.addAll({'file': file, 'key': key(args.first), 'link': cmd['link']});
    case 'import':
      require(
        !cmd.flag('add-existing') || row.containsKey('collection'),
        '--add-existing requires --collection',
      );
      final json = args.first == '-'
          ? await stdin.transform(utf8.decoder).join()
          : await File(args.first).readAsString();
      row.addAll({
        'records': records(jsonDecode(json)),
        'deduplicate': library != null,
        'dryRun': cmd['dry-run'],
        'addExisting': cmd['add-existing'],
      });
  }
  return row;
}

Future<String> launch(ArgResults options, Row row, String? directory) async {
  final seconds = int.parse(options['timeout']);
  require(seconds >= 1 && seconds <= 3600, 'Invalid timeout');
  final work = Directory.systemTemp.createTempSync('crispzot-dart-');
  try {
    final profile = Directory(p.join(work.path, 'profile'))..createSync();
    final extensions = Directory(p.join(profile.path, 'extensions'))
      ..createSync();
    final home = Directory(p.join(work.path, 'home'))..createSync();
    final data =
        directory ?? (Directory(p.join(work.path, 'data'))..createSync()).path;
    File local(String name) => File(p.join(profile.path, name));
    final zip = ZipDecoder().decodeBytes(
      File(options['xpi']).readAsBytesSync(),
    );
    final original = zip.findFile('bootstrap.js');
    if (original == null) throw FormatException('Missing plugin bootstrap');
    var code = utf8.decode(original.content);
    if (row['command'] == 'search' && options.command!['replay'] != null) {
      const point = 'const ctx = { rootURI };';
      require(
        code.split(point).length == 2,
        'Incompatible bootstrap for XML replay',
      );
      File(options.command!['replay']).copySync(local('reply.xml').path);
      code = code.replaceFirst(point, '$point\nawait ${read("cli-replay.js")}');
    }
    zip.add(
      ArchiveFile.string('bootstrap.js', '$code\n${read("cli-bootstrap.js")}'),
    );
    File(
      p.join(extensions.path, 'librarysearch@example.com.xpi'),
    ).writeAsBytesSync(ZipEncoder().encode(zip));
    final prefs = jsonDecode(read('cli-prefs.json')) as Row;
    prefs['extensions.zotero.dataDir'] = data;
    local('user.js').writeAsStringSync(
      prefs.entries
          .map(
            (e) => 'user_pref(${jsonEncode(e.key)}, ${jsonEncode(e.value)});\n',
          )
          .join(),
    );
    local('request.json').writeAsStringSync(jsonEncode(row));
    final verbose = options.flag('verbose');
    final process = await Process.start(
      'setsid',
      [
        '--',
        options['zotero'],
        '-no-remote',
        '-profile',
        profile.path,
        '-headless',
        if (verbose) '-debug-text',
      ],
      environment: {
        'HOME': home.path,
        'TMPDIR': work.path,
        'MOZ_HEADLESS': '1',
      },
    );
    await process.stdin.close();
    final drains = [
      for (final stream in [process.stdout, process.stderr])
        stream.forEach((b) {
          if (verbose) stderr.add(b);
        }),
    ];
    void stop([ProcessSignal? signal]) {
      Process.killPid(-process.pid, ProcessSignal.sigkill);
      process.kill(ProcessSignal.sigkill);
    }

    final signals = [
      for (final s in [ProcessSignal.sigint, ProcessSignal.sigterm])
        s.watch().listen(stop),
    ];
    final timer = Timer(Duration(seconds: seconds), stop);
    try {
      final status = await process.exitCode;
      await Future.wait(drains);
      require(status == 0, 'Zotero exited with $status');
    } finally {
      timer.cancel();
      for (final s in signals) {
        await s.cancel();
      }
    }
    final result = jsonDecode(local('result.json').readAsStringSync()) as Row;
    if (result.containsKey('error'))
      throw StateError(result['error'].toString());
    return result['output'] ?? jsonEncode(result);
  } finally {
    work.deleteSync(recursive: true);
  }
}

FileSystemEntityType kind(String path) =>
    FileSystemEntity.typeSync(path, followLinks: false);
Future<String> managed(ArgResults options, Row row, String library) async {
  final dir = Directory(library);
  final data = p.join(library, 'data'), lock = p.join(library, '.crispzot-cli');
  final restore = row['command'] == 'restore';
  if (restore)
    require(
      kind(library) == FileSystemEntityType.notFound,
      'Restore requires a new library',
    );
  if (kind(library) == FileSystemEntityType.notFound &&
      (restore ||
          row['command'] == 'create-collection' ||
          row['command'] == 'import' &&
              row['dryRun'] == false &&
              !row.containsKey('collection'))) {
    dir.parent.createSync(recursive: true);
    final stage = dir.parent.createTempSync('.crispzot-new-');
    try {
      final staged = Directory(p.join(stage.path, 'data'))..createSync();
      final result = restore
          ? await restoreLibrary(
              options.command!.rest.single,
              staged.path,
              (req) => launch(options, req, staged.path),
            )
          : await launch(options, row, staged.path);
      require(
        kind(p.join(staged.path, 'zotero.sqlite')) == FileSystemEntityType.file,
        'Missing database',
      );
      final mark = File(p.join(stage.path, '.crispzot-cli'))
        ..writeAsStringSync(marker);
      // Exclusive creation prevents replacing a directory created while Zotero ran.
      final made = await Process.run('mkdir', ['-m', '700', '--', library]);
      require(made.exitCode == 0, 'Cannot create library');
      try {
        staged.renameSync(data);
        mark.renameSync(lock);
      } catch (_) {
        if (!staged.existsSync()) Directory(data).renameSync(staged.path);
        dir.deleteSync();
        rethrow;
      }
      return result;
    } finally {
      stage.deleteSync(recursive: true);
    }
  }
  require(
    kind(library) == FileSystemEntityType.directory &&
        kind(data) == FileSystemEntityType.directory &&
        kind(lock) == FileSystemEntityType.file &&
        kind(p.join(data, 'zotero.sqlite')) == FileSystemEntityType.file &&
        File(lock).readAsStringSync() == marker,
    'Expected a managed library',
  );
  // cat echoes the handshake only after flock acquires the shared CLI marker.
  final guard = await Process.start('flock', ['-n', '-F', lock, 'cat']);
  final errors = guard.stderr.drain<void>();
  try {
    guard.stdin.add([1]);
    await guard.stdin.flush();
    require(
      await guard.stdout.expand((bytes) => bytes).contains(1),
      'Library in use',
    );
    final cmd = options.command!;
    if (cmd.name == 'verify') return await verifyLibrary(cmd.rest.single, data);
    if (cmd.name == 'export')
      return await exportLibrary(
        cmd.rest.single,
        data,
        cmd.flag('include-linked'),
        (req) => launch(options, req, data),
      );
    return await launch(options, row, data);
  } finally {
    await guard.stdin.close();
    await guard.exitCode;
    await errors;
  }
}

Future<void> main(List<String> args) async {
  try {
    final cli = parser(), options = cli.parse(args);
    if (options.flag('help')) {
      stdout.writeln(cli.usage);
      stdout.writeln(cli.commands.keys.join(' | '));
      return;
    }
    require(Platform.isLinux, 'Native host requires Linux');
    require(
      options.command != null && options.rest.isEmpty,
      'Expected a command, see --help',
    );
    final path = options.option('library');
    require(path == null || path.trim().isNotEmpty, 'Missing library path');
    final library = path == null ? null : p.normalize(p.absolute(path));
    final row = await request(options.command!, library);
    final cmd = options.command!;
    if (library == null) {
      switch (cmd.name) {
        case 'verify':
          stdout.write(await verifyLibrary(cmd.rest.single, null));
          return;
        case 'compare':
          final first = await openLibrary(cmd.rest.first);
          stdout.write(
            jsonEncode(first.compare(await openLibrary(cmd.rest.last))),
          );
          return;
        case 'select':
          stdout.write(
            await selectLibrary(
              cmd.rest.single,
              cmd.multiOption('item').map(key).toList(),
              cmd['collection'] == null ? null : key(cmd['collection']),
              cmd.option('output'),
            ),
          );
          return;
      }
    }
    stdout.write(
      library == null
          ? await launch(options, row, null)
          : await managed(options, row, library),
    );
  } catch (error) {
    stderr.writeln(error);
    exitCode = 1;
  }
}
