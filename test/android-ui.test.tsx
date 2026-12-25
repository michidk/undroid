// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { afterAll, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { readFile } from 'node:fs/promises';
GlobalRegistrator.register();
const { act } = await import('react');
const { mountUI } = await import('../pages/ui');
const { showSessionScreen } = await import('../pages/session-screen');
const { setBootProgress } = await import('../pages/progress');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
document.body.innerHTML = '<div id="root"></div>';
let unmount: () => void;
await act(() => { unmount = mountUI(); });
afterAll(async () => { await act(() => unmount()); await GlobalRegistrator.unregister(); });

function trigger(title: string): HTMLButtonElement {
	const button = Array.from(document.querySelectorAll('button')).find(node => node.textContent?.includes(title));
	if (!button) throw new Error(`Missing ${title} button`);
	return button;
}

test('all runtime controls exist, including closed settings panels', async () => {
	const runtime = await readFile(new URL('../pages/main.ts', import.meta.url), 'utf8');
	for (const [, id, constructor] of runtime.matchAll(/element\('([^']+)', (\w+)\)/g)) {
		const node = document.getElementById(id ?? '');
		expect(node, `Missing runtime control ${id}`).not.toBeNull();
		expect(node?.constructor.name).toBe(constructor);
	}
	expect(document.querySelectorAll('[data-slot="button"]').length).toBeGreaterThan(10);
	expect(document.getElementById('startup-eta')).toBeNull();
});

test('APK file picker filters by the APK extension', () => {
	const input = document.getElementById('apk-file');
	if (!(input instanceof HTMLInputElement)) throw new Error('Missing APK file picker');
	expect(input.type).toBe('file');
	expect(input.accept).toBe('.apk');
});

test('opening and closing settings retains native controls, values and runtime listeners', async () => {
	const url = document.getElementById('apk-url');
	const install = document.getElementById('install-url');
	if (!(url instanceof HTMLInputElement) || !(install instanceof HTMLButtonElement)) throw new Error('Missing APK controls');
	url.value = 'https://example.com/demo.apk';
	install.disabled = true;
	const apps = trigger('Install an app');
	expect(apps.getAttribute('aria-expanded')).toBe('true');
	await act(() => apps.click());
	expect(apps.getAttribute('aria-expanded')).toBe('false');
	await act(() => trigger('Internet connection').click());
	expect(document.getElementById('network-mode')).not.toBeNull();
	await act(() => apps.click());
	expect(document.getElementById('apk-url')).toBe(url);
	expect(url.value).toBe('https://example.com/demo.apk');
	expect(install.disabled).toBe(true);
	const form = document.getElementById('apk-form');
	if (!(form instanceof HTMLFormElement)) throw new Error('Missing APK form');
	let submissions = 0;
	form.addEventListener('submit', event => { event.preventDefault(); submissions++; });
	form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
	expect(submissions).toBe(1);
	const cpu = document.getElementById('cpu-mode');
	if (!(cpu instanceof HTMLSelectElement)) throw new Error('Missing CPU selector');
	let changed = '';
	cpu.addEventListener('change', () => { changed = cpu.value; });
	cpu.value = '2';
	cpu.dispatchEvent(new Event('change', { bubbles: true }));
	expect(changed).toBe('2');
});

test('shadcn progress reflects download, indeterminate startup, completion and stop', async () => {
	const progress = document.getElementById('boot-progress');
	expect(progress?.hidden).toBe(true);
	await act(() => setBootProgress({ visible: true, value: null }));
	expect(progress?.hidden).toBe(false);
	expect(progress?.getAttribute('data-state')).toBe('indeterminate');
	expect(progress?.hasAttribute('aria-valuenow')).toBe(false);
	await act(() => setBootProgress({ max: 1000, value: 500, label: '500 bytes downloaded' }));
	expect(progress?.getAttribute('aria-valuenow')).toBe('50');
	expect(progress?.getAttribute('aria-valuetext')).toBe('500 bytes downloaded');
	await act(() => setBootProgress({ max: 1, value: 1, label: 'Android interface ready' }));
	expect(progress?.getAttribute('data-state')).toBe('complete');
	expect(progress?.getAttribute('aria-valuenow')).toBe('100');
	await act(() => setBootProgress({ visible: false }));
	expect(progress?.hidden).toBe(true);
});

test('device conditions are separate from session controls and preserve browser defaults', () => {
	const panel = document.querySelector('[aria-label="Emulated device settings"]');
	expect(panel?.classList.contains('device-settings-panel')).toBe(true);
	expect(panel?.querySelector('#device-theme')?.getAttribute('id')).toBe('device-theme');
	const theme = document.getElementById('device-theme');
	const level = document.getElementById('battery-level');
	if (!(theme instanceof HTMLSelectElement) || !(level instanceof HTMLInputElement)) throw new Error('Missing device controls');
	expect(theme.value).toBe('browser');
	expect(level.value).toBe('100');
	expect(level.min).toBe('0');
	expect(level.max).toBe('100');
	expect(document.getElementById('sync-clock')).not.toBeNull();
});

test('device settings apply on connection, serialize edits, and stop sending after disconnect', async () => {
	const { bindDeviceSettings } = await import('../pages/device-settings');
	const { createDiagnostics } = await import('../pages/diagnostics');
	const scripts: string[] = [];
	let active = 0, maximum = 0;
	async function exec(_file: string, args: readonly string[]) {
		scripts.push(args[6] ?? '');
		maximum = Math.max(maximum, ++active);
		await Promise.resolve();
		active--;
		return { stdout: '', stderr: '', exitCode: 0 };
	}
	const settings = bindDeviceSettings(createDiagnostics());
	const level = document.getElementById('battery-level');
	const theme = document.getElementById('device-theme');
	if (!(level instanceof HTMLInputElement) || !(theme instanceof HTMLSelectElement)) throw new Error('Missing device controls');
	try {
		level.value = '64'; level.dispatchEvent(new Event('change', { bubbles: true }));
		expect(scripts).toHaveLength(0);
		await settings.connect({ vm: { exec }, namespace: '123', signal: new AbortController().signal });
		expect(scripts[0]).toContain('cmd battery set level 64');
		expect(scripts[1]).toContain('cmd alarm set-time ');
		theme.value = 'dark'; theme.dispatchEvent(new Event('change', { bubbles: true }));
		level.value = '37'; level.dispatchEvent(new Event('change', { bubbles: true }));
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(scripts.some(script => script.includes('cmd uimode night yes') && script.includes('cmd battery set level 37'))).toBe(true);
		expect(maximum).toBe(1);
		expect(JSON.parse(localStorage.getItem('undroid-device-settings-v1') ?? '{}').batteryLevel).toBe(37);
		settings.disconnect();
		const before = scripts.length;
		level.value = '55'; level.dispatchEvent(new Event('change', { bubbles: true }));
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(scripts).toHaveLength(before);
	} finally { settings.disconnect(); localStorage.removeItem('undroid-device-settings-v1'); }
});

test('direct Android requires WebGL and does not offer a Wayland software fallback', () => {
	const graphics = document.getElementById('graphics-mode');
	if (!(graphics instanceof HTMLSelectElement)) throw new Error('Missing graphics settings');
	expect([...graphics.options].map(option => option.value)).toEqual(['webgl']);
	expect(document.getElementById('graphics-fallback')).toBeNull();
});

test('setup starts with a labeled mock preview and leaves the Android workspace hidden', () => {
	expect(document.querySelector('main')?.getAttribute('aria-label')).toBe('Set up Android');
	expect(document.querySelector<HTMLElement>('.welcome')?.hidden).toBe(false);
	expect(document.querySelector('.phone-preview')?.textContent).toContain('Illustrative preview');
	expect(document.querySelector<HTMLElement>('.device-area')?.hidden).toBe(true);
	expect(document.querySelector<HTMLInputElement>('input[value="medium"]')?.checked).toBe(true);
});

test('setup offers Home or an app and places configuration sharing below Launch', async () => {
	const target = document.getElementById('launch-target');
	const url = document.getElementById('launch-apk-url');
	if (!(target instanceof HTMLSelectElement) || !(url instanceof HTMLInputElement)) throw new Error('Missing startup controls');
	expect(target.value).toBe('desktop');
	expect(url.parentElement?.hidden).toBe(true);
	await act(() => { target.value = 'app'; target.dispatchEvent(new Event('change', { bubbles: true })); });
	expect(url.parentElement?.hidden).toBe(false);
	url.value = 'https://example.com/demo.apk';
	await act(() => { target.value = 'desktop'; target.dispatchEvent(new Event('change', { bubbles: true })); });
	expect(url.parentElement?.hidden).toBe(true);
	expect(url.value).toBe('https://example.com/demo.apk');
	expect(document.getElementById('launch')?.nextElementSibling?.id).toBe('copy-config');
});

test('performance presets change actual controls, and advanced changes become custom', async () => {
	const cpu = document.getElementById('cpu-mode'), display = document.getElementById('display-mode'), graphics = document.getElementById('graphics-mode');
	if (!(cpu instanceof HTMLSelectElement) || !(display instanceof HTMLSelectElement) || !(graphics instanceof HTMLSelectElement)) throw new Error('Missing configuration');
	for (const [preset, cores, size] of [['low', '1', 'small'], ['medium', '2', 'standard'], ['high', '4', 'standard']] as const) {
		const radio = document.querySelector(`input[name="performance-preset"][value="${preset}"]`);
		if (!(radio instanceof HTMLInputElement)) throw new Error('Missing preset');
		await act(() => radio.click());
		expect([cpu.value, display.value, graphics.value]).toEqual([cores, size, 'webgl']);
		expect(radio.checked).toBe(true);
	}
	await act(() => { cpu.value = '8'; cpu.dispatchEvent(new Event('change', { bubbles: true })); });
	expect(document.querySelectorAll('input[name="performance-preset"]:checked').length).toBe(0);
	expect(document.querySelector('.preset-note')?.textContent).toContain('Custom configuration');
});

test('advanced settings offer eight cores and Full HD/QHD without changing the preset defaults', async () => {
	const cpu = document.getElementById('cpu-mode'), display = document.getElementById('display-mode');
	if (!(cpu instanceof HTMLSelectElement) || !(display instanceof HTMLSelectElement)) throw new Error('Missing configuration');
	expect([...cpu.options].map(option => option.value)).toEqual(['1', '2', '4', '8']);
	expect([...display.options].map(option => option.value)).toEqual(['small', 'standard', '1080p', '1440p']);
	for (const resolution of ['1080p', '1440p']) {
		await act(() => {
			cpu.value = '8'; cpu.dispatchEvent(new Event('change', { bubbles: true }));
			display.value = resolution; display.dispatchEvent(new Event('change', { bubbles: true }));
		});
		expect([cpu.value, display.value]).toEqual(['8', resolution]);
		expect(document.querySelectorAll('input[name="performance-preset"]:checked').length).toBe(0);
		expect(document.querySelector('.preset-note')?.textContent).toContain('Custom configuration');
	}
});

test('local relay action fills the native network controls and the guide has executable setup commands', async () => {
	const mode = document.getElementById('network-mode'), relays = document.getElementById('relays');
	if (!(mode instanceof HTMLSelectElement) || !(relays instanceof HTMLTextAreaElement)) throw new Error('Missing network settings');
	mode.value = 'offline';
	await act(() => trigger('Use local relay').click());
	expect(mode.value).toBe('wisp');
	expect(relays.value).toBe('ws://127.0.0.1:8080/');
	expect(document.querySelector('.local-wisp-help pre')?.textContent).toContain('wisp-python==0.11.0');
	expect(document.querySelector('.local-wisp-help pre')?.textContent).toContain('--host 127.0.0.1');
	const platform = document.getElementById('wisp-platform');
	if (!(platform instanceof HTMLSelectElement)) throw new Error('Missing platform control');
	await act(() => { platform.value = 'windows'; platform.dispatchEvent(new Event('change', { bubbles: true })); });
	expect(document.querySelector('.local-wisp-help pre')?.textContent).toContain('py -3 -m venv');
	expect(document.querySelector('.local-wisp-help pre')?.textContent).toContain(String.raw`.\undroid-wisp\Scripts\python.exe`);
});

test('opening the workspace and returning to setup keeps mounted controls and their listeners', async () => {
	const cpu = document.getElementById('cpu-mode');
	if (!(cpu instanceof HTMLSelectElement)) throw new Error('Missing CPU control');
	let changes = 0;
	cpu.addEventListener('change', () => { changes++; });
	const original = cpu.value;
	await act(() => showSessionScreen('workspace'));
	expect(document.querySelector<HTMLElement>('.device-area')?.hidden).toBe(false);
	expect(document.querySelector<HTMLElement>('.welcome')?.hidden).toBe(true);
	expect(document.getElementById('cpu-mode')).toBe(cpu);
	await act(() => showSessionScreen('setup'));
	cpu.dispatchEvent(new Event('change', { bubbles: true }));
	expect(cpu.value).toBe(original);
	expect(changes).toBe(1);
	expect(document.querySelector<HTMLElement>('.device-area')?.hidden).toBe(true);
});


test('Android low-memory behavior is opt-in in advanced settings', () => {
    const select = document.getElementById('memory-mode');
    if (!(select instanceof HTMLSelectElement)) throw new Error('Missing memory policy control');
    expect(select.value).toBe('normal');
    expect([...select.options].map(option => option.value)).toEqual(['normal', 'low']);
    expect(select.options[1]?.textContent).toContain('fewer background apps');
});
