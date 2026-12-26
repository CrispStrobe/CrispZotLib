#!/usr/bin/env python3
"""Linux test-only Zotero launcher. Inherit a Unix-domain-only socket filter."""

import ctypes as c
import errno
import os
from pathlib import Path
import socket
import sys


class Arg(c.Structure):
    _fields_ = [
        ("arg", c.c_uint), ("op", c.c_uint),
        ("a", c.c_uint64), ("b", c.c_uint64),
    ]


def isolate():
    lib = c.CDLL("libseccomp.so.2")
    lib.seccomp_init.restype = c.c_void_p
    ctx = c.c_void_p(lib.seccomp_init(0x7FFF0000))  # SCMP_ACT_ALLOW
    syscall = lib.seccomp_syscall_resolve_name(b"socket")
    # SCMP_CMP_NE on the first argument. Deny new non-local sockets.
    if (not ctx or syscall < 0 or
            lib.seccomp_rule_add(ctx, 0x50000 | errno.EPERM, syscall, 1,
                                 Arg(0, 1, socket.AF_UNIX, 0)) or
            lib.seccomp_load(ctx)):
        sys.exit("Cannot isolate Zotero")
    for family in (socket.AF_INET, socket.AF_INET6):
        try:
            socket.socket(family).close()
        except PermissionError:
            continue
        sys.exit("Unexpected network access")


if __name__ == "__main__":
    binary = os.environ["CRISPZOT_REAL_BIN"]
    profile = Path(sys.argv[sys.argv.index("-profile") + 1])
    if not (profile / "request.json").is_file() or "-headless" not in sys.argv:
        sys.exit("Use only with the disposable CLI test profile")
    isolate()
    if os.environ.get("CRISPZOT_LEAN") == "1":
        with (profile / "user.js").open("a") as prefs:
            for pref in (
                "javascript.options.ion", "javascript.options.baselinejit",
                "javascript.options.wasm_baselinejit", "layers.acceleration.force-enabled",
                "browser.tabs.remote.autostart", "fission.autostart",
                "gfx.webrender.all", "media.ffmpeg.enabled",
            ):
                print(f'user_pref("{pref}", false);', file=prefs)
            print('user_pref("dom.ipc.processCount", 1);', file=prefs)
    os.execv(binary, [binary, *sys.argv[1:]])
