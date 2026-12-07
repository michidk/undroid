// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { BTN_LEFT, type Evdev } from '../../js/core/input.ts';

/** Deliver a touchscreen Home click at the center of the three-button navigation bar. */
export function clickAndroidHome({ evdev, height = 640, density = 160 }: {
	evdev: Pick<Evdev, 'moveTo' | 'tabletButton'>; height?: number; density?: number;
}): void {
	evdev.moveTo(0.5, 1 - (24 * density / 160) / height);
	evdev.tabletButton(BTN_LEFT, true);
	evdev.tabletButton(BTN_LEFT, false);
}
