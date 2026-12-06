// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import type { KernelHandle } from '../../js/web.ts';

export const MAX_COMPILED_DATA_BYTES = 64 * 1024 * 1024;
const paths = ['Settings', 'TrebuchetQuickStep', 'SystemUI'].flatMap(apk => ['dex', 'vdex'].map(extension =>
	`dalvik-cache/arm64/system@system_ext@priv-app@${apk}@${apk}.apk@classes.${extension}`));
paths.push('local/tmp/unkernel-compiled-v2');
const sha256 = async (data: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), byte => byte.toString(16).padStart(2, '0')).join('');

/** Export only the verified built-in ART files. No APKs, accounts or device state. */
export async function exportCompiledData(vm: Pick<KernelHandle, 'spawn'>, signal: AbortSignal): Promise<Blob> {
	signal.throwIfAborted();
	const archive = await vm.spawn('/bin/tar', ['-czf', '-', '-C', '/android/data', ...paths], { pty: false });
	const abort = () => { void archive.close(); };
	signal.addEventListener('abort', abort, { once: true });
	if (signal.aborted) abort();
	let stderr = '';
	const errors = (async () => { try { for await (const bytes of archive.stderr) stderr = (stderr + new TextDecoder().decode(bytes)).slice(-4000); } catch { /* Exit and signal are checked below. */ } })();
	let complete = false;
	try {
		const chunks: Uint8Array<ArrayBuffer>[] = []; let size = 0;
		for await (const bytes of archive.stdout) {
			signal.throwIfAborted(); size += bytes.byteLength;
			if (size > MAX_COMPILED_DATA_BYTES) throw new Error('Compiled app data exceeds its 64 MiB cache budget');
			chunks.push(new Uint8Array(bytes));
		}
		await errors;
		const ended = await archive.ended;
		signal.throwIfAborted();
		if (ended.type !== 'exit' || ended.code !== 0 || size === 0) throw new Error(`Could not export compiled apps: ${stderr}`);
		complete = true;
		return new Blob(chunks, { type: 'application/gzip' });
	} finally {
		signal.removeEventListener('abort', abort);
		if (!complete) await archive.close();
	}
}

export async function applyCompiledData(vm: Pick<KernelHandle, 'exec'>, data: Uint8Array, signal: AbortSignal): Promise<void> {
	if (data.byteLength === 0 || data.byteLength > MAX_COMPILED_DATA_BYTES) throw new Error('Invalid compiled-data size');
	try {
		const result = await vm.exec('/bin/tar', ['-xzf', '-', '-C', '/android/data'], { input: data, signal });
		if (result.exitCode !== 0) throw new Error(`Could not apply compiled apps: ${result.stderr}`);
	} catch (cause) {
		// These files are applied before Android starts; remove partial artifacts
		// so ART can regenerate its normal cache after an interrupted extraction.
		if (!signal.aborted) await vm.exec('/bin/rm', ['-f', ...paths.map(path => `/android/data/${path}`)], { signal });
		throw cause;
	}
}

async function database(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open('undroid-compiled-apps-v1', 1);
		request.onupgradeneeded = () => request.result.createObjectStore('artifacts');
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}
export async function compiledDataBytes(record: unknown): Promise<Uint8Array> {
	if (!record || typeof record !== 'object' || !('version' in record) || record.version !== 1 ||
		!('data' in record) || !(record.data instanceof Blob) || !record.data.size || record.data.size > MAX_COMPILED_DATA_BYTES ||
		!('sha256' in record) || typeof record.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(record.sha256)) throw new Error('Invalid compiled-data cache record');
	const bytes = await record.data.arrayBuffer();
	if (await sha256(bytes) !== record.sha256) throw new Error('Compiled-data checksum mismatch');
	return new Uint8Array(bytes);
}
export async function loadCompiledData(identity: string): Promise<Uint8Array | undefined> {
	const db = await database();
	try {
		const record = await new Promise<unknown>((resolve, reject) => {
			const request = db.transaction('artifacts', 'readonly').objectStore('artifacts').get(identity);
			request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
		});
		return record === undefined ? undefined : compiledDataBytes(record);
	} finally { db.close(); }
}
export async function saveCompiledData(identity: string, data: Blob): Promise<void> {
	if (!data.size || data.size > MAX_COMPILED_DATA_BYTES) throw new Error('Invalid compiled-data size');
	const record = { version: 1, data, sha256: await sha256(await data.arrayBuffer()) };
	const db = await database();
	try {
		await new Promise<void>((resolve, reject) => {
			const transaction = db.transaction('artifacts', 'readwrite');
			const store = transaction.objectStore('artifacts');
			store.clear(); store.put(record, identity);
			transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error);
		});
	} finally { db.close(); }
}
export async function clearCompiledData(identity?: string): Promise<void> {
	const db = await database();
	try {
		await new Promise<void>((resolve, reject) => {
			const transaction = db.transaction('artifacts', 'readwrite');
			const store = transaction.objectStore('artifacts');
			if (identity === undefined) store.clear(); else store.delete(identity);
			transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error);
		});
	} finally { db.close(); }
}
