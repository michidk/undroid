// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecOptions, ExecResult } from '../js/core/tty.ts';
import { applyAndroidDevice, defaultDevicePreferences, parseDevicePreferences, syncAndroidClock } from '../guest/android/environment.ts';
import type { ApkSession } from '../guest/android/apk.ts';

function guest(exitCode = 0) {
	const scripts: string[] = [];
	function exec(file: string, args?: readonly string[], opts?: ExecOptions & { encoding?: 'utf8' }): Promise<ExecResult<string>>;
	function exec(file: string, args: readonly string[] | undefined, opts: ExecOptions & { encoding: 'buffer' }): Promise<ExecResult<Uint8Array>>;
	async function exec(file: string, args?: readonly string[], opts?: ExecOptions): Promise<ExecResult<string | Uint8Array>> {
		assert.equal(file, '/bin/nsenter');
		assert.deepEqual(args?.slice(0, 6), ['-t', '123', '-m', '-p', '/system/bin/sh', '-ec']);
		scripts.push(args?.[6] ?? '');
		const stdout = opts?.encoding === 'buffer' ? new Uint8Array() : 'guest state';
		const stderr = opts?.encoding === 'buffer' ? new Uint8Array() : exitCode ? 'Permission denied' : '';
		return { stdout, stderr, exitCode, signal: null };
	}
	const session: ApkSession = { vm: { exec }, namespace: '123', signal: new AbortController().signal };
	return { session, scripts };
}

test('device settings validate battery bounds and all selectable modes', () => {
	for (const batteryLevel of [0, 1, 100]) assert.equal(parseDevicePreferences({ ...defaultDevicePreferences, batteryLevel }).batteryLevel, batteryLevel);
	for (const batteryLevel of [-1, 101, 2.5, NaN, '50', undefined]) assert.throws(() => parseDevicePreferences({ ...defaultDevicePreferences, batteryLevel }));
	for (const value of [null, {}, { ...defaultDevicePreferences, theme: 'auto' }, { ...defaultDevicePreferences, charging: 'invalid' }, { ...defaultDevicePreferences, batterySaver: 'false' }]) assert.throws(() => parseDevicePreferences(value));
});

test('browser theme follows dark preference and explicit light overrides it', async () => {
	const { session, scripts } = guest();
	await applyAndroidDevice(session, defaultDevicePreferences, true);
	await applyAndroidDevice(session, { ...defaultDevicePreferences, theme: 'light' }, true);
	assert.ok(scripts[0]?.includes('cmd uimode night yes'));
	assert.ok(scripts[1]?.includes('cmd uimode night no'));
});

test('battery simulation clears other power sources and sends consistent status', async () => {
	const { session, scripts } = guest();
	await applyAndroidDevice(session, { ...defaultDevicePreferences, batteryLevel: 42, charging: 'wireless', batterySaver: true }, false);
	assert.ok(scripts[0]?.includes('cmd battery set ac 0\ncmd battery set usb 0\ncmd battery set wireless 1'));
	assert.ok(scripts[0]?.includes('cmd battery set level 42\ncmd battery set status 2'));
	assert.ok(scripts[0]?.includes('cmd power set-mode 1'));
	await applyAndroidDevice(session, { ...defaultDevicePreferences, charging: 'usb' }, false);
	assert.ok(scripts[1]?.includes('cmd battery set status 5'));
	await applyAndroidDevice(session, defaultDevicePreferences, false);
	assert.ok(scripts[2]?.includes('cmd battery set status 3'));
});

test('clock uses Unix milliseconds independently of the local time zone', async () => {
	const { session, scripts } = guest();
	await syncAndroidClock(session, 1800000000123, 'Europe/Berlin');
	assert.ok(scripts[0]?.includes("cmd alarm set-timezone 'Europe/Berlin'"));
	assert.ok(scripts[0]?.includes('cmd alarm set-time 1800000000123'));
	assert.ok(scripts[0]?.includes('settings put global auto_time 0'));
	for (const zone of ["UTC'; reboot #", 'Invalid/Zone']) assert.throws(() => syncAndroidClock(session, 0, zone));
	assert.throws(() => syncAndroidClock(session, NaN, 'UTC'));
	assert.equal(scripts.length, 1);
});

test('guest failures and stopped sessions do not report settings as applied', async () => {
	await assert.rejects(applyAndroidDevice(guest(1).session, defaultDevicePreferences, false), /Permission denied/);
	const { session, scripts } = guest();
	const controller = new AbortController(); controller.abort();
	await assert.rejects(applyAndroidDevice({ ...session, signal: controller.signal }, defaultDevicePreferences, false));
	await assert.rejects(applyAndroidDevice({ ...session, namespace: '1; reboot' }, defaultDevicePreferences, false), /namespace/);
	assert.equal(scripts.length, 0);
});
