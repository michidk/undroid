#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# Build the wasm kernel and bootstrap for Android.
# Steps: toolchain, binaryen, kernel, smp, lower, base, stats, patches, all.
# KW_KERNEL_CONFIG defaults to guest/android/kernel.config.
# KW_BASE_OUT, KOUT, KOUT_SMP and KW_BUILD select output locations.
# KW_SMP=0 omits SMP; KW_SMP=1 requires a matching SMP patch in the bundle.
# KW_LLVM_DIR can select an installed LLVM library for the patched linker.
# JOBS sets build parallelism; ZIG, KWEMU and KWEMU_SMP override tools.
# KWEMU_JIT=0 disables JIT; KWEMU_STATS=1 enables emulator counters.
set -euo pipefail

. "$(dirname "$0")/tools/env.sh"   # root, vendor, build, zig, pins, real_bin, ...
jobs="${JOBS:-$(nproc)}"
what="${1:-all}"
export KW_KERNEL_CONFIG="${KW_KERNEL_CONFIG:-$root/guest/android/kernel.config}"
use_real_host_tools

# Kernel base: Linux v7.3.4 from kernel.org, fetched by exact commit (shallow).
# arch/wasm is based on Joel Severin's linux-wasm (joelseverin/linux, branch
# wasm-7.0).
LINUX_REPO="${LINUX_REPO:-https://git.kernel.org/pub/scm/linux/kernel/git/stable/linux.git}"
LINUX_BASE=7595a62d45ee1a2297eafa5f2ef5d0a45142d84d
LLVM_REPO=https://github.com/llvm/llvm-project.git
LLVM_TAG=llvmorg-22.1.8
LLVM_COMMIT=ca7933e47d3a3451d81e72ac174dcb5aa28b59d1
BINARYEN_VERSION=133
BINARYEN_SHA256_x86_64=2dc9c7813f5375db93d96ead4b78222fcc3e2677bbb832297af4797782a37489
BINARYEN_SHA256_aarch64=89c07ea56faf38d0fbecf36ca8ec0721756716185f265b568e133d427f299bf8

ksrc="${KSRC:-$vendor/src/linux-wasm-kernel}"
kout="${KOUT:-$build/kernel}"
# Android bootstrap initramfs (guest/lib/env.sh).
base_out="$(realpath -m "${KW_BASE_OUT:-$build/initramfs}")"
kout_smp="${KOUT_SMP:-$build/kernel-smp}"
toolchain="$vendor/toolchain/bin"

need_clang() {
	local v
	v="$(clang --version 2>/dev/null | sed -n 's/.*clang version \([0-9]*\).*/\1/p' | head -1)"
	if [ "${v:-0}" -lt 21 ]; then
		echo "need clang >= 21 (wasm64 table64 call_indirect; tested with 22), have ${v:-none}" >&2
		exit 1
	fi
}

# git_am DIR PATCH...: apply a patch series; on failure leave DIR as it was.
git_am() {
	local dir="$1"
	shift
	if ! git -C "$dir" -c user.name=unkernel -c user.email=unkernel@localhost am "$@"; then
		git -C "$dir" am --abort || true
		echo "patches did not apply in $dir" >&2
		return 1
	fi
}

build_toolchain() {
	need_clang
	local src="$vendor/src/llvm22" out="$vendor/build/lld22"
	if [ ! -d "$src/lld/wasm" ]; then
		mkdir -p "$vendor/src"
		rm -rf "$src.tmp"
		git -c advice.detachedHead=false clone --depth 1 --branch "$LLVM_TAG" --filter=blob:none --sparse "$LLVM_REPO" "$src.tmp"
		git -C "$src.tmp" sparse-checkout set llvm lld cmake third-party libunwind/include
		if [ "$(git -C "$src.tmp" rev-parse HEAD)" != "$LLVM_COMMIT" ]; then
			echo "$LLVM_TAG is not $LLVM_COMMIT; refusing to build an unexpected LLVM" >&2
			exit 1
		fi
		mv "$src.tmp" "$src"
	fi
	if ! git -C "$src" log --oneline -3 | grep -q "linker scripts"; then
		git_am "$src" "$root"/kernel/patches/llvm/*.patch
	fi
	if [ ! -f "$out/build.ninja" ] && [ -n "${KW_LLVM_DIR:-}" ]; then
		# Reuse distribution LLVM libraries for a local lld-only build. The patched
		# wasm linker is still built from the pinned source above.
		cmake -G Ninja -S "$src/lld" -B "$out" -DCMAKE_BUILD_TYPE=Release \
			-DLLVM_DIR="$KW_LLVM_DIR" -DLLVM_LINK_LLVM_DYLIB=ON \
			-DCMAKE_C_COMPILER="$(real_bin clang)" -DCMAKE_CXX_COMPILER="$(real_bin clang++)" \
			-DLLVM_USE_LINKER=lld -DLLVM_INCLUDE_TESTS=OFF
	elif [ ! -f "$out/build.ninja" ]; then
		cmake -G Ninja -S "$src/llvm" -B "$out" -DCMAKE_BUILD_TYPE=Release \
			-DLLVM_ENABLE_PROJECTS=lld -DLLVM_TARGETS_TO_BUILD=WebAssembly \
			-DLLVM_ENABLE_ASSERTIONS=ON -DCMAKE_C_COMPILER="$(real_bin clang)" -DCMAKE_CXX_COMPILER="$(real_bin clang++)" \
			-DLLVM_USE_LINKER=lld -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_BENCHMARKS=OFF \
			-DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_ENABLE_ZSTD=OFF -DLLVM_ENABLE_LIBXML2=OFF
	fi
	ninja -C "$out" -j"$jobs" lld
	mkdir -p "$toolchain"
	for t in clang llvm-ar llvm-nm llvm-objcopy llvm-objdump llvm-ranlib llvm-readelf llvm-strip; do
		ln -sf "$(real_bin $t)" "$toolchain/$t"
	done
	ln -sf "$out/bin/lld" "$toolchain/wasm-ld"
}

prepare_kernel_tree() {
	if [ ! -e "$ksrc/.git" ]; then  # -e: a worktree has a .git file
		# Only the base commit (shallow); `git fetch --deepen N` adds history.
		rm -rf "$ksrc.tmp"
		mkdir -p "$ksrc.tmp"
		git -C "$ksrc.tmp" init -q
		git -C "$ksrc.tmp" remote add origin "$LINUX_REPO"
		git -C "$ksrc.tmp" fetch --depth 1 origin "$LINUX_BASE"
		git -C "$ksrc.tmp" checkout -q --detach FETCH_HEAD
		mv "$ksrc.tmp" "$ksrc"
	fi
	if ! git -C "$ksrc" rev-parse -q --verify kw-arm64-user >/dev/null; then
		git -C "$ksrc" checkout -q --detach "$LINUX_BASE"
		git_am "$ksrc" $(sed "s|^|$root/kernel/patches/linux/|" "$root/kernel/patches/linux/series")
		git -C "$ksrc" checkout -q -b kw-arm64-user
	fi
	# An existing branch is never re-applied: say so when what is checked
	# out (kw-arm64-user, or the branch of a KSRC worktree) no longer
	# matches the series (an older series, or commits not yet exported).
	local npatch ncommit
	npatch=$(wc -l <"$root/kernel/patches/linux/series")
	ncommit=$(git -C "$ksrc" rev-list --count "$LINUX_BASE..HEAD" 2>/dev/null || echo "?")
	if [ "$npatch" != "$ncommit" ]; then
		echo "warning: $ksrc has $ncommit commits on $LINUX_BASE, kernel/patches/linux has $npatch patches;" >&2
		echo "  export your commits (kernel/build.sh patches), or rename the branch (git -C $ksrc branch -m kw-arm64-user old) to re-apply the series" >&2
	fi
	# The emulator contract (include/kw_emu.h) is the source of truth; the
	# kernel tree has a copy (arch/wasm/include/asm/kw_emu.h). Keep the build consistent if they
	# drift, and say so: the kernel patch needs updating.
	if ! cmp -s "$root/include/kw_emu.h" "$ksrc/arch/wasm/include/asm/kw_emu.h"; then
		echo "warning: include/kw_emu.h differs from the kernel tree's arch/wasm/include/asm/kw_emu.h;" >&2
		echo "  copying it (commit it on kw-arm64-user and run kernel/build.sh patches)" >&2
		cp "$root/include/kw_emu.h" "$ksrc/arch/wasm/include/asm/kw_emu.h"
	fi
}

# The zig build option for the kwemu JIT tier (src/emu/jitcore.zig, A64:
# src/a64/jit/; .agents/a64/jit.md), on unless KWEMU_JIT=0. Hosts without
# the JIT simply answer kw_host_jit_caps() with 0.
kwemu_jit_flag() {
	if [ "${KWEMU_JIT:-1}" = 0 ]; then echo -Dkwemu-jit=false; else echo -Dkwemu-jit=true; fi
}

# kwemu_obj up|smp: the kwemu library to link into that kernel (empty for
# the stub). The SMP kernel's is built with atomics (kernel.md, SMP), into
# its own prefix, as a stats library is, so zig-out keeps the normal one.
kwemu_obj() {
	local prefix="$root/zig-out" flags=() k="${KWEMU:-}"
	if [ "$1" = smp ]; then
		prefix="$build/kwemu-smp"
		flags=(-Dkwemu-atomics=true)
		k="${KWEMU_SMP:-}"
	elif [ "${KWEMU_STATS:-0}" = 1 ]; then
		prefix="$build/kwemu-stats"
		flags=(-Dkwemu-stats=true)
	fi
	if [ "$k" = none ]; then
		echo ""
		return
	fi
	if [ -z "$k" ]; then
		# Always run it: zig build is incremental and keeps libkwemu.a current
		# (also after a `zig build` or `zig build test` without the JIT option).
		need_zig
		(cd "$root" && "$zig" build "$(kwemu_jit_flag)" "${flags[@]}" --prefix "$prefix" >&2) || return 1
		k="$prefix/lib/libkwemu.a"
	fi
	if [ ! -f "$k" ]; then
		echo "no kwemu library at $k (KWEMU=none links a stub that cannot run user code)" >&2
		return 1
	fi
	echo "$k"
}

# digest_files DIR PATH...: sha256 lines of the files under PATH (tracked or
# untracked but not ignored, when DIR is a git checkout).
digest_files() {
	local dir="$1"
	shift
	(
		cd "$dir"
		if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
			git --no-optional-locks ls-files -z -co --exclude-standard -- "$@"
		else
			find "$@" -type f ! -path '*/__pycache__/*' -print0 2>/dev/null | sort -z
		fi | xargs -0r sha256sum 2>/dev/null || true
	)
}

# kernel_stamps: export the fixed build stamps (KBUILD_BUILD_*; see the top
# of this file), unless the environment has them. Both kernels of a tree get
# the same ones, including any additional config fragment.
kernel_stamps() {
	[ -z "${stamps_done:-}" ] || return 0
	stamps_done=1
	local id when
	id="$(
		{
			echo "tree $(git -C "$ksrc" rev-parse 'HEAD^{tree}')"
			git -C "$ksrc" --no-optional-locks diff --binary HEAD
			(cd "$ksrc" && git --no-optional-locks ls-files -z -o --exclude-standard | xargs -0r sha256sum)
			digest_files "$root" src include build.zig build.zig.zon kernel/patches/llvm kernel/tools/fake-llvm
			if [ -n "${KW_KERNEL_CONFIG:-}" ]; then
				[ -f "$KW_KERNEL_CONFIG" ] || { echo "Missing kernel config: $KW_KERNEL_CONFIG" >&2; exit 1; }
				echo "additional kernel config"
				sha256sum < "$KW_KERNEL_CONFIG"
			fi
			echo "zig $("${zig:-zig}" version 2>/dev/null) jit ${KWEMU_JIT:-1} stats ${KWEMU_STATS:-0}"
		} | sha256sum | cut -c1-12
	)"
	when="$({
		git -C "$ksrc" log -1 --format=%at "$LINUX_BASE"
		git -C "$ksrc" log --format=%at "$LINUX_BASE..HEAD"
	} | sort -n | tail -1)"
	export KBUILD_BUILD_USER="${KBUILD_BUILD_USER:-unkernel}"
	export KBUILD_BUILD_HOST="${KBUILD_BUILD_HOST:-unkernel}"
	export KBUILD_BUILD_VERSION="${KBUILD_BUILD_VERSION:-$id}"
	export KBUILD_BUILD_TIMESTAMP="${KBUILD_BUILD_TIMESTAMP:-$(LC_ALL=C date -u -d "@$when")}"
	echo "kernel stamps: #$KBUILD_BUILD_VERSION $KBUILD_BUILD_TIMESTAMP ($KBUILD_BUILD_USER@$KBUILD_BUILD_HOST)"
}

# check_config OUT FRAGMENT...: every option the fragments set (a later one
# wins) must be in OUT/.config as written. Kconfig drops an option whose
# dependencies are not met without a word.
check_config() {
	local out="$1" bad
	shift
	bad="$(cd "$ksrc/arch/wasm/configs" && awk -v cfg="$out/.config" '
		function key(l) {
			if (l ~ /^CONFIG_[A-Za-z0-9_]+=/) { sub(/=.*/, "", l); return l }
			if (l ~ /^# CONFIG_[A-Za-z0-9_]+ is not set$/) { l = substr(l, 3); sub(/ is not set$/, "", l); return l }
			return ""
		}
		{ k = key($0) }
		k == "" { next }
		FILENAME != cfg { want[k] = $0; next }
		{ have[k] = $0 }
		END {
			for (k in want) {
				w = want[k]; h = (k in have) ? have[k] : "# " k " is not set"
				if (w ~ /^#/ ? h !~ /^#/ : w != h) print "  " w " (.config: " h ")"
			}
		}' "$@" "$out/.config")"
	if [ -n "$bad" ]; then
		echo "$out/.config lacks what $* set (dependencies not met?):" >&2
		echo "$bad" >&2
		return 1
	fi
}

# build_kernel [up|smp]: the UP kernel (kw_defconfig) into KOUT, or the SMP
# kernel (kw_defconfig + kw_smp.config, kwemu with atomics) into KOUT_SMP,
# from the same tree, then lowered (vmlinux32.wasm).
build_kernel() {
	local variant="${1:-up}" out="$kout" frags=(kw_defconfig) f stale= kwemu
	local extra="${KW_KERNEL_CONFIG:-}"
	if [ "$variant" = smp ]; then
		out="$kout_smp"
		frags+=(kw_smp.config)
	fi
	[ -x "$toolchain/wasm-ld" ] || build_toolchain
	prepare_kernel_tree
	kernel_stamps
	kwemu="$(kwemu_obj "$variant")" || exit 1
	local make_cmd=(make -C "$ksrc" O="$out" ARCH=wasm
		LLVM="$root/kernel/tools/fake-llvm/" REAL_LLVM="$toolchain/"
		CROSS_COMPILE=wasm64-unknown-unknown- HOSTCC=gcc KWEMU="$kwemu")
	# The wrapper (python3) and Kbuild find clang/wasm-ld through REAL_LLVM.
	mkdir -p "$out"
	# (Re)configure when there is no .config or a fragment changed since, and
	# then check the result.
	[ -f "$out/.config" ] || stale=1
	for f in "${frags[@]}"; do
		[ "$ksrc/arch/wasm/configs/$f" -nt "$out/.config" ] && stale=1
	done
	if [ -n "$stale" ]; then
		"${make_cmd[@]}" "${frags[@]}"
	fi
	# Apply a separate bring-up fragment without modifying the upstream defconfig.
	# Reconfigure every time one is requested so removed options cannot linger.
	if [ -n "$extra" ]; then
		extra="$(realpath "$extra")"
		[ -f "$extra" ] || { echo "Missing kernel config: $extra" >&2; exit 1; }
		"${make_cmd[@]}" "${frags[@]}"
		bash "$ksrc/scripts/kconfig/merge_config.sh" -m -O "$out" "$out/.config" "$extra"
		"${make_cmd[@]}" olddefconfig
		frags+=("$extra")
	fi
	check_config "$out" "${frags[@]}" || exit 1
	"${make_cmd[@]}" -j"$jobs" vmlinux
	echo "kernel ($variant): $out/vmlinux"
	lower_kernel "$out"
}

# Binaryen release binaries (wasm-opt) into vendor/toolchain/binaryen.
fetch_binaryen() {
	local v="version_$BINARYEN_VERSION" arch
	case "$(uname -m)" in
	x86_64) arch=x86_64-linux ;;
	aarch64 | arm64) arch=aarch64-linux ;;
	*) echo "no Binaryen release binary for $(uname -m); install binaryen >= $BINARYEN_VERSION and set WASM_OPT" >&2; return 1 ;;
	esac
	local tgz="binaryen-$v-$arch.tar.gz" url="https://github.com/WebAssembly/binaryen/releases/download/$v"
	local sum_var="BINARYEN_SHA256_${arch%%-*}"
	fetch_verified "$url/$tgz" "$vendor/downloads/$tgz" "${!sum_var}"
	mkdir -p "$vendor/toolchain"
	tar xzf "$vendor/downloads/$tgz" -C "$vendor/toolchain"
	ln -sfn "binaryen-$v" "$vendor/toolchain/binaryen"
	"$vendor/toolchain/binaryen/bin/wasm-opt" --version
}

find_wasm_opt() {
	local w
	for w in "${WASM_OPT:-}" "$vendor/toolchain/binaryen/bin/wasm-opt" "$(command -v wasm-opt || true)"; do
		[ -n "$w" ] && [ -x "$w" ] || continue
		# Older releases cannot lower table64 (call_indirect with an i64 index).
		if [[ "$("$w" --help 2>/dev/null)" == *--table64-lowering* ]]; then
			echo "$w"
			return
		fi
		echo "warning: $w ($("$w" --version 2>/dev/null)) has no --table64-lowering; too old" >&2
	done
}

# vmlinux32.wasm: vmlinux with its memory and table lowered to 32 bits. It runs
# on every engine (also those without memory64: Safari/WebKit, so every iOS
# browser), as fast as wasm64 in V8 and faster in JavaScriptCore, so the page
# and the bundle use it. Pointers stay i64 in code and at the JS boundary;
# every load/store, memory and table op wraps its address to i32, which is
# exact because guest RAM is < 4 GiB. The import/export signatures (and with
# them JSPI) are unchanged. Fetches the pinned Binaryen if there is no wasm-opt.
# $1: the kernel build output (default KOUT).
lower_kernel() {
	local k="${1:-$kout}" wasm_opt
	wasm_opt="$(find_wasm_opt)"
	[ -n "$wasm_opt" ] || { fetch_binaryen && wasm_opt="$(find_wasm_opt)"; } || true
	if [ -z "$wasm_opt" ]; then
		echo "lower: no wasm-opt with --table64-lowering (run '$0 binaryen' or set WASM_OPT);" >&2
		echo "  the browser page and the bundle need vmlinux32.wasm" >&2
		if [ -f "$k/vmlinux32.wasm" ] && [ "$k/vmlinux" -nt "$k/vmlinux32.wasm" ]; then
			rm -f "$k/vmlinux32.wasm"
			echo "  removed the stale $k/vmlinux32.wasm (older than vmlinux)" >&2
		fi
		return 1
	fi
	# -g keeps the name section (function names in traps and stack dumps).
	# In current Binaryen --table64-lowering is an alias of --memory64-lowering
	# (which lowers both); giving both is harmless (identical output) and also
	# covers releases where they were separate passes. -O2 then optimizes
	# the lowered module (about 4% smaller and as much faster on shell
	# commands; -O3 was no faster).
	"$wasm_opt" "$k/vmlinux" -g --memory64-lowering --table64-lowering -O2 -o "$k/vmlinux32.wasm.tmp"
	mv "$k/vmlinux32.wasm.tmp" "$k/vmlinux32.wasm"
	echo "kernel (32-bit memory): $k/vmlinux32.wasm ($("$wasm_opt" --version))"
}

# The bundle's SMP options (bundle.mjs): the SMP kernel and the file that
# caches the patch to it (reused while both kernels are the same). Unless
# KW_SMP=1 a kernel that does not match the UP one (another build of the
# tree) is left out with a warning (--smp-optional).
smp_bundle_args() {
	[ "${KW_SMP:-}" != 0 ] || return 0
	if [ -f "$kout_smp/vmlinux32.wasm" ]; then
		printf '%s\n' --smp "$kout_smp/vmlinux32.wasm" --smp-patch "$kout_smp/up.kwpatch"
		[ "${KW_SMP:-}" = 1 ] || echo --smp-optional
	elif [ "${KW_SMP:-}" = 1 ]; then
		echo "bundle: no SMP kernel $kout_smp/vmlinux32.wasm (run '$0 smp'; KW_SMP=1)" >&2
		return 1
	else
		echo "bundle: no SMP kernel ($kout_smp; '$0 smp' builds it), so no SMP patch" >&2
	fi
}

# A single-file kernel (the 32-bit-memory build) with the base initramfs
# (uncompressed: the kernel unpacks it about 10 ms faster, for about 0.75
# MiB more raw bundle; drop --no-gzip to gzip it), its command line, the
# patch to the SMP kernel bundled in custom
# sections; the runtime boots it when given no initrd of its own.
# $1: the bundle's file name (default unkernel.wasm; another name, the
# stats bundle gets no SMP patch).
bundle_base() {
	local name="${1:-unkernel.wasm}" out="$build/bundle" cpio="$base_out/base.cpio"
	if [ -n "${KW_BASE_OUT:-}" ]; then
		out="$base_out"
	fi
	[ -f "$cpio" ] || { echo "bundle: no $cpio (run '$0 base')" >&2; return 1; }
	[ -f "$kout/vmlinux32.wasm" ] || { echo "bundle: no $kout/vmlinux32.wasm (run '$0 lower')" >&2; return 1; }
	mkdir -p "$out"
	local smp=() args
	if [ "$name" = unkernel.wasm ]; then
		args="$(smp_bundle_args)" || return 1
		[ -z "$args" ] || mapfile -t smp <<< "$args"
	fi
	node "$root/kernel/tools/bundle.mjs" "$kout/vmlinux32.wasm" "$cpio" -o "$out/$name" \
		--cmdline "console=hvc0 rdinit=/init" --no-gzip "${smp[@]}"

}

# Refresh the bundle after changing either kernel when a bootstrap exists.
refresh_bundle() {
	[ -f "$base_out/base.cpio" ] && [ -f "$kout/vmlinux32.wasm" ] || return 0
	bundle_base
}

case "$what" in
patches) "$root/kernel/tools/export-patches.sh" "$ksrc" "$LINUX_BASE..HEAD" "$root/kernel/patches/linux" ;;
toolchain) build_toolchain ;;
binaryen) fetch_binaryen ;;
kernel) build_kernel up; refresh_bundle ;;
smp) build_kernel smp; refresh_bundle ;;
lower)
	lower_kernel "$kout"
	if [ -f "$kout_smp/vmlinux" ]; then lower_kernel "$kout_smp"; fi
	refresh_bundle
	;;
base) "$root/guest/build.sh" base; bundle_base ;;
stats)
	KWEMU_STATS=1
	kout="${KOUT:-$build/kernel-stats}"
	build_kernel up
	bundle_base unkernel-stats.wasm
	;;
all)
	build_kernel up
	if [ "${KW_SMP:-}" != 0 ]; then
		build_kernel smp
		KW_SMP=1   # so the bundle must carry the patch
	fi
	"$root/guest/build.sh" base
	bundle_base
	;;
*) echo "usage: $0 [toolchain|binaryen|kernel|smp|lower|base|stats|patches|all]" >&2; exit 2 ;;
esac
