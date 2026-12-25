// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import test from "node:test";
import assert from "node:assert/strict";
import { Kernel } from "../js/core/kernel.ts";
import type { CpuInit, CpuEndpoint } from "../js/core/cpu.ts";

function host() {
    const workers: Array<{ init: CpuInit; stopped: number; handlers?: Parameters<CpuEndpoint["listen"]>[0] }> = [];
    const module = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    const kernel = new Kernel({ module, write() {}, log() {}, spawnCpu(init) {
        const worker: typeof workers[number] = { init, stopped: 0 };
        workers.push(worker);
        return { listen(h) { worker.handlers = h; }, terminate() { worker.stopped++; } };
    } });
    kernel.memory = new WebAssembly.Memory({ initial: 1 });
    kernel.wasi = { monoOffset: 0 } as Kernel["wasi"];
    kernel.cpus = 4;
    kernel.initConsoleRing();
    return { kernel, workers };
}

test("secondary workers instantiate ahead of their entry and receive their actual idle task", async () => {
    const { kernel, workers } = host();
    kernel.prestartCpus("");
    assert.deepEqual(workers.map(w => w.init.cpu), [1, 2, 3]);
    assert.ok(workers.every(w => Atomics.load(w.init.go!, 0) === 0));
    assert.equal(kernel.secondaries.length, 0);
    assert.equal(kernel.startCpu(2, 123n), 0);
    assert.equal(workers.length, 3, "reuse the instantiated worker");
    assert.equal(Atomics.load(workers[1]!.init.go!, 0), 1);
    assert.equal(new BigInt64Array(workers[1]!.init.go!.buffer)[1], 123n);
    kernel.stop();
    await kernel.exited;
    await Promise.resolve();
    assert.ok(workers.every(w => w.stopped === 1), "stop active and standby workers");
});

test("prestarting respects Linux CPU limits and ignores init arguments", async () => {
    for (const [cmdline, cpus] of [["nosmp", []], ["maxcpus=2", [1]], ["nr_cpus=3", [1, 2]],
        ["nosmp maxcpus=4", [1, 2, 3]], ["maxcpus=4 nosmp", []], ["maxcpus=0", []],
        ["-- nosmp", [1, 2, 3]], ["nr_cpus=2 maxcpus=3", [1]], [undefined, [1, 2, 3]]] as const) {
        const { kernel, workers } = host();
        kernel.prestartCpus(cmdline);
        assert.deepEqual(workers.map(w => w.init.cpu), cpus, String(cmdline));
        kernel.stop();
        await kernel.exited;
    }
});

test("a failed standby is replaced without killing the session", async () => {
    const { kernel, workers } = host();
    kernel.prestartCpus("");
    const failed = workers[0]!;
    failed.handlers!.message({ t: "fatal", msg: "CPU 1: instantiation failed" });
    assert.equal(failed.stopped, 1);
    assert.equal(kernel.result, undefined);
    assert.equal(kernel.startCpu(1, 77n), 0);
    assert.equal(workers.length, 4);
    assert.equal(workers[3]!.init.idle, 77n);
    kernel.stop();
    await kernel.exited;
});

test("a worker whose failure notification is delayed cannot be resumed", async () => {
    const { kernel, workers } = host();
    kernel.prestartCpus("");
    Atomics.store(workers[0]!.init.go!, 0, 2);
    assert.equal(kernel.startCpu(1, 44n), 0);
    assert.equal(workers.length, 4);
    workers[0]!.handlers!.message({ t: "fatal", msg: "late failure" });
    assert.equal(kernel.result, undefined);
    kernel.stop();
    await kernel.exited;
});
