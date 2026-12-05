// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
export let bootProgress: { visible: boolean; value: number | null; max: number; label: string | undefined } = { visible: false, value: null, max: 1, label: undefined };
const listeners = new Set<() => void>();
export function subscribeBootProgress(listener: () => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}
export function setBootProgress(update: Partial<typeof bootProgress>): void {
	bootProgress = { ...bootProgress, ...update };
	for (const listener of listeners) listener();
}
