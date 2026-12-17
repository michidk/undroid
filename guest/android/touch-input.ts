// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Aditya Salunkhe
// The android page's touch input: the page's screen is Android's touchscreen, kwinput's tablet booted with
// kwinput.touch=1 (BTN_TOUCH and INPUT_PROP_DIRECT; the host's BTN_LEFT on it is the finger). A press, a drag and a
// release of the mouse's main button, a finger or a pen are one finger down, moving and up, as on a phone; a right
// click is Back; the wheel is a wheel step, which the page sends as a short swipe at the pointer (wheelSwipe): a step
// of the relative mouse's wheel (REL_WHEEL) scrolls too, but Android then shows its mouse pointer and scrolls what is
// under that pointer, not under the visitor's. touchActions() and wheelSwipe() are the rules, and TouchScreen the finger
// that follows them, without a DOM; android.ts feeds it the screen's Pointer Events.

/** A pointer event on the screen; x and y are 0..1 from its left and top edges (outside it while captured). */
export interface TouchInput {
	kind: "down" | "move" | "up" | "cancel" | "wheel" | "context";
	x: number;
	y: number;
	/** The wheel's DOM deltaY in pixels (positive: towards the user). */
	deltaY?: number;
}

/** The wheel's pixels a step: one notch of a mouse wheel in Chrome; a trackpad's few pixels are that share of one. */
export const WHEEL_PIXELS = 100;

/**
 * What to send: the finger's position on the screen (0..1, InputHost.moveTo()), the finger down or up
 * (InputHost.tabletButton(BTN_LEFT, down)), wheel steps (positive: up, as REL_WHEEL; a share of a step for a
 * trackpad), or a key tap.
 */
export type TouchAction = { tablet: [number, number] } | { finger: boolean } | { wheel: number } | { key: "BACK" };

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/**
 * The actions for one event, given whether a finger is down (the page's state: a `finger` action changes it). One
 * finger only: a press while one is down moves it. A move without a finger is nothing (a touchscreen has no hover),
 * and a held finger stays on the screen's edge while the pointer is past it. A release, wherever it is, and a
 * cancel lift a held finger. A right click is Back and the wheel deltaY / WHEEL_PIXELS steps, whatever the finger does.
 */
export function touchActions(ev: TouchInput, state: { fingerDown: boolean }): TouchAction[] {
	const at: TouchAction = { tablet: [clamp(ev.x), clamp(ev.y)] };
	switch (ev.kind) {
		case "down":
			return state.fingerDown ? [at] : [at, { finger: true }];
		case "move":
			return state.fingerDown ? [at] : [];
		case "up":
		case "cancel":
			return state.fingerDown ? [{ finger: false }] : [];
		case "wheel":
			return ev.deltaY ? [{ wheel: -ev.deltaY / WHEEL_PIXELS }] : [];
		case "context":
			return [{ key: "BACK" }];
	}
}

/** A wheel step's drag, as a share of the screen's height: Android scrolls 64 dp a wheel step, 128 px at 320 dpi. */
export const WHEEL_SWIPE = 0.1;
/** A swipe stays this far from the screen's edges (the status and navigation bars, the edge gestures). */
export const SWIPE_MARGIN = 0.12;
/**
 * A swipe's moves, SWIPE_MOVE_MS apart, then the finger still for SWIPE_HOLD_MS before the lift: Android takes a
 * pointer still for 40 ms as stopped, so the list moves by the drag and does not fling.
 */
export const SWIPE_MOVES = 4, SWIPE_MOVE_MS = 16, SWIPE_HOLD_MS = 80;
/** Wheel steps one swipe takes at most, and at least: a shorter drag would be within Android's touch slop, a tap. */
export const SWIPE_MAX_STEPS = 3, SWIPE_MIN_STEPS = 0.25;

/**
 * `steps` wheel steps (positive: up, as touchActions' `wheel`) at (x, y) as a timed swipe: the finger down there, then
 * SWIPE_MOVES moves that drag the content the wheel's way (up: the finger goes down), WHEEL_SWIPE of the screen's
 * height a step, still for SWIPE_HOLD_MS, then up. The start moves inward so that the whole drag stays inside
 * SWIPE_MARGIN; at most SWIPE_MAX_STEPS steps, and nothing for less than SWIPE_MIN_STEPS (the page adds those up).
 */
export function wheelSwipe(x: number, y: number, steps: number): Array<{ ms: number; action: Exclude<TouchAction, { wheel: number }> }> {
	if (!(Math.abs(steps) >= SWIPE_MIN_STEPS)) return [];
	const n = Math.max(-SWIPE_MAX_STEPS, Math.min(SWIPE_MAX_STEPS, steps));
	const d = n * WHEEL_SWIPE, lo = SWIPE_MARGIN, hi = 1 - SWIPE_MARGIN;
	const x0 = Math.min(hi, Math.max(lo, x));
	const y0 = Math.min(hi - Math.max(0, d), Math.max(lo - Math.min(0, d), y));
	const plan: Array<{ ms: number; action: Exclude<TouchAction, { wheel: number }> }> = [{ ms: 0, action: { tablet: [x0, y0] } }, { ms: 0, action: { finger: true } }];
	for (let i = 1; i <= SWIPE_MOVES; i++) plan.push({ ms: i * SWIPE_MOVE_MS, action: { tablet: [x0, y0 + (d * i) / SWIPE_MOVES] } });
	plan.push({ ms: SWIPE_MOVES * SWIPE_MOVE_MS + SWIPE_HOLD_MS, action: { finger: false } });
	return plan;
}

/**
 * Where a TouchScreen's finger goes: its position (InputHost.moveTo()), down or up (InputHost.tabletButton(BTN_LEFT,
 * down)), and Back (a key tap).
 */
export interface TouchDevice {
	tablet(x: number, y: number): void;
	finger(down: boolean): void;
	back(): void;
}

/** The timers a TouchScreen's swipes run on: setTimeout and clearTimeout (a test gives its own). */
export interface SwipeTimers {
	set(f: () => void, ms: number): number;
	clear(timer: number): void;
}

const browserTimers: SwipeTimers = { set: (f, ms) => window.setTimeout(f, ms), clear: (t) => window.clearTimeout(t) };

/**
 * The screen as Android's one finger (android.ts gives it the screen's Pointer Events): each event through
 * touchActions(), and the wheel's steps as swipes at the pointer (wheelSwipe). Steps add up until they make
 * SWIPE_MIN_STEPS; those that come during a swipe wait for its end, and those during a held press are dropped at its
 * release (a release lifts the finger the steps waited on). A press, a lift or end() ends a running swipe with its
 * finger lifted first, so a press is a finger of its own, not a drag of the swipe's. While `saving` (a Save runs)
 * nothing new reaches Android, only the lift of a held finger: the snapshot would keep a press, and its release would
 * reach every restore of it.
 */
export class TouchScreen {
	/** A finger is down: a press's or a swipe's. */
	fingerDown = false;
	/** A Save runs (android.ts sets it, and calls end() at the click). */
	saving = false;
	#pending = 0;
	#at: [number, number] = [0.5, 0.5];
	/** The running swipe's timers, and whether its finger is down. */
	#swipe: number[] | null = null;
	#swipeFinger = false;
	readonly device: TouchDevice;
	readonly timers: SwipeTimers;

	constructor(device: TouchDevice, timers: SwipeTimers = browserTimers) {
		this.device = device;
		this.timers = timers;
	}

	/** One event on the screen. */
	input(ev: TouchInput): void {
		const lift = ev.kind === "up" || ev.kind === "cancel";
		// A move while a swipe runs is no press's (a press ends the swipe).
		if ((this.saving && !lift) || (ev.kind === "move" && this.#swipe)) return;
		if (ev.kind === "down" || lift) this.end();
		for (const a of touchActions(ev, this)) {
			if ("wheel" in a) this.#wheel(a.wheel, ev.x, ev.y);
			else this.#send(a);
		}
	}

	/** The running swipe ends, its finger lifted, and the wheel's steps not swiped yet are dropped. */
	end(): void {
		for (const t of this.#swipe ?? []) this.timers.clear(t);
		this.#swipe = null;
		this.#pending = 0;
		if (this.#swipeFinger) {
			this.#swipeFinger = false;
			this.#send({ finger: false });
		}
	}

	#send(a: Exclude<TouchAction, { wheel: number }>): void {
		if ("tablet" in a) this.device.tablet(a.tablet[0], a.tablet[1]);
		else if ("finger" in a) {
			this.fingerDown = a.finger;
			this.device.finger(a.finger);
		} else this.device.back();
	}

	#wheel(steps: number, x: number, y: number): void {
		this.#pending = Math.max(-SWIPE_MAX_STEPS, Math.min(SWIPE_MAX_STEPS, this.#pending + steps));
		this.#at = [x, y];
		this.#next();
	}

	/** The next swipe of the steps added up, unless one runs, a finger is down or a Save runs. */
	#next(): void {
		if (this.#swipe || this.fingerDown || this.saving || Math.abs(this.#pending) < SWIPE_MIN_STEPS) return;
		const plan = wheelSwipe(this.#at[0], this.#at[1], this.#pending);
		const timers: number[] = [];
		this.#swipe = timers;
		this.#pending = 0;
		for (const [i, { ms, action }] of plan.entries()) {
			timers.push(this.timers.set(() => {
				if (this.#swipe !== timers) return;
				if ("finger" in action) this.#swipeFinger = action.finger;
				this.#send(action);
				if (i < plan.length - 1) return;
				this.#swipe = null;
				this.#next();
			}, ms));
		}
	}
}
