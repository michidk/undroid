// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import { encodePNG } from '../guest/android/display.ts';

test('native display PNG preserves RGBA rows and valid PNG chunk checksums', () => {
	const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 255, 255, 255, 0]);
	const png = Buffer.from(encodePNG({ width: 2, height: 2, data }));
	assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
	const types = [];
	for (let offset = 8; offset < png.length;) {
		const size = png.readUInt32BE(offset), type = png.toString('ascii', offset + 4, offset + 8);
		types.push(type);
		assert.equal(png.readUInt32BE(offset + 8 + size), crc32(png.subarray(offset + 4, offset + 8 + size)));
		if (type === 'IHDR') { assert.equal(png.readUInt32BE(offset + 8), 2); assert.equal(png.readUInt32BE(offset + 12), 2); }
		if (type === 'IDAT') assert.deepEqual([...inflateSync(png.subarray(offset + 8, offset + 8 + size))], [0, ...data.subarray(0, 8), 0, ...data.subarray(8)]);
		offset += size + 12;
	}
	assert.deepEqual(types, ['IHDR', 'IDAT', 'IEND']);
});

test('native display PNG rejects incomplete and invalid frames', () => {
	assert.throws(() => encodePNG({ width: 2, height: 2, data: new Uint8ClampedArray(4) }), /Invalid RGBA/);
	assert.throws(() => encodePNG({ width: 0, height: 0, data: new Uint8ClampedArray() }), /Invalid RGBA/);
});
