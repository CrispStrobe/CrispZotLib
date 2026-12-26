import 'dart:convert';
import 'dart:io';

/// Invoke the same plugin driver as the Node CLI, without a shell.
/// Pass an absolute path to scripts/zotero-cli.mjs when importing this file.
final class ZoteroClient {
  const ZoteroClient(this.driver, {this.node = 'node', this.library});
  final String driver;
  final String node;
  final String? library;

  List<String> _arguments(List<String> args) => [
    driver,
    if (library != null) ...['--library', library!],
    ...args,
  ];

  /// For JSON commands. Use [stream] for RIS, BibTeX or interactive stdin.
  Future<Object?> runJson(List<String> args, {Object? input}) async {
    final process = await Process.start(node, _arguments(args));
    final output = process.stdout.transform(utf8.decoder).join();
    final errors = process.stderr.transform(utf8.decoder).join();
    if (input != null) process.stdin.write(jsonEncode(input));
    await process.stdin.close();
    final status = await process.exitCode;
    final message = await errors;
    final result = await output;
    if (status != 0) throw ProcessException(node, args, message, status);
    return jsonDecode(result);
  }

  Future<int> stream(List<String> args) async {
    final child = await Process.start(
      node,
      _arguments(args),
      mode: ProcessStartMode.inheritStdio,
    );
    return child.exitCode;
  }
}

Future<void> main(List<String> args) async {
  final driver = Platform.script.resolve('zotero-cli.mjs').toFilePath();
  exitCode = await ZoteroClient(driver).stream(args);
}
