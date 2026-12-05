// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { applyAndroidDevice, defaultDevicePreferences, parseDevicePreferences, syncAndroidClock } from '../guest/android/environment';
import type { AndroidDeviceSession } from '../guest/android/environment';
import type { createDiagnostics } from './diagnostics';

/** Own live device changes independently of boot and checkpoint configuration. */
export function bindDeviceSettings(log: ReturnType<typeof createDiagnostics>) {
	function control(id: string): HTMLInputElement | HTMLSelectElement {
		const node = document.getElementById(id);
		if (!(node instanceof HTMLInputElement || node instanceof HTMLSelectElement)) throw new Error(`Missing device control ${id}`);
		return node;
	}
	const theme = control('device-theme');
	const level = control('battery-level');
	const charging = control('battery-charging');
	const saver = control('battery-saver');
	function node(id: string): HTMLElement {
		const result = document.getElementById(id);
		if (!result) throw new Error(`Missing device status ${id}`);
		return result;
	}
	const message = node('device-message');
	const clock = node('browser-clock');
	const syncNode = node('sync-clock');
	if (!(syncNode instanceof HTMLButtonElement)) throw new Error('Missing clock sync button');
	const sync = syncNode;
	const media = matchMedia('(prefers-color-scheme: dark)');
	const storageKey = 'undroid-device-settings-v1';
	let preferences = { ...defaultDevicePreferences };
	try {
		const saved = localStorage.getItem(storageKey);
		if (saved) preferences = parseDevicePreferences(JSON.parse(saved));
	} catch (cause) { log.warn('saved device settings unavailable', cause); }
	theme.value = preferences.theme; level.value = String(preferences.batteryLevel);
	charging.value = preferences.charging; saver.value = preferences.batterySaver ? 'on' : 'off';
	let session: AndroidDeviceSession | undefined;
	let queue = Promise.resolve();
	let timer: ReturnType<typeof setInterval> | undefined;
	function showClock() {
		clock.textContent = `${new Date().toLocaleString()} · ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
	}
	function enqueue(clockOnly: boolean): Promise<void> {
		const target = session;
		if (!target) return Promise.resolve();
		const work = queue.then(async () => {
			if (target !== session || target.signal.aborted) return;
			message.textContent = clockOnly ? 'Synchronizing browser time…' : 'Applying device settings…';
			if (!clockOnly) {
				const applied = { ...preferences };
				const browserDark = media.matches;
				const output = await applyAndroidDevice(target, applied, browserDark);
				log.info('Android device settings applied', { preferences: applied, browserDark, output });
			}
			if (target !== session || target.signal.aborted) return;
			const output = await syncAndroidClock(target);
			log.info('Android clock synchronized', { output });
			if (target === session) message.textContent = 'Applied to Android. Time follows this browser; battery values are simulated.';
		});
		queue = work.catch(cause => {
			if (target !== session || target.signal.aborted) return;
			message.textContent = `Could not apply device settings: ${cause instanceof Error ? cause.message : String(cause)}`;
			log.error('device settings failed', cause);
		});
		return queue;
	}
	for (const input of [theme, level, charging, saver]) input.addEventListener('change', () => {
		try {
			if (level.value.trim() === '') throw new Error('Enter a battery level from 0 to 100');
			preferences = parseDevicePreferences({ theme: theme.value, batteryLevel: Number(level.value), charging: charging.value, batterySaver: saver.value === 'on' });
			try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch (cause) { log.warn('device settings could not be saved', cause); }
			if (session) void enqueue(false);
			else message.textContent = 'These settings will apply when Android starts.';
		} catch (cause) { message.textContent = String(cause); }
	});
	media.addEventListener('change', () => { if (preferences.theme === 'browser') void enqueue(false); });
	sync.addEventListener('click', () => { showClock(); void enqueue(true); });
	document.addEventListener('visibilitychange', () => { if (!document.hidden) { showClock(); void enqueue(true); } });
	showClock();
	sync.disabled = true;
	return {
		async connect(next: AndroidDeviceSession) {
			session = next;
			clearInterval(timer);
			sync.disabled = false;
			await enqueue(false);
			if (session !== next || next.signal.aborted) return;
			timer = setInterval(() => { showClock(); if (!document.hidden) void enqueue(true); }, 60000);
		},
		disconnect() {
			session = undefined; clearInterval(timer); timer = undefined;
			sync.disabled = true;
			message.textContent = 'Device settings apply when Android starts.';
		},
	};
}
