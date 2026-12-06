// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLaunchSettings, readLaunchSettings } from '../pages/launch-settings.ts';

test('successful setup restores all fields and each URL value takes precedence', () => {
	const saved = JSON.stringify(parseLaunchSettings({ cpus: '4', display: 'small', graphics: 'software', compile: 'speed' }));
	assert.deepEqual(readLaunchSettings(new URLSearchParams(), saved), { cpus: '4', display: 'small', graphics: 'software', compile: 'speed' });
	assert.deepEqual(readLaunchSettings(new URLSearchParams('cpus=1&graphics=webgl'), saved), { cpus: '1', display: 'small', graphics: 'webgl', compile: 'speed' });
	assert.equal(readLaunchSettings(new URLSearchParams('cpus=invalid'), saved).cpus, 'invalid');
});
test('corrupt saved settings fall back to defaults without hiding explicit URL settings', () => {
	for (const saved of ['null', '{', '{}', '{"cpus":"8","display":"small","graphics":"webgl","compile":"off"}']) {
		assert.deepEqual(readLaunchSettings(new URLSearchParams('display=small'), saved), { cpus: '2', display: 'small', graphics: 'webgl', compile: 'off' });
	}
	assert.throws(() => parseLaunchSettings({ cpus: '4', display: 'standard', graphics: 'invalid', compile: 'off' }));
});
