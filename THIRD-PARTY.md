<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Pooya Parsa <pooya@pi0.io> -->

# Third-party software

Undroid includes the unkernel engine, Android images and the website dependencies
listed below. The engine is GPL-2.0-or-later ([LICENSE](LICENSE)); its JavaScript
runtime and the website are MIT licensed ([LICENSE-MIT](LICENSE-MIT)).
Upstream engine source is at <https://github.com/pithings/unkernel> and this
Android fork is at <https://github.com/michidk/undroid>.

## Undroid website components

The Undroid interface uses [shadcn/ui](https://ui.shadcn.com/) components
under the MIT license, Copyright (c) 2023 shadcn. Its React, Radix UI,
clsx and tailwind-merge dependencies are MIT licensed. Lucide icons are
ISC and MIT licensed, and class-variance-authority is Apache-2.0 licensed.
Their full notices ship in the website's `licenses/` directory, including
[the shadcn/ui notice](licenses/shadcn.txt).

## The kernel bundle (`unkernel.wasm`)

- **Linux** 7.3, GPL-2.0 ([LICENSE](LICENSE) has the text). The source is
  the stable tag from kernel.org plus [kernel/patches/linux](kernel/patches/linux),
  whose `arch/wasm` grew from [linux-wasm](https://github.com/joelseverin/linux-wasm)
  by Joel Severin.
- **BusyBox** 1.37.0, GPL-2.0: Alpine Linux's `busybox-static` package
  (pinned in [guest/base/pins.sh](guest/base/pins.sh)), in the base
  initramfs. Its source is at <https://busybox.net> and in Alpine's
  [aports](https://gitlab.alpinelinux.org/alpine/aports/-/tree/master/main/busybox).

## The guest GL renderer (`virgl.mjs`, `virgl.wasm`)

[virglrenderer](https://gitlab.freedesktop.org/virgl/virglrenderer) 1.3.0
with [gl/patches/virglrenderer](gl/patches/virglrenderer), compiled to wasm
by [Emscripten](https://emscripten.org/) 6.0.13 with unkernel's glue
([gl/wasm](gl/wasm), GPL-2.0-or-later). The module as a whole is
distributed under GPL-2.0-or-later; the parts below keep their own licenses.

- **virglrenderer**, MIT, much of it derived from
  [Mesa](https://mesa3d.org/): Copyright Red Hat, Inc., VMware, Inc.,
  Collabora Ltd., Intel Corporation, Google LLC and the other virglrenderer
  and Mesa authors.
- **Emscripten**'s runtime (the JavaScript glue and its WebGL bindings),
  MIT: Copyright (c) 2010-2014 Emscripten authors.
- **musl** (Emscripten's libc), MIT: Copyright © 2005-2020 Rich Felker,
  et al.
- **compiler-rt** (Emscripten's runtime library), Apache-2.0 WITH
  LLVM-exception: Copyright the LLVM Project contributors.

Each MIT part above is under this notice:

```
Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the "Software"),
to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included
in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL
THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.
```

virglrenderer's scatter/gather routines (`src/vrend/iov.c`) are under this one:

```
Copyright (C) 2002 Michael Ringgaard. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.
3. Neither the name of the project nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED.  IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS
OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
SUCH DAMAGE.
```

## Android browser example

The Pages example includes coi-serviceworker under the MIT license. Its license
text is copied into `licenses/`.

The Android example uses Manrope by Mikhail Sharanda and Mirko Velimirovic under
the SIL Open Font License 1.1. Its font files and license are served in `fonts/`.

The Android 17 / LineageOS 24 ARM64 image and matching kernel use Aditya
Salunkhe's [Wasmdroid fork](https://github.com/Aditya1404Sal/unkernel), pinned in
`guest/android/images.json`. Its image recipe preserves Android NOTICE files,
SELinux labels and package licenses. The underlying QEMU image is from
[jqssun/android-lineage-qemu](https://github.com/jqssun/android-lineage-qemu).
Android and LineageOS source is available at <https://android.googlesource.com/>
and <https://github.com/LineageOS>.

`guest/android/touch-input.ts` and its tests are adapted from the pinned fork's
MIT-licensed Android input implementation, copyright Aditya Salunkhe. The image
and kernel recipes retain their original GPL notices and contributor credits.
See [the image recipe guide](guest/android/virtio/README.md) for source pins,
image verification and development signing-key behavior.

The separate Bionic compatibility fixture uses Termux's `aosp-libs` and
`aosp-utils` Android 9.0.0-r76-5 packages pinned in `guest/android/pins.sh`.
Recipes and source locations are at
<https://github.com/termux/termux-packages/tree/master/packages/aosp-libs>
and <https://github.com/termux/termux-packages/tree/master/packages/aosp-utils>.
Bionic retains its BSD notices, mksh its MirOS notices, and Toybox its 0BSD notices.

## Optional F-Droid demo

The F-Droid preset downloads the official F-Droid client 2.0.3 from
https://f-droid.org/repo/org.fdroid.fdroid_2000053.apk at runtime. The APK is not
bundled in this repository or the static site. F-Droid is licensed under
GPL-3.0-or-later. Project and source: https://f-droid.org/ and
https://gitlab.com/fdroid/fdroidclient. The preset checksum is recorded in
`guest/android/apk.ts`.

## Startup decompression

The static demo bundles fzstd 0.1.1 by Arjun Barrett under the MIT license to
decode Zstandard startup artifacts in browsers. Source:
<https://github.com/101arrowz/fzstd>. Its license is copied to
`licenses/fzstd.txt` in the static site.
