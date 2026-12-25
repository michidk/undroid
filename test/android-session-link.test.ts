// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionLink } from '../pages/session-link.ts';
import { launchDefaults, readLaunchSettings } from '../pages/launch-settings.ts';
import { DEFAULT_RELAYS, readNetworkSettings } from '../pages/network.ts';
import { readLaunchTarget } from '../pages/apk-launch.ts';

const performance = { cpus: '4', display: '1080p', graphics: 'webgl', compile: 'speed' };

test('session links include every selected performance field, APK query and repeated relay', () => {
	const apk = 'https://example.com/download?name=demo.apk&token=a+b';
	const url = sessionLink(new URL('https://undroid.test/undroid/?cpus=1&wisp=wss://old.test/'), performance,
		{ mode: 'wisp', servers: ['wss://one.test/', 'ws://127.0.0.1:8080/'] }, readLaunchTarget('app', apk));
	assert.equal(url.pathname, '/undroid/');
	assert.deepEqual(readLaunchSettings(url.searchParams, null), performance);
	assert.equal(url.searchParams.has('graphics'), false);
	assert.deepEqual(url.searchParams.getAll('wisp'), ['wss://one.test/', 'ws://127.0.0.1:8080/']);
	assert.equal(url.searchParams.has('net'), false);
	assert.equal(url.searchParams.get('apk'), apk);
});

test('Home and offline links remove stale APK and relay settings without mutating the source URL', () => {
	const base = new URL('https://undroid.test/undroid/?apk=https://example.com/old.apk&wisp=wss://old.test/');
	const url = sessionLink(base, performance, { mode: 'offline' }, readLaunchTarget('desktop', 'invalid ignored APK'));
	assert.equal(url.searchParams.has('apk'), false);
	assert.equal(url.searchParams.has('wisp'), false);
	assert.equal(url.searchParams.get('net'), 'off');
	assert.equal(base.searchParams.has('apk'), true);
	assert.throws(() => readLaunchTarget('app', ''), /HTTPS/);
	assert.throws(() => readLaunchTarget('app', 'javascript:alert(1)'), /HTTPS/);
	assert.throws(() => sessionLink(base, { ...performance, cpus: 'invalid' }, { mode: 'offline' }, { mode: 'desktop' }));
});

test('default APK links contain only the APK and override remembered settings', () => {
	const target = readLaunchTarget('app', 'https://example.com/demo.apk');
	const url = sessionLink(new URL('https://undroid.test/?cpus=8&display=small&graphics=webgl&compile=speed&net=off&wisp=wss://old.test/'), launchDefaults, { mode: 'wisp', servers: DEFAULT_RELAYS }, target);
	assert.deepEqual([...url.searchParams.keys()], ['apk']);
	assert.deepEqual(readLaunchSettings(url.searchParams, JSON.stringify(performance)), launchDefaults);
	assert.deepEqual(readNetworkSettings(url.search, 'net=off', true), { mode: 'wisp', servers: DEFAULT_RELAYS });
});

test('default Home links explicitly select defaults over saved preferences', () => {
	const url = sessionLink(new URL('https://undroid.test/'), launchDefaults, { mode: 'wisp', servers: DEFAULT_RELAYS }, { mode: 'desktop' });
	assert.equal(url.search, '?config=default');
	assert.deepEqual(readLaunchSettings(url.searchParams, JSON.stringify(performance)), launchDefaults);
	assert.deepEqual(readNetworkSettings(url.search, 'net=off', true), { mode: 'wisp', servers: DEFAULT_RELAYS });
});


test('configuration links retain low-memory mode and omit standard mode', () => {
    const normal = { cpus: '2', display: 'standard', graphics: 'webgl', compile: 'off' };
    const network = { mode: 'offline' as const };
    const low = sessionLink(new URL('https://example.test/'), { ...normal, memory: 'low' }, network, { mode: 'desktop' });
    assert.equal(low.searchParams.get('memory'), 'low');
    const standard = sessionLink(low, { ...normal, memory: 'normal' }, network, { mode: 'desktop' });
    assert.equal(standard.searchParams.has('memory'), false);
});
