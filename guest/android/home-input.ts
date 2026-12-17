// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { BTN_LEFT, type Evdev } from '../../js/core/input.ts';

/** Deliver a touchscreen Home click at the center of the three-button navigation bar. */
export async function clickAndroidHome({ evdev, height = 640, density = 160 }: {
	evdev: Pick<Evdev, 'moveTo' | 'tabletButton'>; height?: number; density?: number;
}): Promise<void> {
	evdev.moveTo(0.5, 1 - (24 * density / 160) / height);
	evdev.tabletButton(BTN_LEFT, true);
	// Separate DOWN and UP so Android receives a tap with a real duration.
	await new Promise(resolve => setTimeout(resolve, 50));
	evdev.tabletButton(BTN_LEFT, false);
}
