// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { createDiagnostics } from '../pages/diagnostics.ts';

afterEach(() => mock.restoreAll());

test('diagnostics label sessions and keep structured error details', () => {
	const info = mock.method(console, 'info', () => {});
	const error = mock.method(console, 'error', () => {});
	const log = createDiagnostics();
	log.begin({ cpus: 2 });
	assert.ok(info.mock.calls[0]?.arguments[0].includes('[Undroid #1 +'));
	assert.deepEqual(info.mock.calls[0]?.arguments[1], { cpus: 2 });
	const cause = new Error('Home click failed');
	log.error('navigation failed', { cause });
	assert.deepEqual(error.mock.calls[0]?.arguments[1], { cause });
	log.begin({ cpus: 1 });
	assert.ok(info.mock.calls.at(-1)?.arguments[0].includes('[Undroid #2 +'));
});

test('guest output is batched, bounded and flushed before an error', () => {
	const events: string[] = [];
	const info = mock.method(console, 'info', (label: string) => { events.push(label); });
	mock.method(console, 'error', (label: string) => { events.push(label); });
	const log = createDiagnostics();
	log.output('x'.repeat(20000)); log.output('last guest message');
	assert.equal(info.mock.callCount(), 0);
	log.error('boot failed');
	assert.ok(events[0]?.includes('guest output'));
	assert.ok(events[1]?.includes('boot failed'));
	const output = info.mock.calls[0]?.arguments[1];
	assert.equal(output.length, 16000);
	assert.ok(output.endsWith('last guest message'));
	log.flush();
	assert.equal(info.mock.callCount(), 1);
});
