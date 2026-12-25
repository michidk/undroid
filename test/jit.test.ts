// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
import test from "node:test";
import assert from "node:assert/strict";
import { JitHost, jitTail } from "../js/core/jit.ts";

test("nudges: halving after an allocation failure at 2 GiB or 4 GiB stays positive", () => {
	const g = globalThis as { ArrayBuffer: unknown };
	const RealArrayBuffer = ArrayBuffer;
	const origNow = performance.now;
	for (const failAt of [2 ** 31, 2 ** 32]) {
		let now = 1000;
		const made: number[] = [];
		performance.now = () => now;
		g.ArrayBuffer = class {
			constructor(n: number) {
				made.push(n);
				if (n < 0 || n >= failAt) throw new RangeError(`alloc failed: ${n}`);
			}
			transfer(): void {}
		};
		try {
			const jit = new JitHost({ memory: () => new WebAssembly.Memory({ initial: 1 }), memory64: () => false, retainedNudge: 0 });
			for (let i = 0; i < 10; i++) {
				jit.compile(0, 0, 1);
				now += 300;
			}
			assert.ok(made.every((n) => n > 0), `expected all nudge sizes > 0 for failAt=${failAt}, got ${JSON.stringify(made)}`);
			assert.ok(made.includes(failAt / 2), `expected halving to ${failAt / 2}, got ${JSON.stringify(made)}`);
		} finally {
			g.ArrayBuffer = RealArrayBuffer;
			performance.now = origNow;
		}
	}
});


test("WebKit never enables cross-instance tail calls by default", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const pin = process.env.KW_JIT_TAIL;
    delete process.env.KW_JIT_TAIL;
    try {
        for (const userAgent of [
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/27.2 Safari/605.1.15",
            "Mozilla/5.0 (iPad; CPU OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
        ]) {
            Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent } });
            assert.equal(jitTail(), false);
        }
        process.env.KW_JIT_TAIL = "0";
        assert.equal(jitTail(), false);
    } finally {
        if (original) Object.defineProperty(globalThis, "navigator", original);
        else Reflect.deleteProperty(globalThis, "navigator");
        if (pin === undefined) delete process.env.KW_JIT_TAIL;
        else process.env.KW_JIT_TAIL = pin;
    }
});
