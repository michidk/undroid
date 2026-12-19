// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apkUrl } from '../guest/android/apk-url.ts';
import { verifiedBundledApp, downloadStatus, packagePaths, validateApk, installApkUrl, openInstalledApp, type ApkSession } from '../guest/android/apk.ts';

test('APK links preserve query strings and require HTTPS without credentials or fragments', () => {
	assert.equal(apkUrl('https://example.com/download?id=42&release=1'), 'https://example.com/download?id=42&release=1');
	for (const input of ['file:///tmp/a.apk', 'http://example.com/a.apk', 'https://u:p@example.com/a.apk', 'https://example.com/a.apk#part', 'not a URL']) assert.throws(() => apkUrl(input));
});

test('uploads accept APKs larger than 64 MiB while rejecting empty and non-archive files', () => {
	validateApk(new Uint8Array([0x50, 0x4b, 3, 4, 1]));
	assert.throws(() => validateApk(new Uint8Array()));
	assert.throws(() => validateApk(new TextEncoder().encode('<html>')));
	const largeApk = new Uint8Array(65 * 1024 * 1024);
	largeApk.set([0x50, 0x4b, 3, 4]);
	validateApk(largeApk);
});

test('Android download progress validates complete files and failures', () => {
	assert.deepEqual(downloadStatus('{"state":"downloading","bytes":1024}'), { state: 'downloading', bytes: 1024 });
	assert.deepEqual(downloadStatus('{"state":"failed","message":"HTTP 404"}'), { state: 'failed', message: 'HTTP 404' });
	assert.equal(downloadStatus(JSON.stringify({ state: 'complete', bytes: 123, sha256: 'a'.repeat(64), packageName: 'org.example.app' })).state, 'complete');
	const largeBytes = 512 * 1024 * 1024;
	assert.deepEqual(downloadStatus(JSON.stringify({ state: 'downloading', bytes: largeBytes })), { state: 'downloading', bytes: largeBytes });
	assert.deepEqual(downloadStatus(JSON.stringify({ state: 'complete', bytes: largeBytes, sha256: 'a'.repeat(64), packageName: 'org.example.app' })), { state: 'complete', bytes: largeBytes, sha256: 'a'.repeat(64), packageName: 'org.example.app' });
	for (const input of ['null', '{}', '{"state":"complete","bytes":0}', '{"state":"downloading","bytes":-1}', JSON.stringify({ state: 'downloading', bytes: Number.MAX_SAFE_INTEGER + 1 }), '{"state":"complete","bytes":1,"sha256":"wrong"}']) assert.throws(() => downloadStatus(input));
});

test('package paths preserve the installed code path used to detect installs and updates', () => {
	const result = packagePaths('package:/data/app/~~abc/org.example.app-123/base.apk=org.example.app\npackage:/system/app/Settings/Settings.apk=com.android.settings\nnoise\n');
	assert.equal(result.size, 2);
	assert.equal(result.get('org.example.app'), '/data/app/~~abc/org.example.app-123/base.apk');
});

test('APK URL launch plans preserve encoded download queries and reject invalid links before boot', async () => {
	const { readApkLaunch } = await import('../pages/apk-launch.ts');
	assert.deepEqual(readApkLaunch(new URLSearchParams()), { mode: 'desktop' });
	const source = 'https://example.com/download?name=demo.apk&token=a+b%20c';
	const link = new URL('https://example.org/undroid/');
	link.searchParams.set('apk', source);
	assert.deepEqual(readApkLaunch(new URL(link.href).searchParams), { mode: 'app', url: source });
	for (const input of ['apk', 'apk=', 'apk=file:///tmp/demo.apk', 'apk=http://example.com/demo.apk']) {
		assert.throws(() => readApkLaunch(new URLSearchParams(input)), /HTTPS/);
	}
});


test('a linked APK opens its declared package even when that package was already installed at the same path', async () => {
	const calls: { file: string; args: readonly string[] }[] = [];
	const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
		exec: async (file, args = []) => {
			calls.push({ file, args });
			let stdout = '';
			if (args.includes('apk-status')) stdout = JSON.stringify({ state: 'complete', bytes: 42, sha256: 'a'.repeat(64), packageName: 'org.example.app' });
			else if (args.includes('/system/bin/pm') && args.includes('install')) stdout = 'Success\n';
			else if (args.includes('packages')) stdout = 'package:/data/app/existing/base.apk=org.example.app\n';
			else if (args.includes('resolve-activity')) stdout = 'org.example.app/.MainActivity\n';
			else if (args.includes('-ec')) stdout = 'UNDROID_APP_READY\n';
			return { exitCode: 0, stdout, stderr: '' };
		},
	} };
	const name = await installApkUrl(session, 'https://example.com/demo.apk', () => {});
	assert.equal(name, 'org.example.app');
	assert.equal(await openInstalledApp(session, name!), true);
	assert.ok(calls.some(({ args }) => args.includes('-W') && args.includes('org.example.app/.MainActivity')));
	assert.ok(calls.some(({ args }) => args.includes('/system/bin/rm')), 'downloaded APK is cleaned after installation');
	assert.ok(!calls.some(({ args }) => args.includes('android.intent.category.HOME') || args.includes('android.settings.SETTINGS')),
		'opening an APK must not warm Settings or explicitly start Home');
});

test('an app is not reported open until its activity, focus and UI thread have passed readiness', async () => {
	const reached = Promise.withResolvers<void>();
	const ready = Promise.withResolvers<{ exitCode: number; stdout: string; stderr: string }>();
	let completed = false;
	const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
		exec: async (_file, args = []) => {
			if (args.includes('-ec')) { reached.resolve(); return ready.promise; }
			return { exitCode: 0, stdout: args.includes('resolve-activity') ? 'org.example.app/.MainActivity' : 'Status: ok', stderr: '' };
		},
	} };
	let displayed = false;
	const opening = openInstalledApp(session, 'org.example.app', () => { displayed = true; }).then(value => { completed = true; return value; });
	await reached.promise;
	assert.equal(displayed, true);
	assert.equal(completed, false);
	ready.resolve({ exitCode: 0, stdout: 'UNDROID_APP_READY\n', stderr: '' });
	assert.equal(await opening, true);
});

test('missing or foreign launch activities are not opened and a cancelled session sends no guest commands', async () => {
	for (const component of ['No activity found', 'org.other.app/.MainActivity', 'org.example.app/.Main;reboot']) {
		let calls = 0;
		const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
			exec: async () => { calls++; return { exitCode: 0, stdout: component, stderr: '' }; },
		} };
		assert.equal(await openInstalledApp(session, 'org.example.app'), false);
		assert.equal(calls, 1);
	}
	const controller = new AbortController(); controller.abort();
	await assert.rejects(openInstalledApp({ namespace: '42', signal: controller.signal, vm: {
		exec: async () => { assert.fail('cancelled launch must not reach Android'); },
	} }, 'org.example.app'), /abort/i);
});

test('failed URL downloads are cleaned up and never installed', async () => {
	const seen: string[][] = [];
	const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
		exec: async (_file, args = []) => {
			seen.push([...args]);
			return { exitCode: 0, stdout: args.includes('apk-status') ? '{"state":"failed","message":"HTTP 404"}' : '', stderr: '' };
		},
	} };
	await assert.rejects(installApkUrl(session, 'https://example.com/missing.apk', () => {}), /HTTP 404/);
	assert.ok(seen.some(args => args.includes('/system/bin/rm')));
	assert.ok(!seen.some(args => args.includes('/system/bin/pm') && args.includes('install')));
});


test('launcher aliases wait for the real activity reported by Android', async () => {
	let readiness = '';
	const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
		exec: async (_file, args) => {
			let stdout = '';
			if (args.includes('resolve-activity')) stdout = 'org.example.app/.LauncherAlias';
			else if (args.includes('/system/bin/am')) stdout = 'Status: ok\nActivity: org.example.app/.RealActivity\n';
			else { readiness = args.at(-1) ?? ''; stdout = 'UNDROID_APP_READY\n'; }
			return { exitCode: 0, stdout, stderr: '' };
		},
	} };
	assert.equal(await openInstalledApp(session, 'org.example.app'), true);
	assert.match(readiness, /dumpsys -t 5 activity 'org.example.app\/\.RealActivity'/);
	assert.doesNotMatch(readiness, /LauncherAlias/);
});

test('only an exact bundled release with matching installed bytes skips installation', async () => {
	const url = 'https://f-droid.org/repo/org.fossify.math_10.apk';
	let digest = '7c5443c22d6d62c67dfe80df33ea9161ff0fa440f92590bcb45d7008b57613ed';
	const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
		exec: async (_file, args) => {
			assert.ok(args.includes('packages') || args.includes('/system/bin/sha256sum'));
			const path = '/product/app/org.fossify.math/org.fossify.math.apk';
			return { exitCode: 0, stdout: args.includes('packages') ? `package:${path}=org.fossify.math` : `${digest}  ${path}`, stderr: '' };
		},
	} };
	assert.equal(await verifiedBundledApp(session, url), 'org.fossify.math');
	assert.equal(await verifiedBundledApp(session, url.replace('_10', '_11')), undefined);
	assert.equal(await verifiedBundledApp(session, url.replace('f-droid.org', 'example.com')), undefined);
	digest = '0'.repeat(64);
	assert.equal(await verifiedBundledApp(session, url), undefined);
});

test('opening an app wakes a sleeping Android and dismisses keyguard before launch', async () => {
	const commands: string[][] = [];
	const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
		exec: async (_file, args) => {
			commands.push([...args]);
			let stdout = '';
			if (args.includes('resolve-activity')) stdout = 'org.example.app/.MainActivity';
			if (args.includes('-ec')) stdout = 'UNDROID_APP_READY';
			return { exitCode: 0, stdout, stderr: '' };
		},
	} };
	assert.equal(await openInstalledApp(session, 'org.example.app'), true);
	const wake = commands.findIndex(args => args.includes('KEYCODE_WAKEUP'));
	const unlock = commands.findIndex(args => args.includes('dismiss-keyguard'));
	const launch = commands.findIndex(args => args.includes('-W'));
	assert.ok(wake >= 0 && wake < unlock && unlock < launch);
});

test('a failed keyguard dismissal does not report or start the requested app', async () => {
	let launched = false;
	const session: ApkSession = { namespace: '42', signal: new AbortController().signal, vm: {
		exec: async (_file, args) => {
			launched ||= args.includes('-W');
			return { exitCode: args.includes('dismiss-keyguard') ? 1 : 0,
				stdout: args.includes('resolve-activity') ? 'org.example.app/.MainActivity' : '',
				stderr: args.includes('dismiss-keyguard') ? 'Cannot dismiss keyguard' : '' };
		},
	} };
	await assert.rejects(openInstalledApp(session, 'org.example.app'), /Cannot dismiss keyguard/);
	assert.equal(launched, false);
});
