#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# Check tools, then build Android's kernel and bootstrap initramfs.
# ./setup.sh --check checks prerequisites only. Downloads and outputs use vendor/.
set -euo pipefail

. "$(dirname "$0")/kernel/tools/env.sh"   # root, vendor, zig, real_bin, ...
cd "$root"

missing=()
note() { printf '  %-13s %s\n' "$1" "$2"; }
fail() { note "$1" "MISSING: $2"; missing+=("$1"); }

# tool NAME [HINT]: NAME must be on PATH as a real executable; sets $bin.
# Only ELF binaries are run for version checks, so a wrapper script that
# installs packages on first use is never triggered by this script.
tool() {
	bin="$(real_bin "$1")"
	if [ -z "$bin" ]; then
		fail "$1" "${2:-install it}"
		return 1
	fi
	if [ "$(head -c 4 "$bin" | od -An -tx1 | tr -d ' \n')" != 7f454c46 ]; then
		fail "$1" "only a wrapper script was found ($bin); install the real tool"
		return 1
	fi
}

check() {
	local v t avail
	echo "Checking prerequisites:"

	if tool "${ZIG:-zig}" "Zig 0.16 from https://ziglang.org/download/ (or set ZIG=)"; then
		v="$("$bin" version)"
		case "$v" in 0.16.*) note zig "$v"; zig="$bin" ;; *) fail zig "need 0.16.x, have $v" ;; esac
	fi

	if tool node "Node.js >= 24 from https://nodejs.org/"; then
		v="$("$bin" --version)"
		t="${v#v}"
		if [ "${t%%.*}" -lt 24 ] 2>/dev/null; then
			fail node "need >= 24, have $v"
		elif ! "$bin" -e 'process.exit(typeof WebAssembly.Suspending === "function" ? 0 : 1)'; then
			fail node "$v has no JSPI (WebAssembly.Suspending); need Node >= 24"
		else
			note node "$v (JSPI ok)"
		fi
	fi

	if tool clang "clang >= 21 with the WebAssembly target (22 tested)"; then
		v="$("$bin" --version | sed -n 's/.*clang version \([0-9][0-9.]*\).*/\1/p' | head -1)"
		if [ -z "$v" ] || [ "${v%%.*}" -lt 21 ]; then
			fail clang "need >= 21, have ${v:-unknown}"
		elif ! "$bin" --target=wasm64-unknown-unknown -c -x c /dev/null -o /dev/null 2>/dev/null; then
			fail clang "$v cannot target wasm64 (no WebAssembly backend)"
		else
			note clang "$v (wasm64 ok)"
		fi
	fi
	# clang++ and ld.lld build the patched wasm-ld; the llvm-* tools are used
	# by the kernel build (ideally from the same LLVM as clang).
	for t in clang++ ld.lld llvm-ar llvm-nm llvm-objcopy llvm-objdump llvm-ranlib llvm-readelf llvm-strip; do
		tool "$t" "part of LLVM (clang, lld, llvm packages)" && note "$t" ok
	done
	for t in cmake ninja gcc make flex bison bc m4 python3 git curl tar gzip bzip2 xz zstd sha256sum; do
		tool "$t" && note "$t" ok
	done
	# Kernel patch application and build scripts.
	for t in patch perl; do
		tool "$t" && note "$t" ok
	done

	avail="$(df -Pk "$root" | awk 'NR == 2 {print int($4 / 1048576)}')"
	if [ ! -d "$vendor/src/llvm22" ] && [ "${avail:-0}" -lt 10 ]; then
		note disk "WARNING: ${avail} GiB free; a full setup needs about 5 GiB"
	fi

	# Bun runs the SDK checks and Android bring-up commands.
	if command -v bun >/dev/null; then
		note bun "$(bun --version)"
	else
		note bun "not found (install Bun to run the SDK checks)"
	fi
	# Optional: zig build test also runs the A64 test guests under
	# qemu-aarch64 (QEMU_AARCH64=) and compares; without it, kwemu only.
	if [ -n "${QEMU_AARCH64:-}" ] || [ -n "$(real_bin qemu-aarch64)" ]; then
		note qemu-aarch64 "found (zig build test compares the A64 guests with it)"
	else
		note qemu-aarch64 "not found (optional, for zig build test's comparison: qemu-user)"
	fi

	if [ ${#missing[@]} -gt 0 ]; then
		echo
		echo "Missing or unusable: ${missing[*]}"
		echo "Install them with your package manager, then re-run ./setup.sh."
		return 1
	fi
	echo "All prerequisites found."
}

check || exit 1
[ "${1:-}" = --check ] && exit 0

start=$SECONDS
export ZIG="$zig"
echo
echo "== zig build (kwemu library with the JIT tier, test harness, test guests)"
# The same option kernel/build.sh passes, so it does not rebuild libkwemu.a.
"$zig" build -Dkwemu-jit="$([ "${KWEMU_JIT:-1}" = 0 ] && echo false || echo true)"
echo
echo "== kernel/build.sh all"
"$root/kernel/build.sh" all
echo
echo "Android kernel and bootstrap built in $(( (SECONDS - start) / 60 )) min."
echo "Next: bun run android:prepare && bun run android:check"
echo "See README.md for Android image preparation and Pages packaging."
