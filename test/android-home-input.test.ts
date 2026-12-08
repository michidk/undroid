// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clickAndroidHome } from '../guest/android/home-input.ts';

test('Home click moves native input to the navigation bar and holds a real tap across display densities', async () => {
	for (const [height, density, expectedY] of [[640, 160, 0.9625], [426, 120, 1 - 18 / 426], [1920, 480, 0.9625], [2560, 640, 0.9625]]) {
		assert.ok(height && density);
		const calls: unknown[] = [];
		const tap = clickAndroidHome({ height, density, evdev: {
			moveTo(x, y) { calls.push(['move', x, y]); return true; },
			tabletButton(button, pressed) { calls.push(['button', button, pressed]); return true; },
		} });
		assert.deepEqual(calls, [['move', 0.5, expectedY], ['button', 0x110, true]], 'finger must remain down until a later task');
		await tap;
		assert.deepEqual(calls, [['move', 0.5, expectedY], ['button', 0x110, true], ['button', 0x110, false]]);
	}
});
