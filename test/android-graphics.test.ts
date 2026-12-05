// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GpuRef } from 'wland/client';
import { verifyAndroidGraphics } from '../guest/android/graphics-verification.ts';
import { androidGpuSource, graphicsPreference, graphicsChoice, softwareWebgl, webglAndroidRuntime } from '../pages/graphics.ts';

const ref: GpuRef = { kind: 'virtgpu', resource: 12, width: 360, height: 640,
	format: 0x34325258, flags: 1, offset: 0, stride: 1440, modifier: 0n };

test('software WebGL drivers are classified separately from hardware renderers', () => {
	for (const name of ['ANGLE (Google, Vulkan SwiftShader Device)', 'llvmpipe (LLVM 22)', 'softpipe', 'Microsoft Basic Render Driver']) assert.equal(softwareWebgl(name), true, name);
	for (const name of ['ANGLE (AMD, Radeon RX 6800)', 'ANGLE (Intel, UHD Graphics)', 'Apple M3', 'WebKit WebGL']) assert.equal(softwareWebgl(name), false, name);
});

test('WebGL is the default, with an explicit software opt-out', () => {
	assert.equal(graphicsPreference(new URLSearchParams()), 'webgl');
	assert.equal(graphicsPreference(new URLSearchParams('graphics=webgl')), 'webgl');
	assert.equal(graphicsPreference(new URLSearchParams('graphics=software')), 'software');
	assert.equal(graphicsPreference(new URLSearchParams('graphics=unknown')), 'webgl');
});

test('only missing WebGL prompts for fallback, and disabling fallback stops that route', () => {
	assert.equal(graphicsChoice('webgl', { kind: 'unavailable' }, true), 'prompt');
	assert.equal(graphicsChoice('webgl', { kind: 'unavailable' }, false), 'unavailable');
	assert.equal(graphicsChoice('webgl', { kind: 'other', renderer: 'AMD Radeon' }, true), 'webgl');
	assert.equal(graphicsChoice('webgl', { kind: 'software', renderer: 'SwiftShader' }, true), 'webgl');
	assert.equal(graphicsChoice('webgl', { kind: 'software', renderer: 'SwiftShader' }, false), 'webgl');
	assert.equal(graphicsChoice('software', undefined, false), 'software');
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


test('GPU readiness requires Mesa, GBM and the actual virgl compositor', () => {
	const output = 'UNDROID_EGL=mesa\nUNDROID_GRALLOC=gbm\nGLES: Mesa, virgl, OpenGL ES 3.0';
	assert.equal(verifyAndroidGraphics(output).egl, 'mesa');
	assert.throws(() => verifyAndroidGraphics(output.replace('=mesa', '=angle')), /Mesa\/GBM/);
	assert.throws(() => verifyAndroidGraphics(output.replace('=gbm', '=default')), /Mesa\/GBM/);
	assert.throws(() => verifyAndroidGraphics(output.replace('virgl', 'llvmpipe')), /did not select virgl/);
	assert.throws(() => verifyAndroidGraphics('UNDROID_EGL=mesa\nUNDROID_GRALLOC=gbm'), /renderer unavailable/);
	// Host software rendering is classified separately; the guest can still use virgl.
	assert.match(verifyAndroidGraphics(output.replace('virgl', 'virgl (SwiftShader)')).compositor, /virgl/);
});

test("the Android image's minigbm Mesa allocator passes verification only with virgl", () => {
	const output = 'UNDROID_EGL=mesa\nUNDROID_GRALLOC=minigbm_gbm_mesa\nGLES: Mesa/X.org, virgl, OpenGL ES 3.2 Mesa';
	assert.equal(verifyAndroidGraphics(output).gralloc, 'minigbm_gbm_mesa');
	assert.throws(() => verifyAndroidGraphics(output.replace('virgl', 'llvmpipe')), /did not select virgl/);
	assert.throws(() => verifyAndroidGraphics(output.replace('minigbm_gbm_mesa', 'minigbm_unknown')), /Mesa\/GBM/);
});

test('GPU image failures are counted for both synchronous and asynchronous resolvers', async () => {
	for (const image of [() => { throw new Error('lost'); }, () => Promise.reject(new Error('lost'))]) {
		const bridge = androidGpuSource({ image });
		assert.equal(await bridge.source.resolve(ref, { conn: 1, surface: 1, damage: new Int32Array() }), null);
		assert.equal(bridge.stats.failed, 1);
		assert.equal(bridge.stats.missed, 1);
		assert.equal(bridge.stats.resolved, 0);
	}
});

test('unknown buffer formats cannot be presented with guessed alpha semantics', () => {
	const bridge = androidGpuSource({ image() { throw new Error('must not resolve'); } });
	assert.equal(bridge.source.resolve({ ...ref, format: 0 }, { conn: 1, surface: 1, damage: new Int32Array() }), null);
	assert.equal(bridge.stats.rejected, 1);
	assert.equal(bridge.stats.failed, 0);
});

test('small displays count their full-size GPU frames and release each image', async () => {
	let closed = 0;
	const image: ImageBitmap = { width: 240, height: 426, close() { closed++; } };
	const bridge = androidGpuSource({ image: () => image }, { width: 240, height: 426 });
	const commit = { conn: 1, surface: 1, damage: new Int32Array() };
	const result = await bridge.source.resolve({ ...ref, width: 240, height: 426 }, commit);
	assert.equal(result, image);
	assert.equal(bridge.stats.fullFrames, 1);
	assert.equal(bridge.stats.resolved, 1);
	bridge.source.release?.(image);
	assert.equal(closed, 1);
	await bridge.source.resolve({ ...ref, width: 16, height: 16 }, commit);
	assert.equal(bridge.stats.fullFrames, 1, 'cursor-sized buffers cannot satisfy display readiness');
	assert.equal(bridge.stats.rejected, 1, 'mismatched bitmap dimensions must not be scaled into a false frame');
	assert.equal(closed, 2, 'rejected bitmaps are closed before returning null');
});
