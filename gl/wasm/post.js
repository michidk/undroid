// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// WebGL2 context and virtio-gpu helpers for Android's renderer.

Module['virgl'] = (() => {
  let initGL = null;
  const check = (r, what) => {
    if (r < 0) throw new Error(`${what}: error ${-r}`);
    return r;
  };
  const v = {
    // Register GL (a WebGL2 context) with emscripten and start the renderer;
    // again with the same context: nothing.
    init(gl, attributes = {}) {
      if (initGL) {
        if (gl !== initGL) throw new Error('virgl: already initialised on another context');
        return 0;
      }
      const handle = GL.registerContext(gl, {
        majorVersion: 2, minorVersion: 0, enableExtensionsByDefault: true, ...attributes,
      });
      if (!handle) throw new Error('GL.registerContext failed');
      check(_kw_virgl_init(handle), 'kw_virgl_init');
      initGL = gl;
      return 0;
    },
    // virtio-gpu on the same renderer (kw_virgl.h, kw_vgpu_*; the SDK's
    // gl-gpu.ts drives it), after init().
    gpu: {
      // A heap buffer of n bytes for a transfer's packed data, valid until
      // the next call into the module: command() then copies nothing.
      buffer(n) {
        heapReserve(n);
        return HEAPU8.subarray(gbuf, gbuf + n);
      },
      // Run a control command (Uint8Array, header first) with the
      // transfer's packed data (a Uint8Array; for TRANSFER_FROM_HOST_3D
      // filled on return): 0, or the virtio-gpu response type of the error.
      command(cmd, data) {
        const n = data ? data.length : 0;
        const inHeap = n && data.buffer === HEAPU8.buffer && data.byteOffset === gbuf;
        if (!inHeap) heapReserve(n);
        const c = _malloc(cmd.length);
        if (!c) return 0x1201; // ERR_OUT_OF_MEMORY
        HEAPU8.set(cmd, c);
        if (n && !inHeap) HEAPU8.set(data, gbuf);
        const r = _kw_vgpu_command(c, cmd.length, gbuf, n);
        _free(c);
        if (n && !inHeap) data.set(HEAPU8.subarray(gbuf, gbuf + n));
        return r;
      },
      // A capset as the guest gets it: { version, data } or null.
      capset(id) {
        heapReserve(65536);
        const ver = _malloc(4);
        const size = _kw_vgpu_capset(id, gbuf, 65536, ver);
        const version = HEAPU32[ver >> 2];
        _free(ver);
        return size > 0 ? { version, data: HEAPU8.slice(gbuf, gbuf + size) } : null;
      },
      format: (f) => _kw_vgpu_format(f) >>> 0,
      fence: () => _kw_vgpu_fence() >>> 0,
      fencesDone: () => _kw_vgpu_fences_done() >>> 0,
      glErrors: () => _kw_vgpu_gl_errors() >>> 0,
      // A resource's GL texture (the WebGLTexture of the renderer's context,
      // null for a buffer), size, virgl format, whether row 0 is the top and
      // whether the format has alpha; null for no such resource.
      info(res) {
        const p = _malloc(24);
        const r = _kw_vgpu_info(res, p);
        const a = HEAPU32.slice(p >> 2, (p >> 2) + 6);
        _free(p);
        if (r < 0) return null;
        return { texture: a[0] ? GL.textures[a[0]] ?? null : null, width: a[1], height: a[2], format: a[3], yTop: a[4] === 1, alpha: a[5] === 1 };
      },
      // Blit (x, y, w, h) of a resource to the context's drawing buffer, which the
      // caller sized w x h, top row at the top; flags BLIT_OPAQUE (alpha 1),
      // BLIT_FLIP_Y (top row at the bottom). 0 or a negative errno.
      BLIT_OPAQUE: 1,
      BLIT_FLIP_Y: 2,
      blit: (res, x, y, w, h, flags = 0) => _kw_vgpu_blit(res, x, y, w, h, flags),
      // blit() with BLIT_OPAQUE: the scanout.
      present: (res, x, y, w, h) => _kw_vgpu_present(res, x, y, w, h),
      // Read (x, y, w, h) back, rows from the top: a Uint8Array, or null.
      read(res, x, y, w, h, bpp = 4) {
        const n = w * h * bpp;
        heapReserve(n);
        return _kw_vgpu_read(res, x, y, w, h, bpp, gbuf) < 0 ? null : HEAPU8.slice(gbuf, gbuf + n);
      },
    },
  };
  let gbuf = 0, gbufSize = 0;
  function heapReserve(n) {
    if (n <= gbufSize) return;
    if (gbuf) _free(gbuf);
    gbufSize = Math.max(n, 1 << 20);
    gbuf = _malloc(gbufSize);
    if (!gbuf) { gbufSize = 0; throw new Error('out of memory'); }
  }

  return v;
})();
