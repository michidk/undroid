// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
type Screen = 'setup' | 'workspace';
let screen: Screen = 'setup';
const listeners = new Set<() => void>();
export const sessionScreen = () => screen;
export const subscribeSessionScreen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function showSessionScreen(next: Screen) {
	if (screen === next) return;
	screen = next;
	for (const listener of listeners) listener();
}
