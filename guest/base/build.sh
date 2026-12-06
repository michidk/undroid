#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# Build the BusyBox bootstrap used to prepare and control Android.
# Retain the vsock, host filesystem and control tools used by the VM harness.
set -euo pipefail

. "$(dirname "$0")/../lib/env.sh"     # root, zig, dl, base_out, cc_guest, fetch_verified, need_zig
. "$guest/lib/stage.sh"               # install_tree
. "$guest/base/pins.sh"               # BUSYBOX_STATIC_*
need_zig
umask 022
out="$base_out"
src="$guest/base"
mkdir -p "$out" "$dl"

fetch_verified "$BUSYBOX_STATIC_URL" "$dl/$BUSYBOX_STATIC_APK" "$BUSYBOX_STATIC_SHA256"
stage="$out/base-root"
rm -rf "$stage" "$out/base-apk"
mkdir -p "$stage/bin" "$out/base-apk"
# An apk is gzipped tar segments (signature, control, data); tar reads them
# as one archive and warns about apk's own pax headers.
tar -xzf "$dl/$BUSYBOX_STATIC_APK" -C "$out/base-apk" bin/busybox.static 2>/dev/null
install -m 755 "$out/base-apk/bin/busybox.static" "$stage/bin/busybox"
rm -rf "$out/base-apk"
# Every applet as a relative link in /bin, so /run/kw-lower/bin works after
# Android startup mounts its own system image. The names come from busybox's
# applet name table (sorted, NUL-separated, starting "[", "[["), so the
# build needs no aarch64 runner.
python3 -I - "$stage/bin/busybox" > "$out/base-applets" <<'EOF'
import re, sys
b = open(sys.argv[1], "rb").read()
i = b.find(b"\0[\0[[\0")
if i < 0 or b.find(b"\0[\0[[\0", i + 1) >= 0:
    sys.exit("busybox: no unique applet name table")
names, j = [], i + 1
while True:
    k = b.index(b"\0", j)
    n = b[j:k].decode("ascii", "replace")
    if not re.fullmatch(r"[][a-z0-9_.-]+", n):
        break
    names.append(n)
    j = k + 1
if names != sorted(names):
    sys.exit("busybox: the applet names are not sorted")
print("\n".join(names))
EOF
for a in sh mount umount pivot_root chroot dd tr init sed awk mountpoint udhcpc ip du sysctl hostname kill sleep head printf uname poweroff reboot halt; do
	grep -qx "$a" "$out/base-applets" || { echo "base: busybox has no $a applet" >&2; exit 1; }
done
while read -r a; do ln -s busybox "$stage/bin/$a"; done < "$out/base-applets"
rm "$out/base-applets"

# Mount points and the directories /init uses.
mkdir -p "$stage"/{dev,proc,sys,run,tmp,data,mnt,root,etc,kw/lib,usr/bin,usr/sbin,usr/lib}
chmod 1777 "$stage/tmp"
install_tree "$src/initramfs" "$stage"
printf '%s\n' 'root:x:0:0:root:/root:/bin/sh' > "$stage/etc/passwd"
printf '%s\n' 'root:x:0:' 'tty:x:5:' > "$stage/etc/group"
echo hvc0 > "$stage/etc/securetty"

# Shared bootstrap utilities, also copied into the Android mount namespace.
layer="$stage/kw/layer"
mkdir -p "$layer"/{data,etc/profile.d,usr/bin,usr/sbin,usr/lib/kw}
# The guest tools as one program, usr/bin/kwbox (guest/src/kwbox.c: one
# libc for all; `kwbox TOOL ARGS`), each tool's source an object with its
# main renamed.
tools=(kwvsock kwshm kwtty kw9p kwcmd)
obj="$out/kwbox-obj"
objs=()
rm -rf "$obj"
mkdir -p "$obj"
for t in "${tools[@]}"; do
	"${cc_guest[@]}" -c "-Dmain=${t}_main" -o "$obj/$t.o" "$guest/src/$t.c"
	objs+=("$obj/$t.o")
done
"${cc_guest[@]}" -o "$layer/usr/bin/kwbox" "$guest/src/kwbox.c" "${objs[@]}"
rm -rf "$obj"
ln -s /kw/layer/usr/bin/kwbox "$stage/usr/bin/kwbox"   # for the base shell
install_tree "$src/rootfs" "$layer"
ln -s /kw/layer/usr/lib/kw "$stage/usr/lib/kw"
find "$stage" -type d -exec chmod go+rx {} +
chmod 700 "$stage/root"

# The base's id (a hash of the tree: names, modes, links, contents).
id=$(tar -C "$stage" --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf - . | sha256sum | cut -c1-16)
echo "base-$id" > "$layer/usr/lib/kw-base"
echo "base id: base-$id"

# The kernel tests and benchmark, as a second archive (see the top).
tstage="$out/base-test-root"
rm -rf "$tstage"
mkdir -p "$tstage/usr/bin"
for t in kwtest kwbench; do
	"${cc_guest[@]}" -o "$tstage/usr/bin/$t" "$guest/src/test/$t.c"
done
"$zig" cc -target aarch64-linux-none -mcpu=generic -nostdlib -ffreestanding -static -O2 \
	-fno-stack-protector -s "-ffile-prefix-map=$root/=" -o "$tstage/usr/bin/abitest" "$guest/src/test/abitest.c"

nodes=(--node dev/console:c:5:1:600 --node dev/null:c:1:3:666)
python3 "$guest/tools/mkcpio.py" "$stage" "$out/base-image.cpio" "${nodes[@]}"
python3 "$guest/tools/mkcpio.py" "$tstage" "$out/base-tests.cpio"
cat "$out/base-image.cpio" "$out/base-tests.cpio" > "$out/base-test.cpio"
rm "$out/base-tests.cpio"
if [ "${KW_RELEASE:-0}" = 1 ]; then
	mv "$out/base-image.cpio" "$out/base.cpio"
else
	rm "$out/base-image.cpio"
	cp "$out/base-test.cpio" "$out/base.cpio"
fi
echo "initramfs: $out/base.cpio ($(du -k --apparent-size "$out/base.cpio" | cut -f1) KiB, $(gzip -9c "$out/base.cpio" | wc -c | awk '{ printf "%d", $1 / 1024 }') KiB gzipped)"
