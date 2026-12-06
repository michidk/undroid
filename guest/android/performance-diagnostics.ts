// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
/** Guest scheduler accounting, separate from host GPU and browser frame timings. */
export function parseThreadCounters(output: string) {
	const threads = new Map<string, { process: number; thread: number; name: string; ticks: number }>();
	for (const line of output.split('\n')) {
		const match = line.match(/^\/proc\/(\d+)\/task\/(\d+)\/stat (\d+) \((.*)\) (.*)$/);
		if (!match) continue;
		const [, process, thread, id, name, fields] = match;
		if (!process || !thread || thread !== id || !name || !fields) continue;
		const stat = fields.trim().split(/\s+/);
		const user = Number(stat[11]), system = Number(stat[12]), start = stat[19];
		if (!start || !Number.isSafeInteger(user) || !Number.isSafeInteger(system) || user < 0 || system < 0) continue;
		threads.set(`${process}:${thread}:${start}`, { process: Number(process), thread: Number(thread), name, ticks: user + system });
	}
	return threads;
}

export function threadCounterDelta(before: ReturnType<typeof parseThreadCounters>, after: ReturnType<typeof parseThreadCounters>) {
	const threads = [];
	for (const [key, current] of after) {
		const previous = before.get(key);
		// New/exited threads have no complete observation interval; don't turn
		// their lifetime counters into measured interval CPU usage.
		if (!previous || current.ticks < previous.ticks) continue;
		const ticks = current.ticks - previous.ticks;
		if (ticks > 0) threads.push({ ...current, ticks });
	}
	threads.sort((a, b) => b.ticks - a.ticks);
	return { observedTicks: threads.reduce((sum, item) => sum + item.ticks, 0), matchedThreads: threads.length, topThreads: threads.slice(0, 25),
		newThreads: [...after.keys()].filter(key => !before.has(key)).length,
		exitedThreads: [...before.keys()].filter(key => !after.has(key)).length };
}

export const threadCounterCommand = "awk '{ print FILENAME, $0 }' /proc/[0-9]*/task/[0-9]*/stat 2>/dev/null; cat /proc/loadavg /proc/pressure/cpu /proc/pressure/memory";
