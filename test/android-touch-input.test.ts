// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Aditya Salunkhe
// Unit tests for the android page's touch input (src/android-input.ts) without a DOM or a kernel: what a press, a
// drag, a release, a cancel, a right click and the wheel on the screen become for Android's one-finger touchscreen
// (kwinput.touch=1), the wheel's step as a short swipe (wheelSwipe), and the finger that follows them (TouchScreen).
//
//   bun test test/android-touch-input.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import {
	SWIPE_HOLD_MS, SWIPE_MARGIN, SWIPE_MAX_STEPS, SWIPE_MIN_STEPS, TouchScreen, WHEEL_PIXELS, WHEEL_SWIPE, touchActions, wheelSwipe, type SwipeTimers, type TouchAction,
} from "../guest/android/touch-input.ts";

/** The finger after the actions, as the page keeps it. */
function after(fingerDown: boolean, actions: TouchAction[]): boolean {
	for (const a of actions) if ("finger" in a) fingerDown = a.finger;
	return fingerDown;
}

test("a press, a move and a release are finger down, a position and finger up", () => {
	const down = touchActions({ kind: "down", x: 0.25, y: 0.5 }, { fingerDown: false });
	assert.deepEqual(down, [{ tablet: [0.25, 0.5] }, { finger: true }], "the position before the finger");
	assert.equal(after(false, down), true);
	assert.deepEqual(touchActions({ kind: "move", x: 0.3, y: 0.75 }, { fingerDown: true }), [{ tablet: [0.3, 0.75] }]);
	const up = touchActions({ kind: "up", x: 0.3, y: 0.75 }, { fingerDown: true });
	assert.deepEqual(up, [{ finger: false }]);
	assert.equal(after(true, up), false);
	// No finger, no hover: a touchscreen has no position without a finger, and a release then is nothing.
	assert.deepEqual(touchActions({ kind: "move", x: 0.4, y: 0.4 }, { fingerDown: false }), []);
	assert.deepEqual(touchActions({ kind: "up", x: 0.4, y: 0.4 }, { fingerDown: false }), []);
});

test("a cancel or a release outside the screen ends a held finger", () => {
	assert.deepEqual(touchActions({ kind: "cancel", x: 0.5, y: 0.5 }, { fingerDown: true }), [{ finger: false }]);
	assert.deepEqual(touchActions({ kind: "cancel", x: 0.5, y: 0.5 }, { fingerDown: false }), [], "nothing held, nothing to end");
	// Captured, a drag goes on past the edge: the finger stays on the edge, and the release out there lifts it.
	assert.deepEqual(touchActions({ kind: "move", x: 1.4, y: -0.2 }, { fingerDown: true }), [{ tablet: [1, 0] }]);
	assert.deepEqual(touchActions({ kind: "up", x: 1.4, y: -0.2 }, { fingerDown: true }), [{ finger: false }]);
	assert.deepEqual(touchActions({ kind: "up", x: -3, y: 2 }, { fingerDown: true }), [{ finger: false }]);
});

test("right-click is BACK, never a finger", () => {
	for (const fingerDown of [false, true]) {
		const a = touchActions({ kind: "context", x: 0.5, y: 0.5 }, { fingerDown });
		assert.deepEqual(a, [{ key: "BACK" }]);
		assert.equal(after(fingerDown, a), fingerDown, "the finger is as it was");
	}
});

test("the wheel is a wheel step, not a finger", () => {
	assert.deepEqual(touchActions({ kind: "wheel", x: 0.5, y: 0.5, deltaY: -WHEEL_PIXELS }, { fingerDown: false }), [{ wheel: 1 }], "one notch towards the top: a step up");
	assert.deepEqual(touchActions({ kind: "wheel", x: 0.5, y: 0.5, deltaY: 4 }, { fingerDown: false }), [{ wheel: -4 / WHEEL_PIXELS }], "a trackpad's few pixels: that share of a step");
	assert.deepEqual(touchActions({ kind: "wheel", x: 0.5, y: 0.5, deltaY: 0 }, { fingerDown: false }), [], "sideways only: nothing");
	assert.deepEqual(touchActions({ kind: "wheel", x: 0.5, y: 0.5 }, { fingerDown: false }), []);
	const held = touchActions({ kind: "wheel", x: 0.5, y: 0.5, deltaY: 2 * WHEEL_PIXELS }, { fingerDown: true });
	assert.deepEqual(held, [{ wheel: -2 }]);
	assert.equal(after(true, held), true, "a held finger stays down");
});

test("a second down while a finger is down moves it, no second finger", () => {
	assert.deepEqual(touchActions({ kind: "down", x: 0.75, y: 0.125 }, { fingerDown: true }), [{ tablet: [0.75, 0.125] }]);
	assert.deepEqual(touchActions({ kind: "down", x: 2, y: -1 }, { fingerDown: false }), [{ tablet: [1, 0] }, { finger: true }], "clamped to the screen");
});

/** The finger's path in a swipe plan: [x, y] of each position, and whether the finger goes down first and up last. */
function path(plan: Array<{ ms: number; action: TouchAction }>) {
	const at = plan.filter((p) => "tablet" in p.action).map((p) => (p.action as { tablet: [number, number] }).tablet);
	const fingers = plan.filter((p) => "finger" in p.action).map((p) => (p.action as { finger: boolean }).finger);
	return { at, fingers, dy: at.at(-1)![1] - at[0]![1], dx: at.at(-1)![0] - at[0]![0] };
}

test("wheelSwipe: a wheel step is a short swipe the wheel's way, held still before the lift (no fling, no tap)", () => {
	const up = wheelSwipe(0.4, 0.5, 1);
	const p = path(up);
	assert.deepEqual(up.slice(0, 2), [{ ms: 0, action: { tablet: [0.4, 0.5] } }, { ms: 0, action: { finger: true } }], "down where the pointer is");
	assert.deepEqual(p.fingers, [true, false], "one finger, down then up");
	assert.ok(Math.abs(p.dy - WHEEL_SWIPE) < 1e-9 && p.dx === 0, `wheel up drags the content down: dy ${p.dy}`);
	assert.ok(Math.abs(path(wheelSwipe(0.4, 0.5, -1)).dy + WHEEL_SWIPE) < 1e-9, "wheel down drags it up");
	const times = up.map((x) => x.ms);
	assert.deepEqual(times, [...times].sort((a, b) => a - b), "in time order");
	const lastMove = up.filter((x) => "tablet" in x.action).at(-1)!.ms;
	assert.ok(up.at(-1)!.ms - lastMove >= SWIPE_HOLD_MS && SWIPE_HOLD_MS > 40, "held still past Android's 40 ms before the lift");
});

test("wheelSwipe: near an edge the swipe starts inside the margins and keeps its length; at most SWIPE_MAX_STEPS steps", () => {
	for (const [x, y, steps] of [[0.5, 0.97, 3], [0.01, 0.02, -2], [1, 0.5, 1], [0.5, 0.1, 2], [0.5, 0.9, -3]] as const) {
		const p = path(wheelSwipe(x, y, steps));
		for (const [px, py] of p.at) assert.ok(px >= SWIPE_MARGIN && px <= 1 - SWIPE_MARGIN && py >= SWIPE_MARGIN - 1e-9 && py <= 1 - SWIPE_MARGIN + 1e-9, `(${x}, ${y}, ${steps}): ${px}, ${py}`);
		assert.ok(Math.abs(p.dy - steps * WHEEL_SWIPE) < 1e-9, `(${x}, ${y}, ${steps}): length ${p.dy}`);
	}
	assert.ok(Math.abs(path(wheelSwipe(0.5, 0.5, 10)).dy - SWIPE_MAX_STEPS * WHEEL_SWIPE) < 1e-9);
	assert.ok(Math.abs(path(wheelSwipe(0.5, 0.5, -10)).dy + SWIPE_MAX_STEPS * WHEEL_SWIPE) < 1e-9);
	assert.ok(Math.abs(path(wheelSwipe(0.5, 0.5, 0.4)).dy - 0.4 * WHEEL_SWIPE) < 1e-9, "a share of a step: that share of the drag");
});

test("wheelSwipe: less than SWIPE_MIN_STEPS is no swipe at all, as a shorter one would be a tap", () => {
	assert.deepEqual(wheelSwipe(0.5, 0.5, SWIPE_MIN_STEPS / 2), []);
	assert.deepEqual(wheelSwipe(0.5, 0.5, -SWIPE_MIN_STEPS / 2), []);
	assert.ok(SWIPE_MIN_STEPS * WHEEL_SWIPE * 1280 > 16, "the shortest swipe is longer than Android's touch slop (16 px at 320 dpi)");
	assert.equal(path(wheelSwipe(0.5, 0.5, SWIPE_MIN_STEPS)).fingers.length, 2);
});


/** Timers on a clock of their own: run(ms) fires what is due within the next `ms`, in time order. */
function clock() {
	let now = 0, n = 0;
	const due: Array<{ at: number; id: number; f: () => void }> = [];
	const timers: SwipeTimers = {
		set: (f, ms) => {
			due.push({ at: now + ms, id: ++n, f });
			return n;
		},
		clear: (id) => {
			const i = due.findIndex((t) => t.id === id);
			if (i >= 0) due.splice(i, 1);
		},
	};
	const run = (ms: number) => {
		const end = now + ms;
		for (;;) {
			due.sort((a, b) => a.at - b.at || a.id - b.id);
			if (!due.length || due[0]!.at > end) break;
			const t = due.shift()!;
			now = t.at;
			t.f();
		}
		now = end;
	};
	return { timers, run };
}

/** A TouchScreen whose device writes what it gets into `sent`: "at X Y" (two decimals), "down", "up", "BACK". */
function screen() {
	const sent: string[] = [];
	const { timers, run } = clock();
	const s = new TouchScreen({ tablet: (x, y) => sent.push(`at ${x.toFixed(2)} ${y.toFixed(2)}`), finger: (d) => sent.push(d ? "down" : "up"), back: () => sent.push("BACK") }, timers);
	const take = () => sent.splice(0);
	return { s, run, take };
}

test("TouchScreen: a press during a wheel step's swipe lifts the swipe's finger, then puts its own down", () => {
	const { s, run, take } = screen();
	s.input({ kind: "wheel", x: 0.5, y: 0.6, deltaY: WHEEL_PIXELS });
	run(40);
	assert.deepEqual(take(), ["at 0.50 0.60", "down", "at 0.50 0.57", "at 0.50 0.55"], "the swipe's finger is down and moving");
	s.input({ kind: "move", x: 0.9, y: 0.9 });
	assert.deepEqual(take(), [], "a move without a press does not drag the swipe's finger");
	s.input({ kind: "down", x: 0.3, y: 0.45 });
	assert.deepEqual(take(), ["up", "at 0.30 0.45", "down"], "the press is a finger of its own, not a drag of the swipe's");
	run(500);
	assert.deepEqual(take(), [], "the rest of the swipe is gone");
	s.input({ kind: "up", x: 0.3, y: 0.45 });
	assert.deepEqual(take(), ["up"]);
	assert.equal(s.fingerDown, false);
});

test("TouchScreen: wheel steps during a held press wait for no swipe, and its release drops them", () => {
	const { s, run, take } = screen();
	s.input({ kind: "down", x: 0.5, y: 0.5 });
	s.input({ kind: "wheel", x: 0.5, y: 0.5, deltaY: WHEEL_PIXELS });
	s.input({ kind: "wheel", x: 0.5, y: 0.5, deltaY: WHEEL_PIXELS });
	run(500);
	assert.deepEqual(take(), ["at 0.50 0.50", "down"], "no swipe while the finger is down");
	s.input({ kind: "up", x: 0.5, y: 0.5 });
	s.input({ kind: "wheel", x: 0.5, y: 0.5, deltaY: WHEEL_PIXELS / 10 });
	run(500);
	assert.deepEqual(take(), ["up"], "a tenth of a step after the release is no swipe: the two held steps are gone");
	s.input({ kind: "wheel", x: 0.5, y: 0.5, deltaY: WHEEL_PIXELS / 5 });
	run(500);
	assert.equal(take().filter((x) => x === "down").length, 1, "a quarter of a step in all is a swipe again");
});

test("TouchScreen: a Save ends a running swipe, and while it runs no press, right click or wheel step reaches Android", () => {
	const { s, run, take } = screen();
	s.input({ kind: "wheel", x: 0.5, y: 0.5, deltaY: WHEEL_PIXELS });
	s.saving = true;
	s.end();
	run(500);
	assert.deepEqual(take(), [], "a swipe still scheduled at the click never starts");
	s.saving = false;
	s.input({ kind: "wheel", x: 0.5, y: 0.5, deltaY: WHEEL_PIXELS });
	run(20);
	assert.equal(take().includes("down"), true);
	s.saving = true;
	s.end();
	assert.deepEqual(take(), ["up"], "a swipe running at the click is lifted at once");
	for (const kind of ["down", "move", "context", "wheel"] as const) s.input({ kind, x: 0.4, y: 0.4, deltaY: WHEEL_PIXELS });
	run(500);
	assert.deepEqual(take(), [], "nothing new while the Save runs");
	assert.equal(s.fingerDown, false);
	s.saving = false;
	s.input({ kind: "context", x: 0.4, y: 0.4 });
	assert.deepEqual(take(), ["BACK"], "after a refused save the screen works again");
});
