// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { androidCpuCounts, androidDisplayOptions } from '../guest/android/performance.ts';

export const performancePresets = [
	{ id: 'low', name: 'Low', cpus: '1', display: 'small', graphics: 'webgl', detail: '1 core · 240 × 426', description: 'Less load on your computer.' },
	{ id: 'medium', name: 'Medium', cpus: '2', display: 'standard', graphics: 'webgl', detail: '2 cores · 360 × 640', description: 'A balanced place to start.' },
	{ id: 'high', name: 'High', cpus: '4', display: 'standard', graphics: 'webgl', detail: '4 cores · 360 × 640', description: 'More CPU capacity for Android.' },
] as const;
export function selectedPreset(cpus: string, display: string, graphics: string) {
	return performancePresets.find(preset => preset.cpus === cpus && preset.display === display && preset.graphics === graphics)?.id ?? 'custom';
}
export const localRelay = 'ws://127.0.0.1:8080/';
export const localWispCommand = `python3 -m venv undroid-wisp
undroid-wisp/bin/python -m pip install "wisp-python==0.11.0"
undroid-wisp/bin/python -m wisp.server --host 127.0.0.1 --port 8080 --threads 1`;
export const windowsWispCommand = String.raw`py -3 -m venv undroid-wisp
.\undroid-wisp\Scripts\python.exe -m pip install "wisp-python==0.11.0"
.\undroid-wisp\Scripts\python.exe -m wisp.server --host 127.0.0.1 --port 8080`;

export const launchSettingsKey = 'undroid-launch-settings-v1';
export const launchDefaults = { cpus: '2', display: 'standard', graphics: 'webgl', compile: 'off' };
export function parseLaunchSettings(value: unknown) {
	if (!value || typeof value !== 'object' ||
		!('cpus' in value) || !androidCpuCounts.some(cpu => String(cpu) === value.cpus) ||
		!('display' in value) ||
		!('graphics' in value) || value.graphics !== 'webgl' ||
		!('compile' in value) || (value.compile !== 'off' && value.compile !== 'speed')) throw new Error('Invalid saved launch settings');
	// The CPU check above validates values; construct the string choice explicitly.
	const cpus = value.cpus === '8' ? '8' : value.cpus === '4' ? '4' : value.cpus === '2' ? '2' : '1';
	const display = androidDisplayOptions.find(option => option.id === value.display);
	if (!display) throw new Error('Invalid saved display setting');
	if ('memory' in value && value.memory !== 'normal' && value.memory !== 'low') throw new Error('Invalid memory mode');
	return { cpus, display: display.id, graphics: value.graphics, compile: value.compile, ...('memory' in value && value.memory === 'low' ? { memory: 'low' as const } : {}) };
}

export function hasLaunchConfiguration(search: URLSearchParams): boolean {
	return ['cpus', 'display', 'graphics', 'compile', 'net', 'wisp', 'apk', 'config', 'memory'].some(key => search.has(key));
}

/** Shared configurations use product defaults for omitted fields. Bare visits
 * restore saved preferences. Explicit invalid values still reach validation. */
export function readLaunchSettings(search: URLSearchParams, saved: string | null) {
	let settings: typeof launchDefaults & { memory?: string } = launchDefaults;
	try { if (saved && !hasLaunchConfiguration(search)) settings = parseLaunchSettings(JSON.parse(saved)); } catch { /* Corrupt preferences cannot prevent setup. */ }
	return { cpus: search.get('cpus') ?? settings.cpus, display: search.get('display') ?? settings.display,
		graphics: search.get('graphics') ?? settings.graphics, compile: search.get('compile') ?? settings.compile, ...(search.has('memory') ? { memory: search.get('memory')! } : settings.memory ? { memory: settings.memory } : {}) };
}
export function browserLaunchSettings() {
	let saved: string | null = null;
	try { saved = localStorage.getItem(launchSettingsKey); } catch { /* Storage is optional. */ }
	return readLaunchSettings(new URLSearchParams(location.search), saved);
}
