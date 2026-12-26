These files are an unmodified MIT-licensed subset of
[CrispOffice](https://github.com/CrispStrobe/CrispOffice/tree/ac52219e0867ee1272208a5333d82ea1013005d6/packages/quds_office_engine/lib/src).
Keep relative paths from `packages/quds_office_engine/lib/src` and the root
LICENSE. The subset lets the standalone CLI use the same portable library
and bounded ZIP validation without requiring Flutter or the Office workspace.

When updating, copy the same Dart files from one revision, update the link
and license, then run Dart analysis and the cross-host parity tests.
