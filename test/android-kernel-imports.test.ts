import assert from "node:assert/strict";
import test from "node:test";
import { Kernel } from "../js/core/kernel.ts";
import { WasiHost } from "../js/core/wasi.ts";

function probeModule(name: string, resultType: number): WebAssembly.Module {
	const string = (s: string) => [s.length, ...new TextEncoder().encode(s)];
	const section = (id: number, bytes: number[]) => [id, bytes.length, ...bytes];
	return new WebAssembly.Module(Uint8Array.from([
		0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
		...section(1, [1, 0x60, 0, 1, resultType]),
		...section(2, [1, ...string("unkernel"), ...string(name), 0, 0]),
		...section(7, [1, ...string("probe"), 0, 0]),
	]));
}

for (const [name, resultType, expected] of [
	["wasm_driver_camera_init", 0x7e, -19n],
	["wasm_driver_serial_init", 0x7f, -19],
	["wasm_driver_bt_init", 0x7f, -19],
	["wasm_driver_usb_init", 0x7f, -19],
] as const) {
	test(`new kernel probe ${name} reports ENODEV with its WebAssembly return type`, async () => {
		const module = probeModule(name, resultType);
		const kernel = new Kernel({ module, write: () => {}, log: () => {} });
		kernel.memory = new WebAssembly.Memory({ initial: 1 });
		kernel.wasi = new WasiHost(kernel, { args: [] });
		const instance = await WebAssembly.instantiate(module, kernel.imports());
		const probe = instance.exports.probe;
		assert.equal(typeof probe, "function");
		if (typeof probe === "function") assert.equal(probe(), expected);
	});
}

test("unknown kernel probes still fail loudly", async () => {
	const module = probeModule("wasm_driver_unknown_init", 0x7f);
	const kernel = new Kernel({ module, write: () => {}, log: () => {} });
	kernel.memory = new WebAssembly.Memory({ initial: 1 });
	kernel.wasi = new WasiHost(kernel, { args: [] });
	const instance = await WebAssembly.instantiate(module, kernel.imports());
	const probe = instance.exports.probe;
	assert.equal(typeof probe, "function");
	if (typeof probe === "function") assert.throws(() => probe(), /unresolved kernel import unkernel.wasm_driver_unknown_init called/);
});
