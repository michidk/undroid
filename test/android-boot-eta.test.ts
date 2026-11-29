// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BootEta } from '../pages/boot-eta.ts';
function fixture() {
	let time = 0;
	const data = new Map<string, string>();
	const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
	return { data, storage, now: () => time, advance: (seconds: number) => { time += seconds * 1000; }, create: () => new BootEta(storage, () => time) };
}
function finish(eta: BootEta, advance: (seconds: number) => void) {
	for (const phase of [0, 1, 2, 3, 4, 5] as const) { eta.enter(phase); advance(10); }
	eta.complete();
}
test('a real successful first run calibrates only the same build/configuration/route', () => {
	const f = fixture(); const eta = f.create();
	eta.configure('build1:2:small:off', 'cold', false, true);
	assert.equal(eta.view().measured, false);
	finish(eta, f.advance);
	const next = f.create(); next.configure('build1:2:small:off', 'cold', false, true);
	assert.equal(next.view().measured, true);
	assert.equal(next.view().remainingSeconds, 60);
	for (const key of ['build2:2:small:off', 'build1:4:small:off', 'build1:2:standard:off']) {
		const different = f.create(); different.configure(key, 'cold', false, true);
		assert.equal(different.view().measured, false);
	}
	for (const route of ['local', 'packaged', 'webgl'] as const) {
		const different = f.create(); different.configure('build1:2:small:off', route, false, true);
		assert.equal(different.view().measured, false);
	}
});
test('repeated labels in the same phase never restart its countdown', () => {
	const f = fixture(); const eta = f.create(); eta.configure('a', 'packaged', false, false);
	eta.enter(1); f.advance(12); eta.enter(1);
	assert.equal(eta.view().currentSeconds, 26);
	f.advance(100);
	assert.equal(eta.view().overrun, true);
	assert.match(eta.view().message, /taking longer/);
	assert.doesNotMatch(eta.view().message, /0 sec/);
});
test('download speed predicts transfer plus fixed work and does not contaminate later cached estimates', () => {
	const f = fixture(); const eta = f.create(); eta.configure('a', 'packaged', false, false); eta.enter(1);
	eta.transfer(0, 1000); assert.match(eta.view().message, /Measuring download/);
	f.advance(10); eta.transfer(500, 1000);
	assert.equal(eta.view().currentSeconds, 48, '10 sec transfer plus 38 sec fixed work');
	f.advance(10); eta.transfer(1000, 1000); eta.endTransfer();
	assert.equal(eta.view().currentSeconds, 38, 'finishing the download still leaves unpacking work');
	f.advance(30);
	for (const phase of [2, 3, 4, 5] as const) { eta.enter(phase); f.advance(2); }
	eta.complete();
	const next = f.create(); next.configure('a', 'packaged', false, false); next.enter(1);
	assert.equal(next.view().currentSeconds, 30, 'the old 20 sec network transfer is excluded');
	assert.equal(next.view().phases[5], 'Not needed', 'a skipped save stays skipped after calibration');
	next.transfer(100, 1000); f.advance(1); next.transfer(50, 2000);
	assert.match(next.view().message, /Measuring download/, 'a new resource resets the throughput window');
});
test('cancelled, hidden, fallback and incomplete boots never become benchmarks', () => {
	for (const reason of ['cancel', 'hidden', 'fallback', 'incomplete']) {
		const f = fixture(); const eta = f.create(); eta.configure('a', 'cold', false, true);
		if (reason === 'cancel') eta.cancel();
		if (reason === 'hidden') { eta.hidden(true); f.advance(100); assert.match(eta.view().message, /paused/); eta.hidden(false); }
		if (reason === 'fallback') { eta.enter(3); eta.enter(1); }
		if (reason === 'incomplete') { eta.enter(2); eta.complete(); } else finish(eta, f.advance);
		assert.equal(f.data.size, 0, reason);
	}
});
test('unavailable and malformed storage cannot break startup, and repeated completions are idempotent', () => {
	const broken = { getItem() { throw Error('denied'); }, setItem() { throw Error('quota'); } };
	const f = fixture(); const eta = new BootEta(broken, f.now); eta.configure('a', 'cold', false, true);
	assert.doesNotThrow(() => finish(eta, f.advance));
	for (const raw of ['bad json', JSON.stringify([{ key: JSON.stringify(['a', 'local', false, false]), durations: [null, 1, 2, 3, 4, 5] }]), JSON.stringify([{ key: JSON.stringify(['a', 'local', false, false]), durations: [1, 2, 3, 4, 5, -1] }])]) {
		const model = new BootEta({ getItem: () => raw, setItem() {} }, f.now);
		assert.doesNotThrow(() => model.configure('a', 'local', false, false));
		assert.equal(model.view().measured, false);
	}
	const valid = f.create(); valid.configure('a', 'cold', false, true); finish(valid, f.advance);
	const once = [...f.data.values()][0]; valid.complete(); assert.equal([...f.data.values()][0], once);
});
test('ready Android keeps an independent saving ETA and records a complete phased benchmark', () => {
	const f = fixture(); const eta = f.create(); eta.configure('a', 'cold', true, true);
	for (const phase of [0, 1, 2, 3, 4, 5] as const) { eta.enter(phase); f.advance(1); }
	eta.ready(); assert.match(eta.view().message, /Android ready.*Current step/);
	f.advance(10); eta.complete(); assert.equal(eta.view().message, 'Android ready.');
});


test('resuming a hidden transfer measures new visible throughput', () => {
	const f = fixture(); const eta = f.create(); eta.configure('a', 'packaged', false, false); eta.enter(1);
	eta.transfer(0, 1000); f.advance(1); eta.transfer(50, 1000);
	eta.hidden(true); f.advance(100); eta.transfer(900, 1000); eta.hidden(false);
	assert.match(eta.view().message, /Measuring download/);
	f.advance(1); eta.transfer(950, 1000);
	assert.equal(eta.view().currentSeconds, 39);
});
