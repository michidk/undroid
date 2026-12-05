// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { afterAll, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { readFile } from 'node:fs/promises';
GlobalRegistrator.register();
const { act } = await import('react');
const { mountUI } = await import('../pages/ui');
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
	expect(document.querySelectorAll('[data-slot="input"]').length).toBe(4);
	expect(document.querySelectorAll('[data-slot="native-select"]').length).toBe(8);
	expect(document.getElementById('startup-eta')).toBeNull();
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

test('WebGL is selected initially and software fallback can be disabled', () => {
	const graphics = document.getElementById('graphics-mode');
	const fallback = document.getElementById('graphics-fallback');
	if (!(graphics instanceof HTMLSelectElement) || !(fallback instanceof HTMLInputElement)) throw new Error('Missing graphics settings');
	expect(graphics.value).toBe('webgl');
	expect(fallback.type).toBe('checkbox');
	expect(fallback.checked).toBe(true);
});

test('missing-WebGL popup explains slowdown and returns the selected action', async () => {
	const { requestSoftwareFallback, fallbackIsOpen } = await import('../pages/graphics-fallback');
	for (const [label, expected] of [['Use software graphics', 'software'], ['Cancel', 'cancel'], ['Disable automatic fallback', 'disable']] as const) {
		let decision: Promise<string> = Promise.resolve('unset');
		await act(() => { decision = requestSoftwareFallback(new AbortController().signal); });
		expect(fallbackIsOpen()).toBe(true);
		expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('noticeably slower');
		await act(() => trigger(label).click());
		expect(await decision).toBe(expected);
		expect(fallbackIsOpen()).toBe(false);
	}
});

test('stopping a session closes a pending fallback popup', async () => {
	const { requestSoftwareFallback, fallbackIsOpen } = await import('../pages/graphics-fallback');
	const controller = new AbortController();
	let decision: Promise<string> = Promise.resolve('unset');
	await act(() => { decision = requestSoftwareFallback(controller.signal); });
	await act(() => controller.abort());
	expect(await decision).toBe('cancel');
	expect(fallbackIsOpen()).toBe(false);
	expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});
