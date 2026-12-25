// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLaunchSettings, readLaunchSettings } from '../pages/launch-settings.ts';

test('successful setup restores all fields and each URL value takes precedence', () => {
	const saved = JSON.stringify(parseLaunchSettings({ cpus: '4', display: 'small', graphics: 'webgl', compile: 'speed' }));
	assert.deepEqual(readLaunchSettings(new URLSearchParams(), saved), { cpus: '4', display: 'small', graphics: 'webgl', compile: 'speed' });
	assert.deepEqual(readLaunchSettings(new URLSearchParams('cpus=1&graphics=webgl'), saved), { cpus: '1', display: 'standard', graphics: 'webgl', compile: 'off' });
	assert.equal(readLaunchSettings(new URLSearchParams('cpus=invalid'), saved).cpus, 'invalid');
});
test('corrupt saved settings fall back to defaults without hiding explicit URL settings', () => {
	for (const saved of ['null', '{', '{}', '{"cpus":"16","display":"small","graphics":"webgl","compile":"off"}']) {
		assert.deepEqual(readLaunchSettings(new URLSearchParams('display=small'), saved), { cpus: '2', display: 'small', graphics: 'webgl', compile: 'off' });
	}
	assert.throws(() => parseLaunchSettings({ cpus: '4', display: 'standard', graphics: 'invalid', compile: 'off' }));
});


test('eight-core and high-resolution settings persist and explicit URLs still win', () => {
	for (const display of ['1080p', '1440p']) {
		const settings = { cpus: '8', display, graphics: 'webgl', compile: 'off' };
		assert.deepEqual(parseLaunchSettings(settings), settings);
		assert.deepEqual(readLaunchSettings(new URLSearchParams(), JSON.stringify(settings)), settings);
		assert.deepEqual(readLaunchSettings(new URLSearchParams('cpus=4&display=standard'), JSON.stringify(settings)),
			{ cpus: '4', display: 'standard', graphics: 'webgl', compile: 'off' });
	}
});


test('native rendering rejects saved software mode but preserves explicit unsupported URL values for launch validation', () => {
	assert.throws(() => parseLaunchSettings({ cpus: '2', display: 'standard', graphics: 'software', compile: 'off' }));
	assert.equal(readLaunchSettings(new URLSearchParams('graphics=software'), null).graphics, 'software');
});


test('low-memory choice persists while default links override saved low-memory preferences', () => {
    const settings = { cpus: '2', display: 'standard', graphics: 'webgl', compile: 'off', memory: 'low' };
    assert.deepEqual(parseLaunchSettings(settings), settings);
    assert.deepEqual(readLaunchSettings(new URLSearchParams(), JSON.stringify(settings)), settings);
    assert.equal(readLaunchSettings(new URLSearchParams('memory=normal'), JSON.stringify(settings)).memory, 'normal');
    assert.equal(readLaunchSettings(new URLSearchParams('config=default'), JSON.stringify(settings)).memory, undefined);
    assert.throws(() => parseLaunchSettings({ ...settings, memory: 'invalid' }));
});
