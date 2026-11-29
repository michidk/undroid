// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GpuRef } from 'wland/client';
import { androidGpuSource, softwareWebgl, webglAndroidRuntime } from '../pages/graphics.ts';

const ref: GpuRef = { kind: 'virtgpu', resource: 12, width: 360, height: 640,
	format: 0x34325258, flags: 1, offset: 0, stride: 1440, modifier: 0n };

test('software WebGL drivers select the prebooted graphics path', () => {
	for (const name of ['ANGLE (Google, Vulkan SwiftShader Device)', 'llvmpipe (LLVM 22)', 'softpipe', 'Microsoft Basic Render Driver']) assert.equal(softwareWebgl(name), true, name);
	for (const name of ['ANGLE (AMD, Radeon RX 6800)', 'ANGLE (Intel, UHD Graphics)', 'Apple M3', 'WebKit WebGL']) assert.equal(softwareWebgl(name), false, name);
});

test('Android GPU transport preserves dimensions, opacity and orientation without pixel readback', () => {
	let calls = 0;
	const bridge = androidGpuSource({ image(resource, options) {
		calls++;
		assert.equal(resource, 12);
		assert.deepEqual(options, { width: 360, height: 640, opaque: true, flipY: true });
		return null;
	} });
	assert.equal(bridge.source.resolve(ref, { conn: 1, surface: 1, damage: new Int32Array() }), null);
	assert.equal(calls, 1);
	assert.equal(bridge.stats.missed, 1);
	assert.equal(bridge.source.resolve({ ...ref, offset: 128 }, { conn: 1, surface: 1, damage: new Int32Array() }), null);
	assert.equal(bridge.source.resolve({ ...ref, flags: 2 }, { conn: 1, surface: 1, damage: new Int32Array() }), null);
	assert.equal(calls, 1, 'unsupported layouts must not sample the wrong resource region');
});

test('WebGL runtime switches both EGL and gralloc before Android starts', () => {
	const runtime = 'ro.hardware.egl=angle\nro.hardware.gralloc=default\n';
	const updated = webglAndroidRuntime(runtime);
	assert.match(updated, /ro.hardware.egl=mesa/);
	assert.match(updated, /ro.hardware.gralloc=gbm/);
	assert.match(updated, /chmod 666 \/dev\/dri\/card0 \/dev\/dri\/renderD128/);
	assert.equal(runtime, 'ro.hardware.egl=angle\nro.hardware.gralloc=default\n');
	assert.throws(() => webglAndroidRuntime('changed runtime'), /no longer matches/);
});
