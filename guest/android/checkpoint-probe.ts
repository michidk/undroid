// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Only capture before Android opens virtio-gpu. Live GPU state is not serializable.
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createKernel } from '../../js/node.ts';
import { readSeed, restoreSeed, seedIdentity } from './seed.ts';
import { parseBootAssets } from '../../pages/boot-assets.ts';
import { encodeAndroidCheckpoint, decodeAndroidCheckpoint } from './checkpoint.ts';

const root = resolve(import.meta.dirname, '../..');
const assets = resolve(root, 'dist-pages');
const boot = parseBootAssets(JSON.parse(await readFile(resolve(assets, 'android/boot.json'), 'utf8')));
if (process.env.ANDROID_CAPTURE_SOURCE) throw new Error('Recapturing a booted GPU checkpoint is unsupported; capture a fresh pre-init checkpoint');
if (process.env.ANDROID_EXPORT_SEED) throw new Error('Prepared app data must be exported by the framework probe after verifying Home');
const options = {
	kernel: resolve(assets, 'runtime/unkernel.wasm'), memoryMiB: 2048, cpus: 1,
	cmdline: 'console=hvc0 rdinit=/init loglevel=3 androidboot.hardware=virtio kwinput.touch=1 -- androidboot.selinux=permissive androidboot.serialno=unkernel',
	gpu: true, display: { width: 360, height: 640 },
	...(process.env.ANDROID_WISP ? { net: { kind: 'net' as const, backend: { kind: 'wisp' as const, servers: process.env.ANDROID_WISP } } } : {}),
	disks: [{ kind: 'file' as const, path: resolve(assets, 'android/system.erofs'), readOnly: true }],
};
let vm = await createKernel(options);
const exec = async (command: string, input?: Uint8Array) => {
	const result = await vm.exec('/bin/sh', ['-ec', command], { input, env: { ANDROID_DISK_FORMAT: 'erofs' }, signal: AbortSignal.timeout(60000) });
	if (result.exitCode) throw new Error(result.stderr || result.stdout || `Guest command failed: ${command}`);
	return result.stdout;
};
try {
	await exec(await readFile(resolve(assets, 'android/runtime.sh'), 'utf8'));
	await exec('mkdir -p /android/system/app/BrowserHome; cat > /android/system/app/BrowserHome/BrowserHome.apk; chmod 644 /android/system/app/BrowserHome/BrowserHome.apk', await readFile(resolve(assets, 'android/home.apk')));
	if (process.env.ANDROID_DATA_SEED) {
		const identity = await seedIdentity(resolve(assets, 'android'), options.kernel, resolve(root, 'vendor/android/web/images.json'));
		const seed = await readSeed(process.env.ANDROID_DATA_SEED, identity);
		await restoreSeed(vm, seed.data);
	}
	await exec('test ! -e /tmp/android-init-parent; test -d /android/vendor; test -x /android/system/bin/init');
	const snapshot = await vm.snapshot({ dropCaches: true });
	const blob = await encodeAndroidCheckpoint(snapshot);
	if (blob.size > 320 * 1048576) throw new Error('Pre-init checkpoint exceeds the 320 MiB transfer budget');
	await vm.stop();
	vm = await createKernel({ ...options, restore: await decodeAndroidCheckpoint(blob) });
	await exec('test ! -e /tmp/android-init-parent; test -d /android/vendor; test -x /android/system/bin/init; echo preinit-restored');
	if (process.env.ANDROID_EXPORT_CHECKPOINT) {
		const directory = resolve(process.env.ANDROID_EXPORT_CHECKPOINT);
		const data = new Uint8Array(await blob.arrayBuffer());
		await mkdir(directory, { recursive: true });
		await writeFile(resolve(directory, 'startup.gz'), data);
		await writeFile(resolve(directory, 'startup.json'), JSON.stringify({
			version: 1, phase: 'preinit', codec: 'gzip', identity: boot.identity, cpus: 1, network: !!process.env.ANDROID_WISP,
			diskBytes: await Promise.all(options.disks.map(disk => stat(disk.path).then(value => value.size))),
			bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'),
		}, null, 2));
	}
	console.log(`Pre-init checkpoint round trip verified (${blob.size} bytes). Android and GPU boot are verified separately.`);
} finally { await vm.stop(); }
