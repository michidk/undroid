// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
export interface AndroidDeviceSession {
	namespace: string;
	signal: AbortSignal;
	vm: { exec: (file: string, args: readonly string[], options: { signal: AbortSignal }) => Promise<{ exitCode: number | null; stdout: string; stderr: string }> };
}

export type DevicePreferences = {
	theme: 'browser' | 'light' | 'dark';
	batteryLevel: number;
	charging: 'none' | 'usb' | 'ac' | 'wireless';
	batterySaver: boolean;
};
export const defaultDevicePreferences: DevicePreferences = { theme: 'browser', batteryLevel: 100, charging: 'none', batterySaver: false };

export function parseDevicePreferences(value: unknown): DevicePreferences {
	if (!value || typeof value !== 'object' || !('theme' in value) || !('batteryLevel' in value) || !('charging' in value) || !('batterySaver' in value)) throw new Error('Invalid device settings');
	const { theme, batteryLevel, charging, batterySaver } = value;
	if (theme !== 'browser' && theme !== 'light' && theme !== 'dark') throw new Error('Choose Browser, Light or Dark appearance');
	if (typeof batteryLevel !== 'number' || !Number.isInteger(batteryLevel) || batteryLevel < 0 || batteryLevel > 100) throw new Error('Battery level must be a whole number from 0 to 100');
	if (charging !== 'none' && charging !== 'usb' && charging !== 'ac' && charging !== 'wireless') throw new Error('Choose a supported charging source');
	if (typeof batterySaver !== 'boolean') throw new Error('Choose whether battery saver is enabled');
	return { theme, batteryLevel, charging, batterySaver };
}

async function run(session: AndroidDeviceSession, script: string): Promise<string> {
	if (!/^[1-9][0-9]*$/.test(session.namespace)) throw new Error('Android device namespace is unavailable');
	const signal = AbortSignal.any([session.signal, AbortSignal.timeout(30000)]);
	signal.throwIfAborted();
	const result = await session.vm.exec('/bin/nsenter', ['-t', session.namespace, '-m', '-p', '/system/bin/sh', '-ec', script], { signal });
	if (result.exitCode !== 0) throw new Error((result.stderr || result.stdout).trim() || 'Android could not apply device settings');
	return result.stdout;
}

/** Android's framework updates its clock and broadcasts changes to apps. */
export function syncAndroidClock(session: AndroidDeviceSession, now = Date.now(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): Promise<string> {
	if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid browser time');
	if (!/^[A-Za-z0-9_+./-]+$/.test(timeZone)) throw new Error('Invalid browser time zone');
	// Verify the IANA identifier, rather than silently accepting a GMT fallback.
	new Intl.DateTimeFormat('en', { timeZone });
	return run(session, `settings put global auto_time 0
settings put global auto_time_zone 0
cmd alarm set-timezone '${timeZone}'
cmd alarm set-time ${now}
date '+%Y-%m-%d %H:%M:%S %Z'`);
}

export function applyAndroidDevice(session: AndroidDeviceSession, preferences: DevicePreferences, browserDark: boolean): Promise<string> {
	const settings = parseDevicePreferences(preferences);
	const dark = settings.theme === 'dark' || settings.theme === 'browser' && browserDark;
	const status = settings.charging === 'none' ? 3 : settings.batteryLevel === 100 ? 5 : 2;
	return run(session, `cmd uimode night ${dark ? 'yes' : 'no'}
cmd battery set present 1
cmd battery set ac ${settings.charging === 'ac' ? 1 : 0}
cmd battery set usb ${settings.charging === 'usb' ? 1 : 0}
cmd battery set wireless ${settings.charging === 'wireless' ? 1 : 0}
cmd battery set level ${settings.batteryLevel}
cmd battery set status ${status}
cmd power set-mode ${settings.batterySaver ? 1 : 0}
cmd uimode night
dumpsys battery`);
}
