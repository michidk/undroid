// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { test, expect } from 'bun:test';
import { normalizedPoint, scanoutPresenter } from '../pages/direct-display.ts';

test('direct scanout keeps GPU frames on the GPU and waits for pending presents', () => {
	const forces = [];
	let readbacks = 0;
	let next = false;
	const paint = scanoutPresenter({}, () => ({ drawFrame(_context, force) { forces.push(force); return next; } }), () => { readbacks++; return null; });
	expect(paint()).toBe(false);
	next = true;
	expect(paint()).toBe(true);
	next = false;
	expect(paint()).toBe(false);
	expect(forces).toEqual([true, true, false]);
	expect(readbacks).toBe(0);
});

test('without a GPU scanout the presenter draws the native framebuffer', () => {
	const data = new Uint8ClampedArray([10, 20, 30, 255]);
	const draws = [];
	const context = {
		createImageData(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
		putImageData(image, x, y) { draws.push({ ...image, x, y }); },
	};
	const paint = scanoutPresenter(context, () => undefined, () => ({ width: 1, height: 1, data }));
	expect(paint()).toBe(true);
	expect(draws).toEqual([{ width: 1, height: 1, data, x: 0, y: 0 }]);
});

test('native evdev coordinates match CSS scaling at mobile, desktop and fullscreen sizes', () => {
	for (const scale of [0.75, 0.85, 1, 1.5, 2]) {
		expect(normalizedPoint({ left: 20, top: 30, width: 360 * scale, height: 640 * scale }, 20 + 300 * scale, 30 + 430 * scale)).toEqual([300 / 360, 430 / 640]);
	}
	expect(normalizedPoint({ left: 20, top: 30, width: 360, height: 640 }, -10, 900)).toEqual([0, 1]);
	expect(normalizedPoint({ left: 0, top: 0, width: 0, height: 0 }, 1, 1)).toBeNull();
});


test('native evdev ignores letterboxing around a contained phone display', () => {
	const rect = { left: 20, top: 30, width: 720, height: 640 };
	expect(normalizedPoint(rect, 20 + 180 + 300, 30 + 430, 360 / 640)).toEqual([300 / 360, 430 / 640]);
	expect(normalizedPoint(rect, 20, 30, 360 / 640)).toEqual([0, 0]);
});

test('direct display injects evdev input in order and releases it on cancellation and disposal', async () => {
	const { GlobalRegistrator } = await import('@happy-dom/global-registrator');
	const { createDirectDisplay } = await import('../pages/direct-display.ts');
	GlobalRegistrator.register();
	const originalContext = HTMLCanvasElement.prototype.getContext;
	const originalRequest = globalThis.requestAnimationFrame;
	const originalCancel = globalThis.cancelAnimationFrame;
	HTMLCanvasElement.prototype.getContext = () => ({});
	globalThis.requestAnimationFrame = () => 1;
	globalThis.cancelAnimationFrame = () => {};
	try {
		const calls = [];
		const container = document.createElement('div');
		document.body.append(container);
		const display = createDirectDisplay({ evdev: {
			moveTo: (...xy) => calls.push(['move', ...xy]),
			tabletButton: (...button) => calls.push(['button', ...button]),
			releaseAll: () => calls.push(['release']),
		}, frame: () => null }, container, 360, 640);
		const canvas = display.canvas;
		canvas.getBoundingClientRect = () => ({ left: 20, top: 30, width: 360, height: 640 });
		canvas.setPointerCapture = () => {};
		canvas.hasPointerCapture = () => false;
		const event = (kind, pointerId, x = 200, y = 350) => new PointerEvent(kind, { pointerId, clientX: x, clientY: y, button: 0 });
		canvas.dispatchEvent(event('pointerdown', 1));
		canvas.dispatchEvent(event('pointerdown', 2, 20, 30));
		canvas.dispatchEvent(event('pointercancel', 2));
		canvas.dispatchEvent(event('pointermove', 1, 290, 510));
		canvas.dispatchEvent(event('pointercancel', 1));
		expect(calls).toEqual([
			['move', 0.5, 0.5], ['button', 0x110, true],
			['move', 0.75, 0.75], ['button', 0x110, false], ['release'],
		]);
		canvas.dispatchEvent(event('pointerdown', 1));
		window.dispatchEvent(new Event('blur'));
		expect(calls.slice(-2)).toEqual([['button', 0x110, false], ['release']]);
		display.dispose();
		expect(container.children.length).toBe(0);
		const length = calls.length;
		canvas.dispatchEvent(event('pointerdown', 3));
		display.dispose();
		expect(calls.length).toBe(length);
	} finally {
		HTMLCanvasElement.prototype.getContext = originalContext;
		globalThis.requestAnimationFrame = originalRequest;
		globalThis.cancelAnimationFrame = originalCancel;
		await GlobalRegistrator.unregister();
	}
});
