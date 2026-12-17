// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import type { GpuRenderer } from '../js/core/gl-gpu.ts';
import type { KernelHandle } from '../js/core/instance.ts';
import { TouchScreen } from '../guest/android/touch-input.ts';
import { domCodeToLinux, BTN_LEFT } from '../js/core/input.ts';

/** Present DRM scanout directly. A pending GPU frame never falls back to CPU readback. */
export function scanoutPresenter(context: CanvasRenderingContext2D, gpu: () => Pick<GpuRenderer, 'drawFrame'> | undefined,
	readFrame: KernelHandle['frame']) {
	let force = true;
	return () => {
		const result = gpu()?.drawFrame(context, force) ?? null;
		if (result !== null) {
			if (result) force = false;
			return result;
		}
		const frame = readFrame();
		if (!frame) return false;
		const pixels = context.createImageData(frame.width, frame.height);
		pixels.data.set(frame.data);
		context.putImageData(pixels, 0, 0);
		return true;
	};
}

/** Pointer coordinates use the actual canvas rectangle, including CSS/fullscreen scaling. */
export function normalizedPoint(rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, x: number, y: number, aspect = rect.width / rect.height): [number, number] | null {
	if (rect.width <= 0 || rect.height <= 0) return null;
	const clamp = (value: number) => Math.min(1, Math.max(0, value));
	const width = Math.min(rect.width, rect.height * aspect);
	const height = width / aspect;
	const left = rect.left + (rect.width - width) / 2;
	const top = rect.top + (rect.height - height) / 2;
	return [clamp((x - left) / width), clamp((y - top) / height)];
}

/** The VM's native evdev devices own input; no compositor or display protocol sits between them. */
export function createDirectDisplay(vm: KernelHandle, container: HTMLElement, width: number, height: number) {
	const canvas = document.createElement('canvas');
	canvas.width = width; canvas.height = height;
	canvas.tabIndex = 0;
	canvas.setAttribute('aria-label', 'Android touchscreen');
	Object.assign(canvas.style, { width: '100%', height: '100%', objectFit: 'contain', touchAction: 'none', display: 'block' });
	const context = canvas.getContext('2d', { alpha: false });
	if (!context) throw new Error('The browser could not create the Android display');
	const events = new AbortController();
	const stats = { frames: 0, pointerEvents: 0, keyEvents: 0 };
	let activePointer: number | undefined;
	let animation = 0;
	let disposed = false;
	const touch = new TouchScreen({
		tablet: (x, y) => { vm.evdev?.moveTo(x, y); },
		finger: down => { vm.evdev?.tabletButton(BTN_LEFT, down); },
		back: () => { vm.evdev?.key(158, true); vm.evdev?.key(158, false); },
	});
	const point = (event: PointerEvent, kind: 'down' | 'move') => {
		const at = normalizedPoint(canvas.getBoundingClientRect(), event.clientX, event.clientY, width / height);
		if (at) { touch.input({ kind, x: at[0], y: at[1] }); stats.pointerEvents++; }
	};
	const release = () => { touch.input({ kind: 'cancel', x: 0, y: 0 }); vm.evdev?.releaseAll(); activePointer = undefined; };
	canvas.addEventListener('pointerdown', event => {
		if (event.button !== 0 || activePointer !== undefined) return;
		event.preventDefault(); canvas.focus(); point(event, 'down');
		activePointer = event.pointerId;
		canvas.setPointerCapture(event.pointerId);
	}, { signal: events.signal });
	canvas.addEventListener('pointermove', event => {
		if (event.pointerId === activePointer) { event.preventDefault(); point(event, 'move'); }
	}, { signal: events.signal });
	canvas.addEventListener('pointerup', event => {
		if (event.pointerId !== activePointer) return;
		point(event, 'move'); release();
		if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
	}, { signal: events.signal });
	for (const name of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(name, event => {
		if (event instanceof PointerEvent && event.pointerId === activePointer) release();
	}, { signal: events.signal });
	canvas.addEventListener('blur', release, { signal: events.signal });
	window.addEventListener('blur', release, { signal: events.signal });
	document.addEventListener('visibilitychange', () => { if (document.hidden) release(); }, { signal: events.signal });
	canvas.addEventListener('contextmenu', event => {
		event.preventDefault(); vm.evdev?.key(158, true); vm.evdev?.key(158, false);
	}, { signal: events.signal });
	for (const name of ['keydown', 'keyup'] as const) canvas.addEventListener(name, event => {
		const code = domCodeToLinux(event.code);
		if (code === undefined) return;
		event.preventDefault(); vm.evdev?.key(code, name === 'keydown'); stats.keyEvents++;
	}, { signal: events.signal });
	canvas.addEventListener('wheel', event => {
		if (event.ctrlKey) return;
		event.preventDefault();
		const at = normalizedPoint(canvas.getBoundingClientRect(), event.clientX, event.clientY, width / height);
		if (at) touch.input({ kind: 'wheel', x: at[0], y: at[1], deltaY: event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1) });
	}, { signal: events.signal, passive: false });
	const paint = scanoutPresenter(context, () => vm.gl?.gpu, () => vm.frame());
	const draw = () => {
		if (disposed) return;
		if (paint()) stats.frames++;
		animation = requestAnimationFrame(draw);
	};
	container.append(canvas);
	animation = requestAnimationFrame(draw);
	return { canvas, stats, dispose() {
		if (disposed) return;
		disposed = true; cancelAnimationFrame(animation); events.abort(); release(); canvas.remove();
	} };
}
