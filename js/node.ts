// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Node runtime for Android preparation and verification.


import { createKernelOn, type CreateKernelOptions, type KernelHandle, type KernelInstance, type WorkerOption } from "./core/instance.ts";
import type { WorkerKernel } from "./core/worker-host.ts";
import { nodePlatform } from "./node/platform.ts";

export * from "./core/index.ts";
export { FileBase, FileDisk, createImageFromKwsparse, openDisk } from "./node/disk.ts";
export type { OpenDiskOptions } from "./node/disk.ts";
export { nodeFs } from "./node/nodefs.ts";
export { directBackend } from "./node/net.ts";

/**
 * The bundled kernel: vmlinux32.wasm with the base initramfs, its command
 * line and the patch to the SMP kernel in custom
 * sections. In a source checkout this resolves (through a symlink) to
 * vendor/build/bundle/unkernel.wasm.
 */
export const bundledKernelUrl: URL = new URL("./unkernel.wasm", import.meta.url);

const platform = nodePlatform(bundledKernelUrl);

/**
 * Load, compile and boot a kernel (default: the bundled one, which provides the Android bootstrap environment) and return the running
 * instance. Rejects with a BootError if it cannot start. With
 * `worker: true` the kernel is loaded, compiled and run in a worker thread
 * and the result is a WorkerKernel (no low-level `kernel`; see
 * WorkerOption for what it does not support yet).
 */
export function createKernel(opts: CreateKernelOptions & { worker: true }): Promise<WorkerKernel>;
export function createKernel(opts?: CreateKernelOptions & { worker?: false }): Promise<KernelInstance>;
export function createKernel(opts?: CreateKernelOptions & WorkerOption): Promise<KernelHandle>;
export function createKernel(opts: CreateKernelOptions & WorkerOption = {}): Promise<KernelHandle> {
	return createKernelOn(platform, opts);
}
