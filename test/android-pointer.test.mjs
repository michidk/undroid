// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { test, expect } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { createInput } from '../node_modules/wland/dist/input.mjs';

test('Wayland pointer coordinates match Android at normal, mobile and fullscreen sizes', async () => {
	GlobalRegistrator.register();
	try {
		for (const scale of [1, 0.85, 0.75, 1.5, 2]) {
			const canvas = document.createElement('canvas');
			canvas.width = 360; canvas.height = 640;
			Object.defineProperties(canvas, { clientWidth: { value: 360 }, clientHeight: { value: 640 } });
			canvas.getBoundingClientRect = () => ({ left: 20, top: 30, width: 360 * scale, height: 640 * scale });
			document.body.append(canvas);
			const calls = [];
			const engine = new Proxy({}, { get: (_, method) => (...args) => { calls.push([method, ...args]); } });
			const surface = { conn: 1, surface: 2, root: 2, role: 1 };
			const view = { surfaceOf: target => target === canvas ? surface : null, canvas: () => canvas, windows: () => [] };
			const input = createInput({ container: canvas, view, engine, autoFocus: false });
			try {
				const point = { bubbles: true, clientX: 20 + 300 * scale, clientY: 30 + 430 * scale, pointerType: 'mouse', button: 0 };
				canvas.dispatchEvent(new PointerEvent('pointerover', point));
				canvas.dispatchEvent(new PointerEvent('pointermove', point));
				canvas.dispatchEvent(new PointerEvent('pointerdown', point));
				canvas.dispatchEvent(new PointerEvent('pointerup', point));
				const entered = calls.find(([name]) => name === 'pointerEnter');
				const moved = calls.find(([name]) => name === 'pointerMotion');
				expect(entered?.slice(3), `pointer enter at scale ${scale}`).toEqual([300, 430]);
				expect(moved?.slice(3, 5), `pointer move at scale ${scale}`).toEqual([300, 430]);
				expect(calls.filter(([name]) => name === 'pointerButton').map(call => call.at(-1))).toEqual([true, false]);
			} finally { input.dispose(); canvas.remove(); }
		}
	} finally { await GlobalRegistrator.unregister(); }
});
