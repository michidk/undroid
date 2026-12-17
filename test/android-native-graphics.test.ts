// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyAndroidGraphics } from '../guest/android/graphics-verification.ts';

const output = 'UNDROID_EGL=mesa\nUNDROID_GRALLOC=default\nUNDROID_DRM=virtio_gpu\nGLES: Mesa, virgl, OpenGL ES 3.2';
test('native default gralloc shim requires an actual virgl renderer and virtio DRM driver', () => {
	assert.deepEqual(verifyAndroidGraphics(output), { egl: 'mesa', gralloc: 'default', drm: 'virtio_gpu', compositor: 'GLES: Mesa, virgl, OpenGL ES 3.2' });
	assert.throws(() => verifyAndroidGraphics(output.replace('virgl', 'llvmpipe')), /did not select virgl/);
	assert.throws(() => verifyAndroidGraphics(output.replace('virtio_gpu', 'simpledrm')), /not virtio_gpu/);
	assert.throws(() => verifyAndroidGraphics(output.replace('UNDROID_DRM=virtio_gpu\n', '')), /not virtio_gpu/);
	assert.throws(() => verifyAndroidGraphics(output.replace('EGL=mesa', 'EGL=angle')), /Mesa\/GBM/);
});


test('an unset gralloc property selects the native default only with virgl and virtio DRM', () => {
    assert.equal(verifyAndroidGraphics(output.replace('GRALLOC=default', 'GRALLOC=')).gralloc, 'default');
    assert.throws(() => verifyAndroidGraphics(output.replace('UNDROID_GRALLOC=default\n', '')), /Mesa\/GBM/);
    assert.throws(() => verifyAndroidGraphics(output.replace('GRALLOC=default', 'GRALLOC=').replace('virgl', 'llvmpipe')), /did not select virgl/);
    assert.throws(() => verifyAndroidGraphics(output.replace('GRALLOC=default', 'GRALLOC=').replace('virtio_gpu', 'simpledrm')), /not virtio_gpu/);
});

test('native transport can prove its DRM driver through the kernel initialization record', () => {
    const native = output.replace('UNDROID_DRM=virtio_gpu\n', '') + '\n[    0.041550] [drm] Initialized virtio_gpu 0.1.0 for kwvirtio.0 on minor 0\n';
    assert.equal(verifyAndroidGraphics(native).drm, 'virtio_gpu');
    assert.throws(() => verifyAndroidGraphics(native.replace('Initialized virtio_gpu', 'Initialized simpledrm')), /not virtio_gpu/);
});
