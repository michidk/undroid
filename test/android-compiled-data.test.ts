// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compiledDataBytes } from '../guest/android/compiled-data.ts';

test('compiled-data records preserve bytes and reject corrupt caches before guest extraction', async () => {
	const bytes = Uint8Array.of(31, 139, 8, 0, 3, 7, 9);
	const record = { version: 1, data: new Blob([bytes]), sha256: createHash('sha256').update(bytes).digest('hex') };
	assert.deepEqual(await compiledDataBytes(record), bytes);
	await assert.rejects(compiledDataBytes({ ...record, data: new Blob([Uint8Array.of(1)]) }), /checksum/);
	for (const value of [null, {}, { ...record, version: 2 }, { ...record, data: new Blob() }, { ...record, sha256: 'invalid' }]) await assert.rejects(compiledDataBytes(value), /Invalid/);
});
