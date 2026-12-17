// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { mock } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

let [search, expected] = process.argv.slice(2);
GlobalRegistrator.register({ url: `https://undroid.test/undroid/${search}` });
Object.assign(globalThis, { isSecureContext: true, crossOriginIsolated: true });
document.body.innerHTML = '<div id="root"></div>';
localStorage.setItem('unkernel-android-network-v1', 'net=off');
let supportCalls = 0;
let apkDownloads = 0;
const pendingDownload = Promise.withResolvers();
globalThis.fetch = async () => { apkDownloads++; return pendingDownload.promise; };
mock.module('https://undroid.test/undroid/runtime/web.mjs', () => ({
	checkSupport: async () => {
		supportCalls++;
		assert.equal(apkDownloads, expected !== 'start-bundled' && new URLSearchParams(location.search).has('apk') ? 1 : 0, 'Android startup must proceed while the browser download is pending');
		pendingDownload.resolve(new Response(new Uint8Array([0x50, 0x4b, 3, 4])));
		return { ok: false, problems: ['Test runtime deliberately disabled'] };
	},
}));
await import('../../pages/main.ts');
const changeTarget = value => {
	const target = document.getElementById('launch-target');
	target.value = value; target.dispatchEvent(new Event('change', { bubbles: true }));
};
if (expected === 'configured-start') {
	changeTarget('app');
	document.getElementById('launch-apk-url').value = 'https://example.com/demo.apk';
	document.getElementById('launch').click();
	expected = 'start-offline';
} else if (expected === 'home-start') {
	document.getElementById('launch').click();
	expected = 'start-home';
}
if (expected === 'config-share') {
	const copied = [];
	Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied.push(text); } } });
	for (const [id, value] of [['cpu-mode', '8'], ['display-mode', '1440p'], ['compile-mode', 'speed'], ['network-mode', 'wisp'], ['relays', 'wss://one.test/\nwss://two.test/']]) document.getElementById(id).value = value;
	changeTarget('app');
	const apk = 'https://example.com/demo.apk?release=1&token=a+b';
	document.getElementById('launch-apk-url').value = apk;
	document.getElementById('copy-config').click();
	await setImmediate();
	const link = new URL(copied[0]);
	assert.equal(link.searchParams.get('cpus'), '8');
	assert.equal(link.searchParams.get('display'), '1440p');
	assert.equal(link.searchParams.get('graphics'), 'webgl');
	assert.equal(link.searchParams.get('compile'), 'speed');
	assert.equal(link.searchParams.get('apk'), apk);
	assert.equal(link.searchParams.get('net'), 'wisp');
	assert.deepEqual(link.searchParams.getAll('wisp'), ['wss://one.test/', 'wss://two.test/']);
	assert.equal(document.getElementById('config-link-message').textContent, 'Configuration link copied.');
	changeTarget('desktop');
	document.getElementById('copy-config').click();
	await setImmediate();
	assert.equal(new URL(copied[1]).searchParams.has('apk'), false);
	changeTarget('app'); document.getElementById('launch-apk-url').value = 'javascript:alert(1)';
	document.getElementById('copy-config').click();
	await setImmediate();
	assert.equal(copied.length, 2, 'invalid app links must not reach the clipboard');
	assert.match(document.getElementById('config-link-message').textContent, /HTTPS/);
	assert.equal(supportCalls, 0, 'copying a configuration must not start Android');
} else if (expected.startsWith('start')) {
	while (document.getElementById('status')?.textContent !== 'Unable to start') await setImmediate();
	assert.equal(supportCalls, 1, 'valid APK links must start Android exactly once');
	assert.equal(document.getElementById('network-mode')?.value, expected === 'start' ? 'wisp' : 'offline');
	assert.equal(apkDownloads, expected === 'start-home' || expected === 'start-bundled' ? 0 : 1, 'APK download must start alongside VM startup');
	assert.equal(document.querySelector('main')?.getAttribute('aria-label'), 'Android workspace');
} else {
	assert.equal(supportCalls, 0, 'setup and invalid links must not start a VM');
	assert.equal(document.querySelector('main')?.getAttribute('aria-label'), 'Set up Android');
	assert.equal(document.getElementById('launch-error')?.hidden, expected !== 'error');
}
console.log('APK_PAGE_VERIFIED');
process.exit(0);
