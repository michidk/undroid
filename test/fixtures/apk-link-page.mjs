// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { mock } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

const [search, expected] = process.argv.slice(2);
GlobalRegistrator.register({ url: `https://undroid.test/undroid/${search}` });
Object.assign(globalThis, { isSecureContext: true, crossOriginIsolated: true });
document.body.innerHTML = '<div id="root"></div>';
localStorage.setItem('unkernel-android-network-v1', 'net=off');
let supportCalls = 0;
mock.module('https://undroid.test/undroid/runtime/web.mjs', () => ({
	checkSupport: async () => { supportCalls++; return { ok: false, problems: ['Test runtime deliberately disabled'] }; },
}));
await import('../../pages/main.ts');
if (expected === 'start') {
	while (document.getElementById('status')?.textContent !== 'Unable to start') await setImmediate();
	assert.equal(supportCalls, 1, 'valid APK links must start Android exactly once');
	assert.equal(document.getElementById('network-mode')?.value, 'wisp', 'saved offline mode must not break an APK launch link');
	assert.equal(document.querySelector('main')?.getAttribute('aria-label'), 'Android workspace');
} else {
	assert.equal(supportCalls, 0, 'setup and invalid links must not start a VM');
	assert.equal(document.querySelector('main')?.getAttribute('aria-label'), 'Set up Android');
	assert.equal(document.getElementById('launch-error')?.hidden, expected !== 'error');
}
console.log('APK_PAGE_VERIFIED');
process.exit(0);
