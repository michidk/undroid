// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import type { KernelHandle } from '../../js/web.ts';

import { MAX_BROWSER_SEED_BYTES } from './seed-limits.ts';

/** Export a disposable browser VM only after its interaction checks have passed. */
export async function exportBrowserSeed(vm: KernelHandle, namespace: string, identity: string, signal: AbortSignal): Promise<void> {
	const stopped = await vm.exec('/bin/nsenter', ['-t', namespace, '-m', '-p', '/system/bin/sh', '-ec', 'setprop ctl.stop zygote; setprop ctl.stop surfaceflinger; sleep 2; sync'], { signal });
	if (stopped.exitCode) throw new Error(`Cannot quiesce seed builder: ${stopped.stderr}`);
	const archive = await vm.spawn('/bin/tar', ['-czf', '-', '-C', '/android/data', '--exclude=./tombstones', '--exclude=./anr', '--exclude=./misc/logd', '--exclude=./system/dropbox', '.'], { pty: false, signal });
	let stderr = '';
	const errors = (async () => { for await (const bytes of archive.stderr) stderr = (stderr + new TextDecoder().decode(bytes)).slice(-4000); })().catch(error => { stderr = String(error); });
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	try {
		for await (const bytes of archive.stdout) {
			signal.throwIfAborted(); size += bytes.byteLength;
			if (size > MAX_BROWSER_SEED_BYTES) throw new Error('Prepared Android data exceeds its 160 MiB budget');
			chunks.push(new Uint8Array(bytes));
		}
		await errors;
		const ended = await archive.ended;
		if (ended.type !== 'exit' || ended.code !== 0) throw new Error(`Cannot export prepared Android data: ${stderr}`);
		const data = new Blob(chunks);
		const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await data.arrayBuffer())), byte => byte.toString(16).padStart(2, '0')).join('');
		const response = await fetch('/__android_seed', { method: 'POST', signal, body: data, headers: { 'X-Android-Identity': identity, 'X-Android-SHA256': hash } });
		if (!response.ok) throw new Error(`Seed upload failed: ${response.status} ${await response.text()}`);
	} finally { await archive.close(); }
}
