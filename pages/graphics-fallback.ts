// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
export type FallbackChoice = 'software' | 'cancel' | 'disable';
let open = false;
let resolveChoice: ((choice: FallbackChoice) => void) | undefined;
const listeners = new Set<() => void>();
export const fallbackIsOpen = () => open;
export function subscribeFallback(listener: () => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}
export function chooseFallback(choice: FallbackChoice): void { resolveChoice?.(choice); }
export function requestSoftwareFallback(signal: AbortSignal): Promise<FallbackChoice> {
	if (signal.aborted) return Promise.resolve('cancel');
	if (resolveChoice) throw new Error('A graphics fallback choice is already pending');
	return new Promise(resolve => {
		const abort = () => finish('cancel');
		const finish = (choice: FallbackChoice) => {
			signal.removeEventListener('abort', abort);
			resolveChoice = undefined;
			open = false;
			for (const listener of listeners) listener();
			resolve(choice);
		};
		resolveChoice = finish;
		signal.addEventListener('abort', abort, { once: true });
		open = true;
		for (const listener of listeners) listener();
	});
}
