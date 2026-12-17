// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { downloadBrowserApk, installBrowserApk } from '../guest/android/browser-apk.ts';
import { FDROID, type ApkSession } from '../guest/android/apk.ts';

const apk = new Uint8Array([0x50, 0x4b, 3, 4, 42, 43]);

test('browser downloads preserve bytes and queries, show progress and omit credentials', async () => {
	const labels: string[] = [];
	const fetch = mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
		assert.equal(url, 'https://example.com/download?name=a.apk&x=1');
		assert.equal(init.mode, 'cors'); assert.equal(init.credentials, 'omit');
		return new Response(new ReadableStream({ start(controller) {
			controller.enqueue(apk.slice(0, 3)); controller.enqueue(apk.slice(3)); controller.close();
		} }));
	});
	try {
		const file = await downloadBrowserApk('https://example.com/download?name=a.apk&x=1', new AbortController().signal, label => labels.push(label));
		assert.ok(file);
		assert.deepEqual(new Uint8Array(await file.arrayBuffer()), apk);
		assert.ok(labels.some(label => label.includes('MiB')));
	} finally { fetch.mock.restore(); }
});

test('CORS errors, HTTP failures, HTML downloads and incorrect pinned checksums use the guest fallback', async () => {
	for (const response of [() => { throw new TypeError('Failed to fetch'); }, () => new Response('missing', { status: 404 }), () => new Response('<html>'), () => new Response(apk)]) {
		const fetch = mock.method(globalThis, 'fetch', response);
		try { assert.equal(await downloadBrowserApk(FDROID.url, new AbortController().signal, () => {}), undefined); }
		finally { fetch.mock.restore(); }
	}
});

test('a browser-downloaded APK is passed to Android without requiring WISP', async () => {
	let listings = 0;
	const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
		exec: async (_file, args, options) => {
			let stdout = '';
			assert.ok(!args.includes('dev.unkernel.home.DOWNLOAD_APK'));
			if (args.includes('packages')) stdout = listings++ ? 'package:/data/app/demo/base.apk=org.example.demo' : '';
			if (args.includes('install')) { assert.deepEqual(options.input, apk); stdout = 'Success\n'; }
			return { exitCode: 0, stdout, stderr: '' };
		},
	} };
	assert.equal(await installBrowserApk({ session, source: 'https://example.com/a.apk', download: Promise.resolve(new File([apk], 'a.apk')), progress: () => {}, allowGuest: false }), 'org.example.demo');
});

test('offline fallback explains how to recover and cancellation sends no commands', async () => {
	const controller = new AbortController();
	const session: ApkSession = { namespace: '42', signal: controller.signal, vm: { exec: async () => { assert.fail('must not dispatch guest commands'); } } };
	await assert.rejects(installBrowserApk({ session, source: 'https://example.com/a.apk', download: Promise.resolve(undefined), progress: () => {}, allowGuest: false }), /Enable Internet through WISP/);
	controller.abort();
	await assert.rejects(installBrowserApk({ session, source: 'https://example.com/a.apk', download: Promise.resolve(new File([apk], 'a.apk')), progress: () => {}, allowGuest: true }), /abort/i);
});

test('a blocked browser download preserves the Android/WISP installer and package identity', async () => {
	let guestDownload = false;
	const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
		exec: async (_file, args) => {
			guestDownload ||= args.includes('dev.unkernel.home.DOWNLOAD_APK');
			let stdout = '';
			if (args.includes('apk-status')) stdout = JSON.stringify({ state: 'complete', bytes: 42, sha256: 'a'.repeat(64), packageName: 'org.example.demo' });
			else if (args.includes('install')) stdout = 'Success\n';
			else if (args.includes('packages')) stdout = 'package:/data/app/demo/base.apk=org.example.demo';
			return { exitCode: 0, stdout, stderr: '' };
		},
	} };
	assert.equal(await installBrowserApk({ session, source: 'https://example.com/a.apk', download: Promise.resolve(undefined), progress: () => {}, allowGuest: true }), 'org.example.demo');
	assert.equal(guestDownload, true);
});

test('a cancelled browser download never fetches or produces a transferable APK', async () => {
	const controller = new AbortController(); controller.abort();
	const fetch = mock.method(globalThis, 'fetch', async () => { assert.fail('must not fetch after Stop'); });
	try { assert.equal(await downloadBrowserApk('https://example.com/a.apk', controller.signal, () => {}), undefined); }
	finally { fetch.mock.restore(); }
});

test('Stop cancels an active browser transfer without scheduling a guest fallback', async () => {
	const controller = new AbortController();
	const started = Promise.withResolvers<void>();
	const labels: string[] = [];
	const fetch = mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
		assert.ok(init.signal);
		const signal = init.signal;
		return new Response(new ReadableStream({ start(stream) {
			signal.addEventListener('abort', () => stream.error(signal.reason), { once: true });
			started.resolve();
		} }));
	});
	try {
		const download = downloadBrowserApk('https://example.com/a.apk', controller.signal, label => labels.push(label));
		await started.promise;
		controller.abort();
		assert.equal(await download, undefined);
		assert.ok(!labels.some(label => label.includes('WISP')));
	} finally { fetch.mock.restore(); }
});
