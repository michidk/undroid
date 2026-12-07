// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { receiveBrowserSeed } from '../scripts/android-seed-upload.ts';
import { MAX_BROWSER_SEED_BYTES } from '../guest/android/seed-limits.ts';

const identity = 'a'.repeat(64);
const request = (bytes: Uint8Array, build = identity, checksum = createHash('sha256').update(bytes).digest('hex')) => new Request('http://localhost/__android_seed', {
	method: 'POST', headers: { 'X-Android-Identity': build, 'X-Android-SHA256': checksum }, body: new Blob([new Uint8Array(bytes)]),
});
test('browser seed upload preserves bytes and binds its manifest to the source build', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'undroid-seed-test-'));
	try {
		const data = Uint8Array.of(31, 139, 8, 0, 3, 7, 9);
		await receiveBrowserSeed(request(data), identity, directory);
		assert.deepEqual(new Uint8Array(await readFile(join(directory, 'data.tar.gz'))), data);
		assert.deepEqual(JSON.parse(await readFile(join(directory, 'seed.json'), 'utf8')), { version: 1, identity, bytes: 7, sha256: createHash('sha256').update(data).digest('hex') });
		await assert.rejects(receiveBrowserSeed(request(data, 'b'.repeat(64)), identity, directory), /identity/);
		await assert.rejects(receiveBrowserSeed(request(data, identity, '0'.repeat(64)), identity, directory), /checksum/);
		assert.deepEqual(new Uint8Array(await readFile(join(directory, 'data.tar.gz'))), data);
		assert.deepEqual((await readdir(directory)).sort(), ['data.tar.gz', 'seed.json']);
	} finally { await rm(directory, { recursive: true, force: true }); }
});

test('browser seed upload rejects an oversized stream before writing the chunk', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'undroid-seed-limit-'));
	try {
		const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(MAX_BROWSER_SEED_BYTES + 1)); controller.close(); } });
		const init = { method: 'POST', headers: { 'X-Android-Identity': identity, 'X-Android-SHA256': '0'.repeat(64) }, body: stream, duplex: 'half' };
		const upload = new Request('http://localhost/__android_seed', init);
		await assert.rejects(receiveBrowserSeed(upload, identity, directory), /160 MiB/);
		assert.deepEqual(await readdir(directory), []);
	} finally { await rm(directory, { recursive: true, force: true }); }
});
