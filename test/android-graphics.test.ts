// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyAndroidGraphics } from '../guest/android/graphics-verification.ts';
import { softwareWebgl } from '../pages/graphics.ts';

test('software WebGL drivers are classified separately from hardware renderers', () => {
	for (const name of ['ANGLE (Google, Vulkan SwiftShader Device)', 'llvmpipe (LLVM 22)', 'softpipe', 'Microsoft Basic Render Driver']) assert.equal(softwareWebgl(name), true, name);
	for (const name of ['ANGLE (AMD, Radeon RX 6800)', 'ANGLE (Intel, UHD Graphics)', 'Apple M3', 'WebKit WebGL']) assert.equal(softwareWebgl(name), false, name);
});

test('GPU readiness requires Mesa, GBM and the actual virgl compositor', () => {
	const output = 'UNDROID_EGL=mesa\nUNDROID_GRALLOC=gbm\nUNDROID_DRM=virtio_gpu\nGLES: Mesa, virgl, OpenGL ES 3.0';
	assert.equal(verifyAndroidGraphics(output).egl, 'mesa');
	assert.throws(() => verifyAndroidGraphics(output.replace('=mesa', '=angle')), /Mesa\/GBM/);
	assert.equal(verifyAndroidGraphics(output.replace('=gbm', '=default')).gralloc, 'default');
	assert.throws(() => verifyAndroidGraphics(output.replace('UNDROID_DRM=virtio_gpu\n', '')), /not virtio_gpu/);
	assert.throws(() => verifyAndroidGraphics(output.replace('virgl', 'llvmpipe')), /did not select virgl/);
	assert.throws(() => verifyAndroidGraphics('UNDROID_EGL=mesa\nUNDROID_GRALLOC=gbm'), /renderer unavailable/);
	// Host software rendering is classified separately; the guest can still use virgl.
	assert.match(verifyAndroidGraphics(output.replace('virgl', 'virgl (SwiftShader)')).compositor, /virgl/);
});

test("the Android image's minigbm Mesa allocator passes verification only with virgl", () => {
	const output = 'UNDROID_EGL=mesa\nUNDROID_GRALLOC=minigbm_gbm_mesa\nUNDROID_DRM=virtio_gpu\nGLES: Mesa/X.org, virgl, OpenGL ES 3.2 Mesa';
	assert.equal(verifyAndroidGraphics(output).gralloc, 'minigbm_gbm_mesa');
	assert.throws(() => verifyAndroidGraphics(output.replace('virgl', 'llvmpipe')), /did not select virgl/);
	assert.throws(() => verifyAndroidGraphics(output.replace('minigbm_gbm_mesa', 'minigbm_unknown')), /Mesa\/GBM/);
});
