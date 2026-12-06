# Android kernel

Undroid compiles Linux 7.3 to WebAssembly using the unkernel `arch/wasm` port,
based on Joel Severin's linux-wasm work. The ARM64 CPU emulator in `src/` runs
Android userspace; `include/kw_emu.h` defines its kernel contract.

`patches/linux/` and `patches/llvm/` are the source of truth for the kernel and
linker changes. `build.sh` applies those patches and builds the UP/SMP kernels.
Android's additional configuration defaults to `guest/android/kernel.config`.
The bootstrap initramfs is built from `guest/base/` and bundled with the kernel.

| Command | Output |
| --- | --- |
| `kernel/build.sh toolchain` | Patched LLVM 22.1.8 wasm-ld |
| `kernel/build.sh binaryen` | Pinned Binaryen used to lower wasm64 memory |
| `kernel/build.sh kernel` | Single-CPU kernel, then refresh an existing bundle |
| `kernel/build.sh smp` | SMP kernel, then refresh an existing bundle |
| `kernel/build.sh lower` | Lower existing kernels to 32-bit WebAssembly memory |
| `kernel/build.sh base` | Android bootstrap and `vendor/build/bundle/unkernel.wasm` |
| `kernel/build.sh stats` | Kernel with emulator counters |
| `kernel/build.sh patches` | Export durable kernel patches |
| `kernel/build.sh all` | UP/SMP kernels and Android bootstrap bundle |

Use `KW_BASE_OUT`, `KOUT`, `KOUT_SMP` and `KW_BUILD` for separate build output.
`KW_SMP=0` omits SMP and `KW_SMP=1` requires its patch in the bundle.
`KW_LLVM_DIR` can select an installed LLVM library for the patched linker.
`JOBS` sets parallelism. Downloads and build output stay under `vendor/`.

The [Android kernel workflow](../.github/workflows/android-kernel.yml) shows the
required host tools and verifies Binder plus online guest CPUs. See
[AGENTS.md](../AGENTS.md) for kernel ABI and patch workflow rules.
