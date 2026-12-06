// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Browser runtime for the Android VM, disks, networking and WebGL renderer.


import { createKernelOn, type CreateKernelOptions, type KernelHandle, type KernelInstance, type WorkerOption } from "./core/instance.ts";
import type { WorkerKernel } from "./core/worker-host.ts";
import { webPlatform } from "./web/platform.ts";

export * from "./core/index.ts";
export { IdbStore, openHttpDisk, resetHttpDisk } from "./web/disk.ts";
export type { HttpDiskOptions, IdbStoreOptions } from "./web/disk.ts";
export { DEFAULT_MEMORY_FALLBACK_MIB, autoMemoryMiB, isMobile } from "./web/memory.ts";
export { createAudioOut } from "./web/audio.ts";
export type { AudioOut, AudioOutOptions, AudioOutState, AudioOutStats } from "./web/audio.ts";
export { webCpuBlocker } from "./web/cpu.ts";

/**
 * The bundled kernel: vmlinux32.wasm with the base initramfs, its command
 * line and the patch to the SMP kernel in custom
 * sections, next to this module (bundlers that understand
 * `new URL(..., import.meta.url)` emit it as an asset).
 */
export const bundledKernelUrl: URL = new URL("./unkernel.wasm", import.meta.url);

/**
 * The guest GL renderer (createKernel({ gl: true })): virglrenderer compiled
 * to wasm, an emscripten module with virgl.wasm next to it, both next to
 * this module. Imported only when `gl` asks for it.
 */
export const bundledGlUrl: URL = new URL("./virgl.mjs", import.meta.url);

const platform = webPlatform(bundledKernelUrl, bundledGlUrl);

/**
 * Load, compile and boot a kernel (default: the bundled one, which provides the Android bootstrap environment) and return the running
 * instance. Rejects with a BootError if it cannot start.
 * Memory defaults to autoMemoryMiB() with DEFAULT_MEMORY_FALLBACK_MIB. With
 * `worker: true` the kernel is loaded, compiled and run in a Web Worker and
 * the result is a WorkerKernel (experimental; disks and the network as
 * specs, see WorkerOption).
 */
export function createKernel(opts: CreateKernelOptions & { worker: true }): Promise<WorkerKernel>;
export function createKernel(opts?: CreateKernelOptions & { worker?: false }): Promise<KernelInstance>;
export function createKernel(opts?: CreateKernelOptions & WorkerOption): Promise<KernelHandle>;
export function createKernel(opts: CreateKernelOptions & WorkerOption = {}): Promise<KernelHandle> {
	return createKernelOn(platform, opts);
}
