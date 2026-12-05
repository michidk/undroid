// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clickAndroidHome } from '../guest/android/home-input.ts';

test('Home click moves the Android pointer before pressing at both supported display sizes', () => {
	for (const [width, height] of [[360, 640], [240, 426]]) {
		assert.ok(width && height);
		// The Android Wayland composer ignores enter coordinates. Only motion
		// writes ABS_X/ABS_Y to InputFlinger; buttons retain the last position.
		let x = 0, y = 0;
		const clicks: { x: number; y: number; pressed: boolean }[] = [];
		clickAndroidHome({ width, height, conn: 1, surface: 2, engine: {
			pointerEnter() {},
			pointerMotion(_conn, _time, nextX, nextY) { x = nextX; y = nextY; },
			pointerButton(_conn, _time, button, pressed) { assert.equal(button, 0x110); clicks.push({ x, y, pressed }); },
		} });
		assert.deepEqual(clicks, [{ x: width / 2, y: height - 24, pressed: true }, { x: width / 2, y: height - 24, pressed: false }]);
	}
});
