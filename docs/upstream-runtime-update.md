# December 25 runtime backports

These updates preserve Undroid's native Android 17 image pin and virtio-gpu path.
They do not import the upstream Linux desktop, WASI applications or website.

| Source | Adaptation |
| --- | --- |
| Unkernel `41c0da81` (#419) | Keep JIT GC retry allocations positive at 2/4 GiB. |
| Unkernel `b078c0f8` (#432) | Answer TCP keepalive and zero-window probes. |
| Unkernel `e4ac8d8e` (#327) | Read untouched CowDisk/BaseDisk ranges directly into destination buffers; preserve subclass overrides and overlay reads. FileBase handles short reads and EOF without stale bytes. |
| Unkernel `c5092291` (#387), with its standby-worker prerequisite | Instantiate secondary workers before entering the kernel; hand over their idle task only when requested. Respect Linux CPU limits, recover failed standby workers and terminate unused workers on Stop. |
| Wasmdroid pinned source `3be2ce27`, Unkernel #342 compatibility policy | Match the host JIT capabilities to the already pinned native execution engine. Probe relaxed FMA and wide multiply; leave cross-instance tail calls disabled on WebKit. Chromium may use the existing native engine's chaining. This does not import the newer engine's non-tail dispatch loop. |
| Unkernel `606934d7` (#363) | Backport timer-aware instruction budgets to the actual checksum-pinned Android kernel source. Preserve Android IRQ-work and other Android-specific patches. |
| Wasmdroid `c649b717` | Optional low-memory policy, installed before Android init. Normal behavior remains the default. `memory=low` survives copied links and saved settings, and has its own checkpoint identity. |

## December 27 runtime update

| Source | Integrated change |
| --- | --- |
| Unkernel `c9b4a841` (#473) | Cache kernel memory views, keep receive and input queues O(1), and unroll the scalar Internet checksum. The SIMD checksum path is not imported. |
| Unkernel `fbfe227b` (#475) | Parse command-channel frames with O(1) queues and inline header reads. |
| Unkernel `56e03f9d` (#439) | Stop rounding the monotonic clock of secondary CPUs to 244 ns. |
| Unkernel `982f296b` (#430) | Keep the machine running when a reader of `vm.output` leaves. |

Reviewed and left out: #469 (SMP barriers) and #433 (deadline-server fix)
patch files that the pinned Android kernel source does not have, and #372
changes the renderer, which this project downloads as a checksum-pinned
binary instead of building. They belong with the engine and kernel migration.

## Kernel backport integrity

`guest/android/virtio/update-kernel.py` applies the reviewed patch to the pinned
source before the kernel builds. It checks both the exact original SHA-256 and
the updated SHA-256, accepts already patched sources, and rejects other input.
Its patch and script participate in the kernel CI cache key. The image pin stays
unchanged: this updates the kernel recipe, not an unrelated root kernel copy.

The timer backport retains the pinned kernel's existing host-yield path rather
than replacing its scheduler patch series. It recalculates budgets after timer
programming, host yields, idle waits and blocking SMP waits. The upstream lower
budget bound and rate estimation remain intact.

## Deliberately separate engine migration

The growing code-cache series (`cdfbc809`, `d5947d11`, `f14505e7`) changes the
kernel/kwemu ABI from the pinned interface to ABI 9, including CPU allocation,
cache layout and memory reservation. It cannot be enabled by copying a host
option or changing a fixed cache constant. It requires a coordinated execution
engine and Android kernel migration and is not included in this backport set.
The newer WebKit dispatch-loop optimization likewise needs the newer engine;
this set takes the safe no-tail-call behavior instead.

## Verification

- `bun run test` includes the new JIT and CPU-startup regression suite.
- Pages CI also runs the block and networking regressions.
- `node guest/android/multicore-probe.ts` exercises real 1/2/4/8 CPU kernel boots,
  Android cgroup/Binder mounts and concurrent guest shell work.
- Kernel CI rebuilds UP/SMP kernels and repeats that smoke test. Pages CI then
  verifies cold/prepared Android, native input, graphics, APK launch and WISP.

A successful unit test or an existing-kernel smoke test is not a measurement of
the new kernel's performance. No numerical speedup is claimed by this update.
