// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import type { ApkSession } from './apk.ts';
import { applyAndroidDevice, defaultDevicePreferences, syncAndroidClock } from './environment.ts';

/** Exercise framework changes on the real guest, independently of display/input tests. */
export async function verifyAndroidEnvironment(session: ApkSession): Promise<void> {
	for (const [theme, batteryLevel, charging, browserDark, expectedDark] of [
		['browser', 73, 'usb', true, true],
		['light', 28, 'none', true, false],
		['dark', 100, 'wireless', false, true],
	] as const) {
		const output = await applyAndroidDevice(session, { ...defaultDevicePreferences, theme, batteryLevel, charging }, browserDark);
		if (!output.includes(`Night mode: ${expectedDark ? 'yes' : 'no'}`) ||
			!new RegExp(`^\\s*level: ${batteryLevel}\\s*$`, 'm').test(output) ||
			!output.includes(`USB powered: ${charging === 'usb'}`) ||
			!output.includes(`Wireless powered: ${charging === 'wireless'}`)) throw new Error(`Android device conditions did not match requested state:\n${output}`);
	}
	await syncAndroidClock(session, Date.now(), 'Europe/Berlin');
	const result = await session.vm.exec('/bin/nsenter', ['-t', session.namespace, '-m', '-p', '/system/bin/sh', '-ec', 'getprop persist.sys.timezone; date +%s'], { signal: session.signal });
	const [zone, seconds] = result.stdout.trim().split('\n');
	if (result.exitCode !== 0 || zone !== 'Europe/Berlin' || !seconds || !/^\d+$/.test(seconds) || Math.abs(Number(seconds) * 1000 - Date.now()) > 30000) throw new Error(`Android clock synchronization failed: ${result.stdout} ${result.stderr}`);
	await applyAndroidDevice(session, defaultDevicePreferences, false);
	await syncAndroidClock(session);
}
