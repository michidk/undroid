// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>

export function softwareWebgl(renderer: string): boolean {
	return /SwiftShader|llvmpipe|software|softpipe|Microsoft Basic Render/i.test(renderer);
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
