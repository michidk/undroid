// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import type { Event, GpuSource } from 'wland/client';
import type { GpuRenderer } from '../js/core/gl-gpu.ts';

export function softwareWebgl(renderer: string): boolean {
	return /SwiftShader|llvmpipe|software|softpipe|Microsoft Basic Render/i.test(renderer);
}

/** URL opt-out remains explicit; new sessions use WebGL. */
export function graphicsPreference(search: URLSearchParams): 'webgl' | 'software' {
	return search.get('graphics') === 'software' ? 'software' : 'webgl';
}

export function graphicsChoice(mode: 'webgl' | 'software', renderer: ReturnType<typeof browserGraphics> | undefined, allowFallback: boolean): 'webgl' | 'software' | 'prompt' | 'unavailable' {
	if (mode === 'software') return 'software';
	// SwiftShader is slow but still provides WebGL2; do not silently switch it.
	if (renderer && renderer.kind !== 'unavailable') return 'webgl';
	return allowFallback ? 'prompt' : 'unavailable';
}

/** Detect WebGL2 availability and classify the browser renderer separately. */
export function browserGraphics(): { kind: 'unavailable' } | { kind: 'software' | 'other'; renderer: string } {
	const gl = document.createElement('canvas').getContext('webgl2');
	if (!gl) return { kind: 'unavailable' };
	try {
		const debug = gl.getExtension('WEBGL_debug_renderer_info');
		const renderer: unknown = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
		const name = typeof renderer === 'string' ? renderer : 'Unknown renderer';
		return { kind: softwareWebgl(name) ? 'software' : 'other', renderer: name };
	} finally { gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

/** Keep frames in the host GPU: the relay sends resource IDs, not pixels. */
export function androidGpuSource(renderer: Pick<GpuRenderer, 'image'>, display = { width: 360, height: 640 }) {
	const stats = { resolved: 0, fullFrames: 0, missed: 0, copiedCommits: 0, gpuCommits: 0, resolveMs: 0, rejected: 0, failed: 0 };
	const source: GpuSource<ImageBitmap> = {
		resolve(ref) {
			if (ref.offset !== 0 || (ref.flags & ~1) !== 0 || ![0x34325258, 0x34324258, 0x34325241, 0x34324241].includes(ref.format)) { stats.rejected++; stats.missed++; return null; }
			const started = performance.now();
			const resolve = () => renderer.image(ref.resource, {
				width: ref.width, height: ref.height,
				opaque: ref.format === 0x34325258 || ref.format === 0x34324258,
				flipY: (ref.flags & 1) !== 0,
			});
			const complete = (image: ImageBitmap | null) => {
				stats.resolveMs += performance.now() - started;
				if (image && (image.width !== ref.width || image.height !== ref.height)) {
					image.close(); stats.rejected++; stats.missed++; return null;
				}
				if (image) {
					stats.resolved++;
					if (ref.width >= display.width && ref.height >= display.height) stats.fullFrames++;
				} else stats.missed++;
				return image;
			};
			const failed = () => { stats.failed++; return complete(null); };
			try {
				const result = resolve();
				return result instanceof Promise ? result.then(complete, failed) : complete(result);
			} catch { return failed(); }
		},
		release(image) { image.close(); },
	};
	return { source, stats, onEvent(event: Event) {
		if (event.type !== 'commit') return;
		if (event.format === 'gpu') stats.gpuCommits++; else stats.copiedCommits++;
	} };
}

/** Applied before Android init: read-only properties cannot switch on resume. */
export function webglAndroidRuntime(runtime: string): string {
	if (!runtime.includes('ro.hardware.egl=angle') || !runtime.includes('ro.hardware.gralloc=default')) {
		throw new Error('Android graphics runtime no longer matches the WebGL profile');
	}
	return runtime.replace('ro.hardware.egl=angle', 'ro.hardware.egl=mesa')
		.replace('ro.hardware.gralloc=default', 'ro.hardware.gralloc=gbm') + '\nchmod 666 /dev/dri/card0 /dev/dri/renderD128\n';
}

export const androidGpuRelayFlags = '--dmabuf virtgpu:/dev/dri/renderD128 --no-fence-wait --profile passthrough';
