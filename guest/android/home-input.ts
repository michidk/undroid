// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import type { Engine } from 'wland/engine';

/** Deliver a Home click in guest surface coordinates, independently of CSS scaling. */
export function clickAndroidHome({ engine, conn, surface, width, height }: {
	engine: Pick<Engine, 'pointerEnter' | 'pointerMotion' | 'pointerButton'>;
	conn: number; surface: number; width: number; height: number;
}): void {
	const time = performance.now() >>> 0;
	const x = width / 2, y = height - 24;
	engine.pointerEnter(conn, surface, x, y);
	// Android ignores enter coordinates; motion updates its InputFlinger pointer.
	engine.pointerMotion(conn, time, x, y);
	engine.pointerButton(conn, time, 0x110, true);
	engine.pointerButton(conn, time + 1, 0x110, false);
}
