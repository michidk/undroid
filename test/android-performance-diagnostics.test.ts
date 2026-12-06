// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseThreadCounters, threadCounterDelta } from '../guest/android/performance-diagnostics.ts';

function stat(process: number, thread: number, name: string, user: number, system: number, start = 10) {
	const fields = ['S', ...Array<string>(18).fill('0'), String(start)];
	fields[11] = String(user); fields[12] = String(system);
	return `/proc/${process}/task/${thread}/stat ${thread} (${name}) ${fields.join(' ')}`;
}

test('thread census handles names with parentheses and counts interval CPU instead of lifetime CPU', () => {
	const before = parseThreadCounters(stat(20, 21, 'Render (main)', 1000, 40));
	const after = parseThreadCounters(stat(20, 21, 'Render (main)', 1003, 42));
	const delta = threadCounterDelta(before, after);
	assert.equal(delta.observedTicks, 5);
	assert.deepEqual(delta.topThreads, [{ process: 20, thread: 21, name: 'Render (main)', ticks: 5 }]);
});

test('thread census excludes recycled IDs, newly created and exited threads, malformed and backwards counters', () => {
	const before = parseThreadCounters([stat(20, 21, 'old', 100, 0), stat(30, 30, 'gone', 5, 0), stat(40, 40, 'backwards', 10, 0)].join('\n'));
	const after = parseThreadCounters([stat(20, 21, 'reused', 400, 0, 11), stat(50, 50, 'new', 100, 0), stat(40, 40, 'backwards', 9, 0), 'some avg10=0.00 total=1', stat(60, 60, 'bad', NaN, 0)].join('\n'));
	assert.equal(after.size, 3);
	const delta = threadCounterDelta(before, after);
	assert.equal(delta.observedTicks, 0);
	assert.equal(delta.newThreads, 2);
	assert.equal(delta.exitedThreads, 2);
});
