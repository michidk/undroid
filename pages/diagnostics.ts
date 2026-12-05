// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
/** Local console diagnostics. Batch guest output to keep DevTools off the frame path. */
export function createDiagnostics() {
	let session = 0;
	let started = performance.now();
	let pending = '';
	let timer: ReturnType<typeof setTimeout> | undefined;
	const write = (level: 'info' | 'warn' | 'error', event: string, detail?: unknown) => {
		const label = `[Undroid #${session} +${((performance.now() - started) / 1000).toFixed(2)}s] ${event}`;
		if (detail === undefined) console[level](label);
		else console[level](label, detail);
	};
	const flush = () => {
		clearTimeout(timer); timer = undefined;
		if (pending) { write('info', 'guest output', pending); pending = ''; }
	};
	return {
		info: (event: string, detail?: unknown) => write('info', event, detail),
		warn: (event: string, detail?: unknown) => write('warn', event, detail),
		error: (event: string, detail?: unknown) => { flush(); write('error', event, detail); },
		begin(detail: unknown) { flush(); session++; started = performance.now(); write('info', 'session starting', detail); },
		output(text: string) {
			// Retain the newest output if the guest floods the console between flushes.
			pending = (pending + text).slice(-16000);
			if (timer === undefined) timer = setTimeout(flush, 1000);
		},
		flush,
	};
}
